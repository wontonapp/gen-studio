"""MiniMax H3 Image: text to image and reference editing through ComfyUI."""
from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import Any

from runner.base import ComfyRunner, make_client, serve
from runner.server import RunnerModel, RunRequest
from runner.workflow import WorkflowError, find, find_all, images, put

MODEL = RunnerModel(model_key="minimax-h3-image", need_mib=23500, runtime_headroom_mib=2000, load_sec_est=60, policy="on_demand")


class H3Image(ComfyRunner):
    def pick_workflow(self, request: RunRequest) -> str:
        refs = request.input.get("images") or []
        return self.workflows["edit" if refs else "text"]

    async def patch(self, graph: dict[str, Any], request: RunRequest, work: Path) -> None:
        prompt = str(request.input.get("prompt", ""))
        width = int(request.input.get("width", 1024))
        height = int(request.input.get("height", 1024))
        seed = int(request.input.get("seed", secrets.randbelow(2**32)))
        steps = int(request.input.get("steps", 6))
        conditioning = find(graph, "MiniMaxH3ImageConditioning")
        put(conditioning, "prompt", prompt)
        put(conditioning, "width", width)
        put(conditioning, "height", height)
        sampler = find(graph, "KSampler")
        put(sampler, "seed", seed)
        put(sampler, "steps", steps)
        save = find(graph, "SaveImage")
        put(save, "filename_prefix", f"gen-studio/{request.job_id}")

        refs = [str(url) for url in request.input.get("images") or []][:16]
        if not refs:
            return
        loaders = images(graph)
        if len(loaders) == 0:
            raise WorkflowError("编辑工作流里没有 LoadImage")
        first = loaders[0]
        uploaded = await self.fetch_and_upload(refs[0], work, f"{request.job_id}-ref-0")
        put(first, "image", uploaded)
        # The placeholder nodes after the first are copies of the resize step.
        resizes = find_all(graph, "ResizeImageMaskNode")
        resize = resizes[0]
        for node in resizes:
            node["inputs"]["resize_type"] = "scale by multiplier"
            node["inputs"].setdefault("scale_method", "lanczos")
            node["inputs"].setdefault("resize_type.multiplier", 1.0)
        for index, url in enumerate(refs[1:], start=1):
            name = await self.fetch_and_upload(url, work, f"{request.job_id}-ref-{index}")
            load_id = f"ref_load_{index}"
            graph[load_id] = {"class_type": "LoadImage", "inputs": {"image": name}}
            resize_id = f"ref_resize_{index}"
            graph[resize_id] = {"class_type": "ResizeImageMaskNode", "inputs": {**resize["inputs"], "resize_type": "scale by multiplier", "resize_type.multiplier": 1.0, "scale_method": "lanczos", "input": [load_id, 0]}}
            conditioning["inputs"][f"images.image_{index + 1}"] = [resize_id, 0]
            expander = find(graph, "TextGenerateV2")
            if index == 1:
                expander["inputs"]["images.image2"] = [resize_id, 0]

    async def fetch_and_upload(self, url: str, work: Path, prefix: str):
        path = await self.fetch(url, work / f"{prefix}.png")
        return await self.client.upload(path, f"{prefix}.png")


def main() -> None:
    client = make_client()
    port = int(os.environ.get("RUNNER_PORT", "3722"))
    serve(H3Image({"text": "image_minimax_h3_image_t2i.json", "edit": "image_minimax_h3_image_edit.json"}, [MODEL], client), port)


if __name__ == "__main__":
    main()
