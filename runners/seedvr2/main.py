"""SeedVR2: one-step restoration/upscale for a still or a clip."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from runner.base import ComfyRunner, make_client, serve
from runner.server import RunnerModel, RunRequest
from runner.workflow import find, find_all, put

MODEL = RunnerModel(model_key="seedvr2", need_mib=9000, runtime_headroom_mib=1500, load_sec_est=30, policy="ephemeral")


class SeedVR2(ComfyRunner):
    def pick_workflow(self, request: RunRequest) -> str:
        mime = str(request.input.get("input_mime", "image/png"))
        return self.workflows["video" if mime.startswith("video/") else "image"]

    async def patch(self, graph: dict[str, Any], request: RunRequest, work: Path) -> None:
        url = str(request.input.get("input_url", ""))
        if url == "":
            raise ValueError("要放大的素材没给")
        mime = str(request.input.get("input_mime", "image/png"))
        name = await self.fetch_upload(url, work, f"{request.job_id}-input", mime)

        loader = (find_all(graph, "LoadImage") or find_all(graph, "LoadVideo"))
        if not loader:
            raise RuntimeError("放大工作流里没有输入节点")
        node = loader[0]
        if "image" in node["inputs"]:
            put(node, "image", name)
        elif "file" in node["inputs"]:
            put(node, "file", name)
        if "video" in node["inputs"]:
            put(node, "video", name)

        scale = 2 if int(request.input.get("scale", 2)) not in (2, 4) else int(request.input.get("scale", 2))
        for resize in find_all(graph, "ResizeImageMaskNode"):
            resize["inputs"]["resize_type"] = "scale by multiplier"
            resize["inputs"].setdefault("scale_method", "lanczos")
            resize["inputs"]["resize_type.multiplier"] = scale
        sampler = find(graph, "KSampler")
        if "seed" in sampler["inputs"]:
            put(sampler, "seed", 42)
        images = find_all(graph, "SaveImage")
        saver = images[0] if images else None
        if saver is not None and "filename_prefix" in saver["inputs"]:
            put(saver, "filename_prefix", f"gen-studio/{request.job_id}")
        for video in find_all(graph, "SaveVideo"):
            if "filename_prefix" in video["inputs"]:
                put(video, "filename_prefix", f"gen-studio/{request.job_id}")


def main() -> None:
    serve(
        SeedVR2({"image": "utility_seedvr2_3b_int8_upscale_image.json", "video": "utility_seedvr2_3b_int8_upscale_video.json"}, [MODEL], make_client()),
        int(os.environ.get("RUNNER_PORT", "3726")),
    )


if __name__ == "__main__":
    main()
