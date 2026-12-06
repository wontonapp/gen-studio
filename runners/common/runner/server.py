"""Worker ↔ Runner contract (design §2.4), shared by every model runner."""
from __future__ import annotations

import asyncio
import hashlib
import os
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable, Protocol

import httpx
from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

Emit = Callable[[str, dict[str, Any]], Awaitable[None]]


class RunnerModel(BaseModel):
    model_key: str
    need_mib: int
    runtime_headroom_mib: int = 1500
    load_sec_est: int = 45
    policy: str = "on_demand"


class InfoResponse(BaseModel):
    models: list[RunnerModel]


class RunRequest(BaseModel):
    job_id: str
    model_key: str
    input: dict[str, Any] = Field(default_factory=dict)
    upload_target: str = ""


class LoadRequest(BaseModel):
    model_key: str


class InterruptRequest(BaseModel):
    job_id: str = ""


@dataclass
class ProducedArtifact:
    path: Path
    name: str
    mime: str


class RunnerBackend(Protocol):
    models: list[RunnerModel]

    async def load(self, model_key: str) -> None: ...
    async def unload(self, model_key: str) -> None: ...
    async def run(self, request: RunRequest, emit: Emit, cancel: asyncio.Event) -> list[ProducedArtifact]: ...
    async def interrupt(self, job_id: str) -> bool: ...


class ArtifactPublisher:
    """Puts results where the dispatch worker asked: a URL prefix or a directory."""

    def __init__(self, upload_token: str | None = None):
        self.upload_token = upload_token

    async def publish(self, target: str, artifact: ProducedArtifact) -> dict[str, Any]:
        digest = hashlib.sha256(artifact.path.read_bytes()).hexdigest()
        size = artifact.path.stat().st_size
        if target.startswith(("http://", "https://")):
            headers = {"x-worker-token": self.upload_token} if self.upload_token else {}
            async with httpx.AsyncClient(timeout=120) as client:
                response = await client.put(f"{target.rstrip('/')}/{artifact.name}", content=artifact.path.read_bytes(), headers=headers)
                response.raise_for_status()
                url = response.headers.get("x-artifact-url", f"{target.rstrip('/')}/{artifact.name}")
        else:
            directory = Path(target)
            directory.mkdir(parents=True, exist_ok=True)
            (directory / artifact.name).write_bytes(artifact.path.read_bytes())
            url = (directory / artifact.name).as_uri()
        return {"name": artifact.name, "mime": artifact.mime, "bytes": size, "sha256": digest, "url": url}


def workdir() -> Path:
    return Path(tempfile.mkdtemp(prefix="runner-"))


async def download(url: str, dest: Path) -> Path:
    async with httpx.AsyncClient(timeout=180, follow_redirects=True) as client:
        async with client.stream("GET", url) as response:
            response.raise_for_status()
            with dest.open("wb") as file:
                async for chunk in response.aiter_bytes():
                    file.write(chunk)
    return dest


def create_app(backend: RunnerBackend) -> FastAPI:
    app = FastAPI(title="gen-studio runner", docs_url=None, redoc_url=None)
    publisher = ArtifactPublisher(os.environ.get("RUNNER_UPLOAD_TOKEN"))
    running: dict[str, asyncio.Event] = {}

    @app.get("/healthz")
    async def healthz() -> dict[str, Any]:
        return {"ok": True, "running": list(running)}

    @app.get("/runner/info", response_model=InfoResponse)
    async def info() -> InfoResponse:
        return InfoResponse(models=backend.models)

    @app.post("/runner/load")
    async def load(request: LoadRequest) -> dict[str, Any]:
        await backend.load(request.model_key)
        return {"ok": True}

    @app.post("/runner/unload")
    async def unload(request: LoadRequest) -> dict[str, Any]:
        await backend.unload(request.model_key)
        return {"ok": True}

    @app.post("/runner/interrupt")
    async def interrupt(request: InterruptRequest) -> dict[str, Any]:
        event = running.get(request.job_id)
        if event is not None:
            event.set()
        stopped = await backend.interrupt(request.job_id)
        return {"interrupted": event is not None, "backend": stopped}

    @app.post("/runner/run")
    async def run(request: RunRequest) -> StreamingResponse:
        cancel = asyncio.Event()
        running[request.job_id] = cancel

        async def stream():
            def emit(event: str, data: dict[str, Any]) -> Awaitable[None]:
                nonlocal last
                last = asyncio.get_running_loop().time()
                return _write(event, data)

            async def _write(event: str, data: dict[str, Any]) -> None:
                await queue.put((event, data))

            queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()
            last = asyncio.get_running_loop().time()

            async def produce() -> None:
                try:
                    await emit("progress", {"stage": "loading_model", "progress": 0.01})
                    await emit("progress", {"stage": "running", "progress": 0.02})
                    artifacts = await backend.run(request, emit, cancel)
                    published = []
                    directories: set[Path] = set()
                    try:
                        for artifact in artifacts:
                            directories.add(artifact.path.parent)
                            published.append(await publisher.publish(request.upload_target, artifact))
                    finally:
                        for directory in directories:
                            if str(directory) != request.upload_target:
                                shutil.rmtree(directory, ignore_errors=True)
                    if cancel.is_set():
                        await emit("done", {"status": "cancelled"})
                    else:
                        await emit("done", {"status": "succeeded", "artifacts": published})
                except asyncio.CancelledError:
                    await emit("done", {"status": "cancelled"})
                except Exception as error:  # noqa: BLE001 - reported to the worker
                    await emit("error", {"error_code": getattr(error, "code", "model_error"), "retryable": getattr(error, "retryable", False), "message": str(error)})
                finally:
                    await queue.put(None)

            task = asyncio.create_task(produce())
            try:
                while True:
                    try:
                        item = await asyncio.wait_for(queue.get(), timeout=10)
                    except TimeoutError:
                        yield ": keep-alive\n\n"
                        continue
                    if item is None:
                        break
                    event, data = item
                    yield f"event: {event}\ndata: {_json(data)}\n\n"
            finally:
                if not task.done():
                    task.cancel()
                running.pop(request.job_id, None)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={"cache-control": "no-cache"})

    @app.post("/workflow/convert")
    async def convert_proxy() -> JSONResponse:  # optional direct passthrough for debugging
        return JSONResponse({"hint": "POST the ComfyUI UI workflow JSON here, it is forwarded by ComfyClient"})

    return app


def _json(data: dict[str, Any]) -> str:
    import json

    return json.dumps(data, ensure_ascii=False)
