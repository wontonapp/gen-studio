"""Shared runner lifecycle: convert → patch → submit → watch → collect."""
from __future__ import annotations

import asyncio
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

from .comfy import ComfyClient, ComfyError, ComfyUnavailable
from .server import (
    Emit,
    ProducedArtifact,
    RunnerBackend,
    RunnerModel,
    RunRequest,
    artifact_root,
)
from .workflow import MIME_BY_SUFFIX, WorkflowError, clone, load

EXT_BY_MIME = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
    "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
    "audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/mp4": ".m4a",
    "audio/ogg": ".ogg", "audio/flac": ".flac",
}


class RunnerError(Exception):
    code = "model_error"
    retryable = False




class ComfyRunner(RunnerBackend):
    """One model family per process; each subclass only patches its own graph."""

    def __init__(self, workflows: dict[str, str], models: list[RunnerModel], client: ComfyClient):
        self.workflows = workflows
        self.models = models
        self.client = client
        self._graphs: dict[str, dict[str, Any]] = {}

    async def graph(self, name: str) -> dict[str, Any]:
        if name not in self._graphs:
            self._graphs[name] = await self.client.convert(load(name))
        return clone(self._graphs[name])

    async def health(self) -> bool:
        return await self.client.health()

    async def load(self, model_key: str) -> None:
        if not await self.client.health():
            raise ComfyError("ComfyUI 没起来")
        self.model(model_key)

    async def unload(self, model_key: str) -> None:
        self.model(model_key)
        await self.client.free()

    def model(self, model_key: str) -> RunnerModel:
        for model in self.models:
            if model.model_key == model_key:
                return model
        raise WorkflowError(f"这个 runner 不认识模型 {model_key}")

    def pick_workflow(self, request: RunRequest) -> str:
        name = self.workflows.get(request.model_key)
        if name is None:
            raise WorkflowError(f"模型 {request.model_key} 没有工作流")
        return name

    async def patch(self, graph: dict[str, Any], request: RunRequest, work: Path) -> None:
        raise NotImplementedError

    async def fetch(self, url: str, dest: Path) -> Path:
        from .server import download

        return await download(url, dest)

    async def fetch_upload(self, url: str, work: Path, prefix: str, mime: str = "image/png") -> str:
        ext = EXT_BY_MIME.get(mime, ".png")
        path = await self.fetch(url, work / f"{prefix}{ext}")
        return await self.client.upload(path, f"{prefix}{ext}")

    async def run(self, request: RunRequest, emit: Emit, cancel: asyncio.Event) -> list[ProducedArtifact]:
        self.model(request.model_key)
        name = self.pick_workflow(request)
        work = Path(tempfile.mkdtemp(prefix=f"job-{request.job_id}-"))
        root = artifact_root().resolve()
        output_dir = (root / request.job_id).resolve()
        if output_dir.parent != root:
            raise RunnerError(f"jobId 跑出产物目录：{request.job_id}")
        shutil.rmtree(output_dir, ignore_errors=True)
        output_dir.mkdir(parents=True, exist_ok=True)
        cleanup_artifacts()
        try:
            graph = await self.graph(name)
            await self.patch(graph, request, work)
            prompt_id = await self.client.submit(graph)

            async def progress(value: float, message: str) -> None:
                await emit("progress", {"stage": "running", "progress": max(0.02, min(0.95, value)), "message": message})

            await self.client.watch(prompt_id, progress, cancel)
            files = await self.client.history(prompt_id)
            if not files:
                raise RunnerError("ComfyUI 跑完了但没产出文件")
            artifacts: list[ProducedArtifact] = []
            for entry in files:
                suffix = Path(entry["filename"]).suffix.lower()
                mime = MIME_BY_SUFFIX.get(suffix)
                if mime is None:
                    continue
                index = len(artifacts)
                name = f"output{suffix}" if len(files) == 1 else f"output-{index}{suffix}"
                dest = output_dir / name
                await self.client.download(entry, dest)
                artifacts.append(ProducedArtifact(path=dest, name=name, mime=mime))
            if not artifacts:
                raise RunnerError("产出文件都不是认识的格式")
            return artifacts
        finally:
            shutil.rmtree(work, ignore_errors=True)

    async def interrupt(self, job_id: str) -> bool:
        try:
            await self.client.interrupt()
            return True
        except ComfyUnavailable:
            return False


def make_client() -> ComfyClient:
    import os

    return ComfyClient(os.environ.get("COMFY_URL", "http://127.0.0.1:8188"))


def serve(backend: RunnerBackend, port: int) -> None:
    import os

    import uvicorn

    from .server import create_app

    uvicorn.run(create_app(backend), host=os.environ.get("RUNNER_HOST", "0.0.0.0"), port=port, log_level="info")


def env_models(entries: str, default: list[RunnerModel]) -> list[RunnerModel]:
    if entries.strip() == "":
        return default
    wanted = {entry.strip() for entry in entries.split(",") if entry.strip() != ""}
    return [model for model in default if model.model_key in wanted]


def cleanup_artifacts(max_age_sec: int = 6 * 3600) -> None:
    root = artifact_root()
    now = time.time()
    for entry in root.iterdir():
        try:
            if entry.is_dir() and now - entry.stat().st_mtime > max_age_sec:
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            continue
