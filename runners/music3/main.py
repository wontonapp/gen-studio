"""MiniMax Music 3: caption + tagged lyrics to a stereo track."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from runner.base import ComfyRunner, make_client, serve
from runner.server import RunnerModel, RunRequest
from runner.workflow import find, put

MODEL = RunnerModel(model_key="minimax-music3", need_mib=23500, runtime_headroom_mib=2000, load_sec_est=60)


class Music3(ComfyRunner):
    async def patch(self, graph: dict[str, Any], request: RunRequest, work: Path) -> None:
        prompt = str(request.input.get("prompt", ""))
        instrumental = bool(request.input.get("instrumental", False))
        lyrics = str(request.input.get("lyrics") or ("[Instrumental]" if instrumental else ""))
        duration = max(10, min(300, int(request.input.get("duration_sec", 60))))
        seed = int(request.input.get("seed", 0))
        encode = find(graph, "MiniMaxMusic3TextEncode")
        put(encode, "caption", prompt)
        put(encode, "lyrics", lyrics)
        put(encode, "seed", seed)
        put(encode, "max_duration", duration)
        latent = find(graph, "EmptyMiniMaxMusic3LatentAudio")
        put(latent, "seconds", duration)
        sampler = find(graph, "KSampler")
        put(sampler, "seed", seed)
        save = find(graph, "SaveAudioAdvanced")
        put(save, "filename_prefix", f"gen-studio/{request.job_id}")
        if "format" in save["inputs"]:
            put(save, "format", "wav" if request.input.get("output_format") == "wav" else "mp3")
        # The Comfy template has no reference-audio input (yet); uploading it
        # keeps the job from failing once the workflow grows the slot.
        reference = request.input.get("reference_audio_url")
        if isinstance(reference, str) and reference != "":
            path = await self.fetch(reference, work / "reference.wav")
            await self.client.upload(path)


def main() -> None:
    serve(Music3({"minimax-music3": "audio_minimax_music_3.json"}, [MODEL], make_client()), int(os.environ.get("RUNNER_PORT", "3725")))


if __name__ == "__main__":
    main()
