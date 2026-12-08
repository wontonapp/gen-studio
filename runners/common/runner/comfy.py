"""Thin ComfyUI client: workflow conversion, input upload, progress, outputs."""
from __future__ import annotations

import asyncio
import json
import os
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import httpx
import websockets

Progress = Callable[[float, str], Awaitable[None]]


class ComfyError(Exception):
    code = "model_error"
    retryable = False


class ComfyUnavailable(ComfyError):
    code = "transient_network"
    retryable = True


class ComfyInvalid(ComfyError):
    code = "invalid_input"


class ComfyCancelled(ComfyError):
    code = "cancelled"


class ComfyClient:
    def __init__(self, base: str, timeout: float = 1800):
        self.base = base.rstrip("/")
        self.timeout = timeout
        self.client_id = uuid.uuid4().hex

    async def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.base, timeout=httpx.Timeout(60, read=self.timeout))

    async def health(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                response = await client.get(f"{self.base}/system_stats")
                return response.status_code == 200
        except httpx.HTTPError:
            return False

    async def convert(self, workflow: dict[str, Any]) -> dict[str, Any]:
        """The vendored converter node turns the shipped UI workflow into /prompt format."""
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                response = await client.post(f"{self.base}/workflow/convert", json=workflow)
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"转换工作流时 ComfyUI 连不上：{error}") from error
        if response.status_code != 200:
            raise ComfyError(f"工作流转换失败：{response.status_code} {response.text[:300]}")
        return response.json()

    async def upload(self, path: Path, name: str | None = None) -> str:
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                with path.open("rb") as file:
                    response = await client.post(
                        f"{self.base}/upload/image",
                        files={"image": (name or path.name, file, "application/octet-stream")},
                        data={"overwrite": "true"},
                    )
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"上传素材失败：{error}") from error
        if response.status_code != 200:
            raise ComfyError(f"上传素材被拒：{response.status_code} {response.text[:200]}")
        body = response.json()
        return str(body.get("subfolder") and f"{body['subfolder']}/{body['name']}" or body["name"])

    async def submit(self, graph: dict[str, Any]) -> str:
        try:
            async with httpx.AsyncClient(timeout=60) as client:
                response = await client.post(f"{self.base}/prompt", json={"prompt": graph, "client_id": self.client_id})
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"提交任务时 ComfyUI 连不上：{error}") from error
        if response.status_code != 200:
            message = response.text[:500]
            if response.status_code in (400, 422):
                raise ComfyInvalid(f"工作流参数不认：{message}")
            raise ComfyError(f"ComfyUI 拒绝任务：{response.status_code} {message}")
        body = response.json()
        prompt_id = body.get("prompt_id")
        if not isinstance(prompt_id, str):
            raise ComfyError("ComfyUI 没有返回 prompt_id")
        return prompt_id

    async def interrupt(self) -> None:
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(f"{self.base}/interrupt")
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"中断 ComfyUI 失败：{error}") from error
        if response.status_code != 200:
            raise ComfyUnavailable(f"中断 ComfyUI 失败：HTTP {response.status_code}")

    async def free(self) -> None:
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                response = await client.post(f"{self.base}/free", json={"unload_models": True, "free_memory": True})
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"释放 ComfyUI 显存失败：{error}") from error
        if response.status_code != 200:
            raise ComfyUnavailable(f"释放 ComfyUI 显存失败：HTTP {response.status_code}")

    async def queued(self) -> int:
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.get(f"{self.base}/queue")
                body = response.json()
                return len(body.get("queue_running", [])) + len(body.get("queue_pending", []))
        except httpx.HTTPError:
            return 0

    async def finished(self, prompt_id: str) -> bool:
        try:
            async with httpx.AsyncClient(timeout=10, base_url=self.base) as client:
                response = await client.get(f"/history/{prompt_id}")
                return response.status_code == 200 and prompt_id in response.json()
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"ComfyUI 断连：{error}") from error

    async def watch(self, prompt_id: str, progress: Progress, cancel: asyncio.Event) -> None:
        """Follow execution until this prompt finishes; raises on interrupt/error.

        A very fast run can finish before the socket subscribes, so a timed
        read falls back to asking /history instead of waiting forever.
        """
        ws_url = self.base.replace("https://", "wss://").replace("http://", "ws://") + f"/ws?clientId={self.client_id}"
        deadline = asyncio.get_running_loop().time() + self.timeout
        try:
            async with websockets.connect(ws_url, max_size=None, ping_interval=None) as socket:
                iterator = socket.__aiter__()
                while True:
                    if asyncio.get_running_loop().time() > deadline:
                        await self.interrupt()
                        error = ComfyError("ComfyUI 执行超时")
                        error.code = "timeout"
                        error.retryable = True
                        raise error
                    if cancel.is_set():
                        await self.interrupt()
                        raise ComfyCancelled("已取消")
                    try:
                        raw = await asyncio.wait_for(anext(iterator), timeout=1.0)
                    except TimeoutError:
                        if await self.finished(prompt_id):
                            return
                        continue
                    if isinstance(raw, bytes):
                        continue
                    try:
                        message = json.loads(raw)
                    except json.JSONDecodeError:
                        continue
                    kind = message.get("type")
                    data = message.get("data", {})
                    if data.get("prompt_id") not in (None, prompt_id):
                        continue
                    if kind == "progress":
                        value = data.get("value", 0)
                        maximum = max(1, data.get("max", 1))
                        await progress(min(0.95, value / maximum), f"第 {value} / {maximum} 步")
                    elif kind == "executing" and data.get("prompt_id") == prompt_id and data.get("node") is None:
                        return
                    elif kind == "execution_error" and data.get("prompt_id") == prompt_id:
                        text = f"{data.get('exception_type', '')}: {data.get('exception_message', '')}".strip()
                        if "outofmemory" in text.lower() or "cuda" in text.lower() and "memory" in text.lower():
                            error = ComfyError(f"ComfyUI 显存不够：{text[:400]}")
                            error.code = "oom_input_too_large"
                            error.retryable = True
                            raise error
                        raise ComfyError(f"ComfyUI 执行出错：{text[:400]}")
                    elif kind == "execution_interrupted" and data.get("prompt_id") == prompt_id:
                        raise ComfyCancelled("已中断")
        except (StopAsyncIteration, websockets.WebSocketException) as error:
            if await self.finished(prompt_id):
                return
            raise ComfyUnavailable(f"进度通道断了：{error}") from error

    async def history(self, prompt_id: str) -> list[dict[str, Any]]:
        try:
            async with httpx.AsyncClient(timeout=60, base_url=self.base) as client:
                response = await client.get(f"/history/{prompt_id}")
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"取结果时 ComfyUI 断连：{error}") from error
        if response.status_code != 200:
            raise ComfyUnavailable(f"取结果失败：HTTP {response.status_code}")
        body = response.json()
        record = body.get(prompt_id)
        if record is None:
            raise ComfyError("ComfyUI 没有这个任务的记录")
        status = record.get("status", {})
        if status.get("status_str") == "error":
            messages = json.dumps(status.get("messages", []), ensure_ascii=False)
            if "outofmemory" in messages.lower() or "out of memory" in messages.lower():
                error = ComfyError("ComfyUI 显存不够")
                error.code = "oom_input_too_large"
                error.retryable = True
                raise error
            raise ComfyError(f"ComfyUI 任务出错：{messages[:400]}")
        files: list[dict[str, Any]] = []
        for output in record.get("outputs", {}).values():
            for entries in output.values():
                if isinstance(entries, list):
                    for entry in entries:
                        if isinstance(entry, dict) and "filename" in entry and entry.get("type", "output") == "output":
                            files.append(entry)
        return files

    async def download(self, entry: dict[str, Any], dest: Path) -> Path:
        params = {"filename": entry["filename"], "subfolder": entry.get("subfolder", ""), "type": entry.get("type", "output")}
        try:
            async with httpx.AsyncClient(timeout=300, base_url=self.base) as client, client.stream("GET", "/view", params=params) as response:
                response.raise_for_status()
                with dest.open("wb") as file:
                    async for chunk in response.aiter_bytes():
                        file.write(chunk)
        except httpx.HTTPStatusError as error:
            raise ComfyError(f"取产物失败：HTTP {error.response.status_code}") from error
        except httpx.HTTPError as error:
            raise ComfyUnavailable(f"取产物时 ComfyUI 断连：{error}") from error
        return dest


def comfy_url() -> str:
    return os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
