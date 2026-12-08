import asyncio
import json
import sys
from pathlib import Path

import pytest
from aiohttp import web

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "common"))

FIXTURES = Path(__file__).resolve().parent / "fixtures"

PNG = (FIXTURES / "small.png")


class FakeComfy:
    def __init__(self):
        self.graph: dict = {}
        self.uploaded: list[str] = []
        self.submitted: dict | None = None
        self.interrupted = 0
        self.instant = False
        self.fail_free = False
        self.extra_output = False
        self.fail_asset = False
        self.upload_dir: Path | None = None

    async def convert(self, request: web.Request) -> web.Response:
        await request.json()
        return web.json_response(self.graph)

    async def upload(self, request: web.Request) -> web.Response:
        reader = await request.multipart()
        while True:
            part = await reader.next()
            if part is None:
                return web.json_response({"error": "no file"}, status=400)
            if part.filename:
                break
        self.uploaded.append(part.filename)
        data = await part.read()
        target = self.upload_dir or FIXTURES / "uploads"
        target.mkdir(parents=True, exist_ok=True)
        (target / part.filename).write_bytes(data)
        return web.json_response({"name": part.filename, "subfolder": "", "type": "input"})

    async def prompt(self, request: web.Request) -> web.Response:
        body = await request.json()
        self.submitted = body["prompt"]
        return web.json_response({"prompt_id": "p1"})

    async def history(self, request: web.Request) -> web.Response:
        outputs = {"9": {"images": [{"filename": "out.png", "subfolder": "", "type": "output"}]}}
        if self.extra_output:
            outputs["9"]["images"].append({"filename": "second.png", "subfolder": "", "type": "output"})
            outputs["10"] = {"images": [{"filename": "compare.png", "subfolder": "", "type": "temp"}]}
        return web.json_response({"p1": {"status": {"status_str": "success"}, "outputs": outputs}})

    async def view(self, request: web.Request) -> web.Response:
        return web.Response(body=PNG.read_bytes(), content_type="image/png")

    async def stats(self, request: web.Request) -> web.Response:
        return web.json_response({"system": {}})

    async def interrupt(self, request: web.Request) -> web.Response:
        self.interrupted += 1
        return web.json_response({})

    async def free(self, request: web.Request) -> web.Response:
        return web.json_response({} if not self.fail_free else {"error": "busy"}, status=200 if not self.fail_free else 503)

    async def asset(self, request: web.Request) -> web.Response:
        if self.fail_asset:
            return web.json_response({"error": "down"}, status=503)
        return web.Response(body=PNG.read_bytes(), content_type="image/png")

    async def redirect(self, request: web.Request) -> web.Response:
        raise web.HTTPFound("/files/small.png")

    async def ws(self, request: web.Request) -> web.WebSocketResponse:
        socket = web.WebSocketResponse()
        await socket.prepare(request)

        async def run():
            if self.instant:
                return
            await asyncio.sleep(0.02)
            await socket.send_json({"type": "progress", "data": {"value": 2, "max": 6, "prompt_id": "p1"}})
            await asyncio.sleep(0.02)
            await socket.send_json({"type": "executing", "data": {"node": None, "prompt_id": "p1"}})

        task = asyncio.create_task(run())
        async for _ in socket:
            pass
        await task
        return socket


@pytest.fixture
async def comfy(tmp_path):
    server = FakeComfy()
    server.upload_dir = tmp_path / "uploads"
    app = web.Application()
    app.router.add_post("/workflow/convert", server.convert)
    app.router.add_post("/upload/image", server.upload)
    app.router.add_post("/prompt", server.prompt)
    app.router.add_get("/history/{id}", server.history)
    app.router.add_get("/view", server.view)
    app.router.add_get("/system_stats", server.stats)
    app.router.add_post("/interrupt", server.interrupt)
    app.router.add_post("/free", server.free)
    app.router.add_get("/files/{name}", server.asset)
    app.router.add_get("/redirect", server.redirect)
    app.router.add_get("/ws", server.ws)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    server.url = f"http://127.0.0.1:{port}"
    yield server
    await runner.cleanup()


@pytest.fixture(autouse=True)
def clean_uploads(tmp_path):
    (tmp_path / "repo-uploads").mkdir(exist_ok=True)
    yield


def api_graph(name: str) -> dict:
    return json.loads((FIXTURES / "api" / name).read_text())
