"""Shared runner lifecycle: convert → patch → submit → watch → collect."""
from __future__ import annotations

import asyncio
import tempfile
from pathlib import Path
from typing import Any, Awaitable, Callable

from .comfy import ComfyClient, ComfyError
from .server import Emit, ProducedArtifact, RunRequest, RunnerBackend, RunnerModel
from .workflow import MIME_BY_SUFFIX, WorkflowError, clone, load


class RunnerError(Exception):
    code = "model_error"
    retryable = False


class CliError(RunnerError):
    code = "model_error"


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

    async def run(self, request: RunRequest, emit: Emit, cancel: asyncio.Event) -> list[ProducedArtifact]:
        self.model(request.model_key)
        name = self.pick_workflow(request)
        work = Path(tempfile.mkdtemp(prefix=f"job-{request.job_id}-"))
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
            for index, entry in enumerate(files):
                suffix = Path(entry["filename"]).suffix.lower()
                mime = MIME_BY_SUFFIX.get(suffix)
                if mime is None:
                    continue
                dest = work / f"output-{index}{suffix}"
                await self.client.download(entry, dest)
                artifacts.append(ProducedArtifact(path=dest, name=f"output{suffix}", mime=mime))
            if not artifacts:
                raise RunnerError("产出文件都不是认识的格式")
            return artifacts
        finally:
            pass

    async def interrupt(self, job_id: str) -> bool:
        await self.client.interrupt()
        return True


def make_client() -> ComfyClient:
    import os

    return ComfyClient(os.environ.get("COMFY_URL", "http://127.0.0.1:8188"))


def serve(backend: RunnerBackend, port: int) -> None:
    import uvicorn

    from .server import create_app

    import os

    uvicorn.run(create_app(backend), host=os.environ.get("RUNNER_HOST", "0.0.0.0"), port=port, log_level="info")


def env_models(entries: str, default: list[RunnerModel]) -> list[RunnerModel]:
    if entries.strip() == "":
        return default
    wanted = {entry.strip() for entry in entries.split(",") if entry.strip() != ""}
    return [model for model in default if model.model_key in wanted]
