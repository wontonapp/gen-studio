import asyncio
import shutil
from pathlib import Path

import httpx
import pytest

from runner.server import ProducedArtifact, RunRequest, RunnerModel, create_app


class Dummy:
    models = [RunnerModel(model_key="m", need_mib=1)]
    interrupted = False

    async def load(self, model_key: str) -> None:
        assert model_key == "m"

    async def unload(self, model_key: str) -> None:
        pass

    async def run(self, request: RunRequest, emit, cancel: asyncio.Event):
        await emit("progress", {"stage": "running", "progress": 0.5})
        await asyncio.sleep(0.01)
        copy = Path(request.upload_target) / "source.png"
        shutil.copyfile(Path(__file__).parent / "fixtures" / "small.png", copy)
        return [ProducedArtifact(path=copy, name="out.png", mime="image/png")]

    async def interrupt(self, job_id: str) -> bool:
        self.interrupted = True
        return True


@pytest.mark.asyncio
async def test_protocol_and_publication(tmp_path):
    backend = Dummy()
    transport = httpx.ASGITransport(app=create_app(backend))
    async with httpx.AsyncClient(transport=transport, base_url="http://runner") as client:
        info = await client.get("/runner/info")
        assert info.json()["models"][0]["model_key"] == "m"
        assert (await client.post("/runner/load", json={"model_key": "m"})).status_code == 200

        async with client.stream(
            "POST",
            "/runner/run",
            json={"job_id": "j1", "model_key": "m", "input": {}, "upload_target": str(tmp_path)},
        ) as response:
            assert response.status_code == 200
            text = ""
            async for chunk in response.aiter_text():
                text += chunk
        assert "event: progress" in text
        assert "event: done" in text
        assert "succeeded" in text
        assert (tmp_path / "out.png").exists()

        interrupt = await client.post("/runner/interrupt", json={"job_id": "j1"})
        assert interrupt.json()["backend"] is True


@pytest.mark.asyncio
async def test_unload_calls_comfy(comfy, tmp_path):
    from runner.comfy import ComfyClient

    client = ComfyClient(comfy.url)
    await client.free()
    assert (await client.health()) is True
