"""Worker ↔ Runner contract (vram-dispatch protocol §7), shared by every model runner."""
from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

JOB_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def camel(value: str) -> str:
    head, *tail = value.split("_")
    return head + "".join(word.title() for word in tail)


class Wire(BaseModel):
    model_config = ConfigDict(alias_generator=camel, populate_by_name=True)


Emit = Callable[[str, dict[str, Any]], Awaitable[None]]


class RunnerModel(Wire):
    model_key: str
    need_mib: int
    runtime_headroom_mib: int = 1500
    load_sec_est: int = 45
    policy: str = "on_demand"


class InfoResponse(Wire):
    models: list[RunnerModel]


class RunRequest(Wire):
    job_id: str
    model_key: str
    input: dict[str, Any] = Field(default_factory=dict)

    @field_validator("job_id")
    @classmethod
    def safe_job_id(cls, value: str) -> str:
        if not JOB_ID.fullmatch(value) or ".." in value:
            raise ValueError("jobId 只能含字母数字 ._-，且不能有 ..")
        return value


class LoadRequest(Wire):
    model_key: str


class InterruptRequest(Wire):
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


def artifact_root() -> Path:
    root = Path(os.environ.get("RUNNER_ARTIFACT_DIR", "/tmp/runner-artifacts"))
    root.mkdir(parents=True, exist_ok=True)
    return root


async def download(url: str, dest: Path) -> Path:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").rstrip(".").lower()
    allowed = [entry.strip().rstrip("/") for entry in os.environ.get("ALLOWED_ASSET_ORIGINS", "").split(",") if entry.strip()]
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"素材地址协议不对：{parsed.scheme or '空'}")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("素材地址不能带用户名密码")
    if host == "":
        raise ValueError("素材地址没有主机名")
    port = parsed.port if parsed.port is not None else (443 if parsed.scheme == "https" else 80)
    if port <= 0:
        raise ValueError(f"素材地址端口不对：{port}")
    if host == "metadata.google.internal" or port == 8188:
        raise ValueError(f"素材地址不允许：{host}")
    if allowed:
        matched = False
        for prefix in allowed:
            origin = urlsplit(prefix)
            if origin.scheme == parsed.scheme and (origin.hostname or "").rstrip(".").lower() == host and (origin.port or (443 if origin.scheme == "https" else 80)) == port:
                matched = True
                break
        if not matched:
            raise ValueError(f"素材地址不在允许范围：{url.split('?')[0]}")
    try:
        addresses = [ipaddress.ip_address(host)]
    except ValueError:
        try:
            infos = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError as error:
            raise ValueError(f"素材域名解析不了：{host}") from error
        addresses = [ipaddress.ip_address(info[4][0].split("%", 1)[0]) for info in infos]
    if not addresses:
        raise ValueError(f"素材域名没有地址：{host}")
    resolved: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = []
    for address in addresses:
        check: ipaddress.IPv4Address | ipaddress.IPv6Address = address
        if isinstance(address, ipaddress.IPv6Address) and (
            address.ipv4_mapped is not None
            or address in ipaddress.ip_network("64:ff9b::/96")
            or address in ipaddress.ip_network("::ffff:0:0:0/96")
            or (address in ipaddress.ip_network("::/96") and address != ipaddress.IPv6Address("::1"))
        ):
            check = ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
        if check.is_link_local:
            raise ValueError(f"素材地址是链路本地：{host} → {check}")
        if not allowed and not check.is_global:
            raise ValueError(f"素材地址解析到内网：{host} → {check}")
        resolved.append(address)
    return await _fetch(url, dest, str(resolved[0]), host, port)


async def _fetch(url: str, dest: Path, address: str, host: str, port: int) -> Path:
    parsed = urlsplit(url)
    netloc = f"[{address}]" if ":" in address else address
    default_port = 443 if parsed.scheme == "https" else 80
    if port != default_port:
        netloc += f":{port}"
    target = parsed._replace(netloc=netloc).geturl()
    host_header = f"[{host}]" if ":" in host else host
    headers = {"host": host_header if port == default_port else f"{host_header}:{port}"}
    extension = {"sni_hostname": host} if parsed.scheme == "https" else {}
    limit = int(os.environ.get("MAX_ASSET_BYTES", str(200 * 1024 * 1024)))
    try:
        async with httpx.AsyncClient(timeout=180, follow_redirects=False, trust_env=False) as client, client.stream("GET", target, headers=headers, extensions=extension) as response:
            if response.is_redirect:
                raise ValueError(f"素材地址重定向到 {response.headers.get('location', '未知')}")
            response.raise_for_status()
            size = 0
            with dest.open("wb") as file:
                async for chunk in response.aiter_bytes():
                    size += len(chunk)
                    if size > limit:
                        raise ValueError("素材太大")
                    file.write(chunk)
    except httpx.HTTPStatusError as error:
        if error.response.status_code < 500:
            raise ValueError(f"素材取不到：HTTP {error.response.status_code}") from error
        raise
    return dest


class RunnerError(Exception):
    code = "model_error"
    retryable = False


def create_app(backend: RunnerBackend) -> FastAPI:
    app = FastAPI(title="gen-studio runner", docs_url=None, redoc_url=None)
    running: dict[str, asyncio.Event] = {}
    token = os.environ.get("RUNNER_TOKEN", "")

    @app.middleware("http")
    async def auth(request: Request, call_next):  # type: ignore[no-untyped-def]
        if token != "" and request.url.path not in ("/healthz",) and request.headers.get("x-runner-token") != token:
            return JSONResponse({"error": {"code": "unauthorized", "message": "runner 令牌不对"}}, status_code=401)
        return await call_next(request)

    @app.exception_handler(RunnerError)
    async def runner_error(_request: Request, error: RunnerError) -> JSONResponse:
        status = 503 if error.retryable else 422 if error.code == "invalid_input" else 500
        return JSONResponse({"error": {"code": error.code, "message": str(error)}}, status_code=status)

    @app.exception_handler(ValueError)
    async def invalid(_request: Request, error: ValueError) -> JSONResponse:
        return JSONResponse({"error": {"code": "invalid_input", "message": str(error)}}, status_code=422)

    @app.exception_handler(Exception)
    async def failure(_request: Request, error: Exception) -> JSONResponse:
        code = getattr(error, "code", "model_error")
        status = 503 if getattr(error, "retryable", False) else 422 if code == "invalid_input" else 500
        return JSONResponse({"error": {"code": code, "message": str(error)}}, status_code=status)

    @app.get("/healthz")
    async def healthz():  # type: ignore[no-untyped-def]
        healthy = True
        health = getattr(backend, "health", None)
        if health is not None:
            healthy = await health()
        if not healthy:
            return JSONResponse({"ok": False, "running": list(running)}, status_code=503)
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
    async def run(request: RunRequest):  # type: ignore[no-untyped-def]
        if running:
            return JSONResponse({"error": {"code": "conflict", "message": "runner 还在跑另一个任务"}}, status_code=409)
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
                    for artifact in artifacts:
                        if not artifact.path.is_file():
                            raise RunnerError(f"产物没写出来：{artifact.path}")
                        await emit("artifact", {"name": artifact.name, "mime": artifact.mime, "path": str(artifact.path)})
                    if cancel.is_set():
                        await emit("done", {"status": "cancelled"})
                    else:
                        await emit("done", {})
                except asyncio.CancelledError:
                    await emit("done", {"status": "cancelled"})
                except Exception as error:  # noqa: BLE001 - reported to the worker
                    code = getattr(error, "code", "model_error")
                    retryable = bool(getattr(error, "retryable", False))
                    if isinstance(error, ValueError):
                        code = "invalid_input"
                    elif isinstance(error, httpx.HTTPError):
                        code = "transient_network"
                        retryable = True
                    if code == "cancelled":
                        await emit("done", {"status": "cancelled"})
                    else:
                        await emit("error", {"code": code, "retryable": retryable, "message": str(error)})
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
                try:
                    if not task.done():
                        cancel.set()
                        await backend.interrupt(request.job_id)
                        task.cancel()
                finally:
                    running.pop(request.job_id, None)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={"cache-control": "no-cache"})

    @app.post("/workflow/convert")
    async def convert_proxy() -> JSONResponse:  # optional direct passthrough for debugging
        return JSONResponse({"hint": "POST the ComfyUI UI workflow JSON here, it is forwarded by ComfyClient"})

    return app


def _json(data: dict[str, Any]) -> str:
    import json

    return json.dumps(data, ensure_ascii=False)
