import asyncio
import json
from pathlib import Path
from typing import ClassVar

import httpx
import pytest
from runner.comfy import ComfyClient, ComfyUnavailable
from runner.server import (
    ProducedArtifact,
    RunnerModel,
    RunRequest,
    artifact_root,
    create_app,
    download,
)


class Dummy:
    models: ClassVar = [RunnerModel(model_key="m", need_mib=1)]
    interrupted = False

    async def load(self, model_key: str) -> None:
        assert model_key == "m"

    async def unload(self, model_key: str) -> None:
        pass

    async def run(self, request: RunRequest, emit, cancel: asyncio.Event):
        await emit("progress", {"stage": "running", "progress": 0.5, "totalSteps": 4})
        target = artifact_root() / request.job_id / "out.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(Path(__file__).parent.joinpath("fixtures/small.png").read_bytes())
        return [ProducedArtifact(path=target, name="out.png", mime="image/png")]

    async def interrupt(self, job_id: str) -> bool:
        self.interrupted = True
        return True


async def stream(client: httpx.AsyncClient, body: dict) -> str:
    async with client.stream("POST", "/runner/run", json=body) as response:
        assert response.status_code == 200
        text = ""
        async for chunk in response.aiter_text():
            text += chunk
        return text


@pytest.mark.asyncio
async def test_protocol_camel_and_artifact_event(tmp_path, monkeypatch):
    monkeypatch.setenv("RUNNER_ARTIFACT_DIR", str(tmp_path))
    backend = Dummy()
    transport = httpx.ASGITransport(app=create_app(backend))
    async with httpx.AsyncClient(transport=transport, base_url="http://runner") as client:
        info = await client.get("/runner/info")
        assert info.json()["models"][0]["modelKey"] == "m"
        assert (await client.post("/runner/load", json={"modelKey": "m"})).status_code == 200
        text = await stream(client, {"jobId": "j1", "modelKey": "m", "input": {}})
        assert "event: artifact" in text
        block = next(part for part in text.split("\n\n") if part.startswith("event: artifact"))
        payload = json.loads(next(line[6:] for line in block.splitlines() if line.startswith("data: ")))
        assert payload["path"].endswith("out.png")
        assert "event: done" in text
        assert text.rstrip().endswith("event: done\ndata: {}")
        interrupt = await client.post("/runner/interrupt", json={"jobId": "j1"})
        assert interrupt.json()["backend"] is True


@pytest.mark.asyncio
async def test_job_id_traversal_rejected(tmp_path, monkeypatch):
    monkeypatch.setenv("RUNNER_ARTIFACT_DIR", str(tmp_path))
    transport = httpx.ASGITransport(app=create_app(Dummy()))
    async with httpx.AsyncClient(transport=transport, base_url="http://runner") as client:
        for job_id in ("../x", ".", ""):
            response = await client.post("/runner/run", json={"jobId": job_id, "modelKey": "m", "input": {}})
            assert response.status_code == 422


@pytest.mark.asyncio
async def test_value_error_is_invalid_input(tmp_path, monkeypatch):
    monkeypatch.setenv("RUNNER_ARTIFACT_DIR", str(tmp_path))

    class Bad(Dummy):
        async def run(self, request, emit, cancel):
            raise ValueError("首帧没给")

    transport = httpx.ASGITransport(app=create_app(Bad()))
    async with httpx.AsyncClient(transport=transport, base_url="http://runner") as client:
        text = await stream(client, {"jobId": "bad", "modelKey": "m", "input": {}})
        block = next(part for part in text.split("\n\n") if part.startswith("event: error"))
        payload = json.loads(next(line[6:] for line in block.splitlines() if line.startswith("data: ")))
        assert payload["code"] == "invalid_input"
        assert payload["retryable"] is False


@pytest.mark.asyncio
async def test_history_http_error_is_retryable():
    with pytest.raises(ComfyUnavailable):
        await ComfyClient("http://127.0.0.1:1").history("p1")


@pytest.mark.asyncio
async def test_runner_token(monkeypatch):
    monkeypatch.setenv("RUNNER_TOKEN", "secret-token")
    transport = httpx.ASGITransport(app=create_app(Dummy()))
    async with httpx.AsyncClient(transport=transport, base_url="http://runner") as client:
        assert (await client.get("/runner/info")).status_code == 401
        assert (await client.get("/runner/info", headers={"x-runner-token": "secret-token"})).status_code == 200


@pytest.mark.asyncio
async def test_download_limit_and_origin(comfy, tmp_path, monkeypatch):
    monkeypatch.setenv("ALLOWED_ASSET_ORIGINS", comfy.url)
    monkeypatch.setenv("MAX_ASSET_BYTES", "200")
    await download(f"{comfy.url}/files/x", tmp_path / "x.png")
    assert (tmp_path / "x.png").stat().st_size == 156
    for blocked in (
        "http://other.test/a.png",
        "ftp://other.test/a.png",
        "http://user@169.254.169.254/latest/meta-data",
        "http://169.254.170.2/x",
        "http://metadata.google.internal/x",
        "http://127.0.0.1:8188/system_stats",
    ):
        with pytest.raises(ValueError):
            await download(blocked, tmp_path / "y.png")
    with pytest.raises(ValueError):
        await download(f"{comfy.url}/redirect", tmp_path / "z.png")
    comfy.fail_asset = True
    with pytest.raises(httpx.HTTPStatusError):
        await download(f"{comfy.url}/files/a.png", tmp_path / "e.png")


@pytest.mark.asyncio
async def test_unload_surfaces_free_error(comfy):
    client = ComfyClient(comfy.url)
    comfy.fail_free = True
    with pytest.raises(ComfyUnavailable):
        await client.free()


@pytest.mark.asyncio
async def test_download_fallback_without_allowlist(tmp_path, monkeypatch):
    monkeypatch.delenv("ALLOWED_ASSET_ORIGINS", raising=False)

    async def lookup(host, port, **kwargs):
        return [(2, 1, 6, "", ("192.0.2.10", port))]

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", lookup)
    for blocked in (
        "http:///x",
        "http://[::ffff:127.0.0.1]/x",
        "http://169.254.43518/",
        "http://[fd00:ec2:0:0:0:0:0:254]/x",
        "http://metadata.google.internal./x",
        "http://internal.test/x",
    ):
        with pytest.raises(ValueError):
            await download(blocked, tmp_path / "z.png")


@pytest.mark.asyncio
async def test_download_pins_first_resolution(tmp_path, monkeypatch):
    monkeypatch.delenv("ALLOWED_ASSET_ORIGINS", raising=False)
    calls = 0

    async def lookup(host, port, **kwargs):
        nonlocal calls
        calls += 1
        address = "93.184.216.34" if calls == 1 else "127.0.0.1"
        return [(2, 1, 6, "", (address, port))]

    seen: dict = {}

    async def fake_fetch(url, dest, address, host, port):
        seen.update(url=url, address=address, host=host, port=port)
        dest.write_bytes(b"ok")
        return dest

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", lookup)
    monkeypatch.setattr("runner.server._fetch", fake_fetch)
    await download("http://rebind.example/a.png", tmp_path / "a.png")
    assert calls == 1
    assert seen == {"url": "http://rebind.example/a.png", "address": "93.184.216.34", "host": "rebind.example", "port": 80}


@pytest.mark.asyncio
async def test_download_rejects_userinfo_and_bad_ports(tmp_path, monkeypatch):
    monkeypatch.delenv("ALLOWED_ASSET_ORIGINS", raising=False)
    for url in ("http://user:pass@93.184.216.34/x", "http://93.184.216.34:0/x", "http://[64:ff9b::7f00:1]/x"):
        with pytest.raises(ValueError):
            await download(url, tmp_path / "x")
