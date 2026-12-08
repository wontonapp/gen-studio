"""MiniMax H3 Video: first/last-frame and reference-image clips with audio."""
from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import Any

from runner.base import ComfyRunner, make_client, serve
from runner.server import RunnerModel, RunRequest
from runner.workflow import find, images, put

MODELS = [
    RunnerModel(model_key="minimax-h3-fl2va", need_mib=27500, runtime_headroom_mib=2000, load_sec_est=90),
    RunnerModel(model_key="minimax-h3-ref2va", need_mib=27500, runtime_headroom_mib=2000, load_sec_est=90),
]


class H3Video(ComfyRunner):
    def pick_workflow(self, request: RunRequest) -> str:
        return self.workflows["ref2va" if request.model_key == "minimax-h3-ref2va" else "fl2va"]

    async def patch(self, graph: dict[str, Any], request: RunRequest, work: Path) -> None:
        prompt = str(request.input.get("prompt", ""))
        width = int(request.input.get("width", 1344))
        height = int(request.input.get("height", 768))
        frames = int(request.input.get("frames", 149))
        seed = int(request.input.get("seed", secrets.randbelow(2**32)))
        if request.model_key == "minimax-h3-ref2va":
            node = find(graph, "MiniMaxH3ReferenceToVideo")
            put(node, "prompt", prompt)
            put(node, "width", width)
            put(node, "height", height)
            put(node, "length", frames)
            await self.patch_references(graph, node, request, work)
        else:
            node = find(graph, "MiniMaxH3ImageToVideo")
            put(node, "prompt", prompt)
            put(node, "width", width)
            put(node, "height", height)
            put(node, "length", frames)
            await self.patch_frames(graph, node, request, work)
        noise = find(graph, "RandomNoise")
        put(noise, "noise_seed", seed)
        scheduler = find(graph, "BasicScheduler")
        if "steps" in scheduler["inputs"]:
            put(scheduler, "steps", int(request.input.get("steps", 20)))
        save = find(graph, "SaveVideo")
        if "filename_prefix" in save["inputs"]:
            put(save, "filename_prefix", f"gen-studio/{request.job_id}")

    async def patch_frames(self, graph: dict[str, Any], node: dict[str, Any], request: RunRequest, work: Path) -> None:
        loaders = images(graph)
        if len(loaders) == 0:
            raise RuntimeError("首尾帧工作流缺 LoadImage")
        first_url = str(request.input.get("first_frame_url", ""))
        if first_url == "":
            raise ValueError("首帧没给")
        first_name = await self.upload_url(first_url, work, f"{request.job_id}-first")
        put(loaders[0], "image", first_name)
        last_url = str(request.input.get("last_frame_url") or "")
        if last_url == "":
            node["inputs"].pop("last_frame", None)
            if len(loaders) > 1:
                graph.pop(next(key for key, value in graph.items() if value is loaders[1]), None)
            return
        # The converter drops the optional last-frame branch when nothing links
        # it at the top level, so recreate the loader and wire it here.
        last_name = await self.upload_url(last_url, work, f"{request.job_id}-last")
        if len(loaders) > 1:
            last_loader = loaders[1]
            put(last_loader, "image", last_name)
            last_id = next(key for key, value in graph.items() if value is last_loader)
        else:
            last_id = "last_frame_load"
            graph[last_id] = {"class_type": "LoadImage", "inputs": {"image": last_name}}
        node["inputs"]["last_frame"] = [last_id, 0]

    async def patch_references(self, graph: dict[str, Any], node: dict[str, Any], request: RunRequest, work: Path) -> None:
        urls = [str(url) for url in request.input.get("reference_urls") or []][:4]
        if not urls:
            raise ValueError("参考图没给")
        loaders = images(graph)
        for index, url in enumerate(urls):
            name = await self.upload_url(url, work, f"{request.job_id}-ref-{index}")
            if index < len(loaders):
                put(loaders[index], "image", name)
                load_id = next(key for key, value in graph.items() if value is loaders[index])
            else:
                load_id = f"ref_load_{index}"
                graph[load_id] = {"class_type": "LoadImage", "inputs": {"image": name}}
            node["inputs"][f"ref_images.ref_image_{index}"] = [load_id, 0]
        for key in list(node["inputs"]):
            if key.startswith("ref_images.ref_image_") and int(key.rsplit("_", 1)[1]) >= len(urls):
                node["inputs"].pop(key)
        used = {next(key for key, value in graph.items() if value is loader) for loader in loaders[:len(urls)]}
        for graph_id, value in list(graph.items()):
            if value.get("class_type") == "LoadImage" and graph_id not in used:
                graph.pop(graph_id)

    async def upload_url(self, url: str, work: Path, prefix: str) -> str:
        path = await self.fetch(url, work / f"{prefix}.png")
        return await self.client.upload(path, f"{prefix}.png")


def main() -> None:
    serve(H3Video({"fl2va": "video_minimax_h3_i2v.json", "ref2va": "video_minimax_h3_r2v.json"}, MODELS, make_client()), int(os.environ.get("RUNNER_PORT", "3723")))


if __name__ == "__main__":
    main()
