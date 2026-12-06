#!/usr/bin/env python3
"""Fake runner for gen-studio: implements the five worker↔runner endpoints and
writes a placeholder image / video / audio. Used by compose profile `fake` and
the runner tests; never on a GPU machine.

    FAKE_RUNNER_PORT=3731 FAKE_RUNNER_MODELS=minimax-h3-image python3 fake_runner.py
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

PORT = int(os.environ.get("FAKE_RUNNER_PORT", "3731"))
MODELS = [entry for entry in os.environ.get("FAKE_RUNNER_MODELS", "minimax-h3-image,minimax-h3-fl2va,minimax-h3-ref2va,minimax-music3,seedvr2").split(",") if entry]
STEP_SECONDS = float(os.environ.get("FAKE_RUNNER_STEP_SECONDS", "0.15"))
FAIL = os.environ.get("FAKE_RUNNER_FAIL", "")
UPLOAD_TOKEN = os.environ.get("FAKE_RUNNER_UPLOAD_TOKEN", "")

CANCEL = threading.Event()
LOCK = threading.Lock()
BUSY = {"job": None}


def artifact_kind(model: str, job_input: dict) -> str:
    if model == "seedvr2":
        return "video" if str(job_input.get("input_mime", "")).startswith("video/") else "image"
    if model == "minimax-music3":
        return "audio"
    if "video" in model or "fl2va" in model or "ref2va" in model:
        return "video"
    return "image"


def make_artifact(kind: str) -> tuple[str, str]:
    """Returns (filename, mime)."""
    tmp = Path(tempfile.mkdtemp(prefix="fake-runner-"))
    if kind == "image":
        target = tmp / "output.png"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x4a6fa5:s=512x512", "-frames:v", "1", str(target)],
            check=True,
        )
        return str(target), "image/png"
    if kind == "audio":
        target = tmp / "output.mp3"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5", "-c:a", "libmp3lame", "-q:a", "5", str(target)],
            check=True,
        )
        return str(target), "audio/mpeg"
    target = tmp / "output.mp4"
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=0x4a6fa5:s=640x360:d=1.5",
            "-f", "lavfi", "-i", "sine=frequency=330:duration=1.5",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", str(target),
        ],
        check=True,
    )
    return str(target), "video/mp4"


def publish(path: str, name: str, upload_target: str) -> str:
    if upload_target.startswith("http://") or upload_target.startswith("https://"):
        import urllib.request

        data = Path(path).read_bytes()
        request = urllib.request.Request(f"{upload_target.rstrip('/')}/{name}", data=data, method="PUT")
        if UPLOAD_TOKEN:
            request.add_header("x-worker-token", UPLOAD_TOKEN)
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.headers.get("x-artifact-url", f"{upload_target.rstrip('/')}/{name}")
    directory = Path(upload_target)
    directory.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(path, directory / name)
    return f"file://{directory / name}"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: object) -> None:
        print(f"{self.address_string()} {fmt % args}", flush=True)

    def json(self, status: int, body: dict) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def body(self) -> dict:
        length = int(self.headers.get("content-length", "0"))
        return json.loads(self.rfile.read(length) or b"{}")

    def do_GET(self) -> None:
        if self.path == "/runner/info":
            self.json(200, {"models": [{"model_key": model, "need_mib": 1000, "runtime_headroom_mib": 1500, "load_sec_est": 5, "policy": "ephemeral"} for model in MODELS]})
        elif self.path == "/healthz":
            self.json(200, {"ok": True, "running": BUSY["job"]})
        else:
            self.json(404, {"error": "not found"})

    def do_POST(self) -> None:
        if self.path == "/runner/load":
            self.body()
            self.json(200, {"ok": True})
            return
        if self.path == "/runner/unload":
            self.body()
            self.json(200, {"ok": True})
            return
        if self.path == "/runner/interrupt":
            body = self.body()
            CANCEL.set()
            self.json(200, {"interrupted": body.get("job_id"), "running": BUSY["job"]})
            return
        if self.path == "/runner/run":
            body = self.body()
            self.stream_run(body)
            return
        self.json(404, {"error": "not found"})

    def stream_run(self, body: dict) -> None:
        job_id = body.get("job_id", str(uuid.uuid4()))
        model = body.get("model_key", MODELS[0] if MODELS else "")
        job_input = body.get("input", {})
        upload_target = body.get("upload_target", "")
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("cache-control", "no-cache")
        self.send_header("connection", "close")
        self.end_headers()

        def emit(event: str, data: dict) -> bool:
            try:
                self.wfile.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode())
                self.wfile.flush()
                return True
            except (BrokenPipeError, ConnectionResetError):
                return False

        CANCEL.clear()
        with LOCK:
            BUSY["job"] = job_id
        emit("progress", {"stage": "loading_model", "progress": 0.02, "message": "装着模型"})
        for step in range(1, 5):
            time.sleep(STEP_SECONDS)
            if CANCEL.is_set():
                emit("done", {"status": "cancelled"})
                with LOCK:
                    BUSY["job"] = None
                return
            emit("progress", {"stage": "running", "progress": 0.05 + step * 0.2, "step": step, "total_steps": 4, "eta_sec": int((4 - step) * STEP_SECONDS), "message": f"第 {step} 步"})
        if FAIL:
            emit("error", {"error_code": FAIL, "retryable": FAIL in {"worker_lost", "vram_preempted", "runner_crashed"}, "message": f"模拟失败：{FAIL}"})
            with LOCK:
                BUSY["job"] = None
            return
        kind = artifact_kind(model, job_input)
        path, mime = make_artifact(kind)
        name = Path(path).name
        try:
            url = publish(path, name, upload_target) if upload_target else ""
        except Exception as error:  # noqa: BLE001 - surfaced to the worker
            emit("error", {"error_code": "transient_network", "retryable": True, "message": f"上传失败：{error}"})
            with LOCK:
                BUSY["job"] = None
            return
        size = Path(path).stat().st_size
        shutil.rmtree(Path(path).parent, ignore_errors=True)
        emit("done", {"status": "succeeded", "artifacts": [{"name": name, "mime": mime, "bytes": size, "url": url}]})
        with LOCK:
            BUSY["job"] = None


if __name__ == "__main__":
    server = ThreadingHTTPServer((os.environ.get("FAKE_RUNNER_HOST", "0.0.0.0"), PORT), Handler)
    print(f"fake runner on http://127.0.0.1:{PORT} models={','.join(MODELS)}", flush=True)
    server.serve_forever()
