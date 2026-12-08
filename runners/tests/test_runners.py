import asyncio
import importlib.util
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "common"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "h3-image"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "h3-video"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "music3"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "seedvr2"))

from conftest import ROOT, api_graph

COMFY = "http://127.0.0.1:1"
from runner.comfy import ComfyClient
from runner.server import RunnerModel, RunRequest


def load_main(folder: str):
    name = folder.replace("-", "_") + "_main"
    spec = importlib.util.spec_from_file_location(name, ROOT / folder / "main.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class NoUpload:
    async def upload(self, path, name=None):
        return path.name


class NoComfy(ComfyClient):
    def __init__(self):
        super().__init__("http://127.0.0.1:1")


def offline(runner):
    async def fetch(url, dest):
        dest.write_bytes((ROOT / "tests" / "fixtures" / "small.png").read_bytes())
        return dest

    runner.fetch = fetch  # type: ignore[method-assign]
    runner.client = NoComfy()
    runner.client.upload = NoUpload().upload  # type: ignore[method-assign]
    return runner


def models_for(model_key: str, need: int = 1000) -> list[RunnerModel]:
    return [RunnerModel(model_key=model_key, need_mib=need)]


def request(model: str, payload: dict) -> RunRequest:
    return RunRequest(job_id="job_test", model_key=model, input=payload)


def collector():
    events: list[tuple[str, dict]] = []

    async def emit(event: str, data: dict) -> None:
        events.append((event, data))

    return events, emit


@pytest.mark.asyncio
async def test_image_text_to_image(comfy):
    comfy.graph = api_graph("image_t2i.json")
    H3Image = load_main("h3-image").H3Image
    runner = H3Image({"text": "image_minimax_h3_image_t2i.json"}, models_for("minimax-h3-image"), ComfyClient(comfy.url))
    events, emit = collector()
    artifacts = await runner.run(request("minimax-h3-image", {"prompt": "橘猫", "width": 2048, "height": 2048, "seed": 7, "steps": 8}), emit, asyncio.Event())
    conditioning = comfy.submitted["5"]["inputs"]
    assert conditioning["prompt"] == "橘猫"
    assert conditioning["width"] == 2048
    assert comfy.submitted["7"]["inputs"]["seed"] == 7
    assert comfy.submitted["7"]["inputs"]["steps"] == 8
    assert comfy.submitted["9"]["inputs"]["filename_prefix"].startswith("gen-studio/")
    assert artifacts[0].mime == "image/png"
    assert any(event == "progress" for event, _ in events)


@pytest.mark.asyncio
async def test_image_edit_wires_extra_references(comfy):
    comfy.graph = api_graph("image_edit.json")
    H3Image = load_main("h3-image").H3Image
    runner = H3Image({"edit": "image_minimax_h3_image_edit.json"}, models_for("minimax-h3-image"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(request("minimax-h3-image", {"prompt": "换成海边", "images": [f"{comfy.url}/files/small.png"] * 3}), emit, asyncio.Event())
    assert comfy.submitted["45"]["inputs"]["image"] == "job_test-ref-0.png"
    assert comfy.submitted["ref_load_1"]["inputs"]["image"] == "job_test-ref-1.png"
    assert comfy.submitted["5"]["inputs"]["images.image_2"][0] == "ref_resize_1"
    assert comfy.submitted["5"]["inputs"]["images.image_3"][0] == "ref_resize_2"


@pytest.mark.asyncio
async def test_video_first_and_last_frame(comfy):
    comfy.graph = api_graph("video_fl2va.json")
    H3Video = load_main("h3-video").H3Video
    runner = H3Video({"fl2va": "video_minimax_h3_i2v.json"}, models_for("minimax-h3-fl2va"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(
        request("minimax-h3-fl2va", {"prompt": "挥手", "width": 1344, "height": 768, "frames": 149, "seed": 3, "first_frame_url": f"{comfy.url}/files/a.png", "last_frame_url": f"{comfy.url}/files/b.png"}),
        emit,
        asyncio.Event(),
    )
    node = comfy.submitted["28"]["inputs"]
    assert node["prompt"] == "挥手"
    assert node["length"] == 149
    assert comfy.submitted["15"]["inputs"]["image"] == "job_test-first.png"
    assert comfy.submitted["16"]["inputs"]["image"] == "job_test-last.png"
    assert comfy.submitted["17"]["inputs"]["noise_seed"] == 3


@pytest.mark.asyncio
async def test_video_reference_images_keep_roles(comfy):
    comfy.graph = api_graph("video_r2v.json")
    H3Video = load_main("h3-video").H3Video
    runner = H3Video({"ref2va": "video_minimax_h3_r2v.json"}, models_for("minimax-h3-ref2va"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(request("minimax-h3-ref2va", {"prompt": "她", "reference_urls": [f"{comfy.url}/files/a.png", f"{comfy.url}/files/b.png"]}), emit, asyncio.Event())
    assert comfy.submitted["4"]["inputs"]["ref_images.ref_image_0"] == ["2", 0]
    assert comfy.submitted["2"]["inputs"]["image"] == "job_test-ref-0.png"
    assert comfy.submitted["3"]["inputs"]["image"] == "job_test-ref-1.png"


@pytest.mark.asyncio
async def test_music_lyrics_duration_and_format(comfy):
    comfy.graph = api_graph("music.json")
    Music3 = load_main("music3").Music3
    runner = Music3({"minimax-music3": "audio_minimax_music_3.json"}, models_for("minimax-music3"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(request("minimax-music3", {"prompt": "民谣", "lyrics": "[Verse]\n雨", "duration_sec": 120, "output_format": "wav", "seed": 9}), emit, asyncio.Event())
    encode = comfy.submitted["13"]["inputs"]
    assert encode["caption"] == "民谣"
    assert encode["lyrics"] == "[Verse]\n雨"
    assert encode["max_duration"] == 120
    assert comfy.submitted["15"]["inputs"]["seconds"] == 120
    assert comfy.submitted["35"]["inputs"]["format"] == "wav"


@pytest.mark.asyncio
async def test_music_instrumental_marks_lyrics(comfy):
    comfy.graph = api_graph("music.json")
    Music3 = load_main("music3").Music3
    runner = Music3({"minimax-music3": "audio_minimax_music_3.json"}, models_for("minimax-music3"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(request("minimax-music3", {"prompt": "钢琴", "instrumental": True, "duration_sec": 30}), emit, asyncio.Event())
    assert comfy.submitted["13"]["inputs"]["lyrics"] == "[Instrumental]"


@pytest.mark.asyncio
async def test_seedvr_scale(comfy):
    comfy.graph = api_graph("seedvr_image.json")
    SeedVR2 = load_main("seedvr2").SeedVR2
    runner = SeedVR2({"image": "utility_seedvr2_3b_int8_upscale_image.json"}, models_for("seedvr2"), ComfyClient(comfy.url))
    _, emit = collector()
    await runner.run(request("seedvr2", {"input_url": f"{comfy.url}/files/in.png", "scale": 4, "input_mime": "image/png"}), emit, asyncio.Event())
    assert comfy.submitted["57"]["inputs"]["resize_type.multiplier"] == 4
    assert comfy.submitted["57"]["inputs"]["resize_type"] == "scale by multiplier"
    assert comfy.submitted["1"]["inputs"]["image"] == "job_test-input.png"


@pytest.mark.asyncio
async def test_patch_real_converted_graphs(tmp_path):
    """Fixtures here came from the pinned ComfyUI converter, not hand-written."""
    from h3_image_main import H3Image  # type: ignore
    from h3_video_main import H3Video  # type: ignore
    from music3_main import Music3  # type: ignore
    from seedvr2_main import SeedVR2  # type: ignore

    image = offline(H3Image({"edit": "x"}, models_for("minimax-h3-image"), None))
    graph = api_graph("real_image_edit.api.json")
    await image.patch(graph, request("minimax-h3-image", {"prompt": "换背景", "images": [f"{COMFY}/files/a.png"] * 3}), tmp_path)
    conditioning = next(node for node in graph.values() if node["class_type"] == "MiniMaxH3ImageConditioning")
    assert conditioning["inputs"]["images.image_2"][0] == "ref_resize_1"
    resizes = [node for node in graph.values() if node["class_type"] == "ResizeImageMaskNode"]
    assert len(resizes) >= 2
    for resize in resizes:
        assert resize["inputs"]["resize_type"] == "scale by multiplier"
        assert resize["inputs"]["scale_method"] == "lanczos"
        assert resize["inputs"]["resize_type.multiplier"] == 1.0
    assert conditioning["inputs"]["images.image_3"][0] == "ref_resize_2"

    video = offline(H3Video({"fl2va": "x"}, models_for("minimax-h3-fl2va"), None))
    graph = api_graph("real_video_fl2va.api.json")
    await video.patch(graph, request("minimax-h3-fl2va", {"prompt": "挥手", "first_frame_url": f"{COMFY}/files/a.png"}), tmp_path)
    node = next(node for node in graph.values() if node["class_type"] == "MiniMaxH3ImageToVideo")
    assert "last_frame" not in node["inputs"]
    assert node["inputs"]["prompt"] == "挥手"
    assert sum(1 for value in graph.values() if value["class_type"] == "LoadImage") == 1

    music = offline(Music3({"m": "x"}, models_for("minimax-music3"), None))
    graph = api_graph("real_music.api.json")
    await music.patch(graph, request("minimax-music3", {"prompt": "民谣", "duration_sec": 30}), tmp_path)
    encode = next(node for node in graph.values() if node["class_type"] == "MiniMaxMusic3TextEncode")
    assert encode["inputs"]["caption"] == "民谣"

    for count in (1, 3, 4):
        video_graph = api_graph("real_video_r2v.api.json")
        await video.patch(video_graph, request("minimax-h3-ref2va", {"prompt": "她", "reference_urls": [f"{COMFY}/files/{index}.png" for index in range(count)]}), tmp_path)
        reference = next(node for node in video_graph.values() if node["class_type"] == "MiniMaxH3ReferenceToVideo")
        for index in range(count):
            load_id = reference["inputs"][f"ref_images.ref_image_{index}"][0]
            assert load_id in video_graph
            assert video_graph[load_id]["inputs"]["image"] == f"job_test-ref-{index}.png"
        assert sum(1 for value in video_graph.values() if value["class_type"] == "LoadImage") == count

    up = offline(SeedVR2({"video": "x"}, models_for("seedvr2"), None))
    graph = api_graph("real_seedvr_video.api.json")
    await up.patch(graph, request("seedvr2", {"input_url": f"{COMFY}/files/in.png", "scale": 2, "input_mime": "video/mp4"}), tmp_path)
    loader = next(node for node in graph.values() if node["class_type"] == "LoadVideo")
    assert loader["inputs"]["file"] == "job_test-input.mp4"


@pytest.mark.asyncio
async def test_fast_job_finishes_via_history_poll(comfy):
    comfy.graph = api_graph("image_t2i.json")
    comfy.instant = True
    H3Image = load_main("h3-image").H3Image
    runner = H3Image({"text": "image_minimax_h3_image_t2i.json"}, models_for("minimax-h3-image"), ComfyClient(comfy.url))
    _, emit = collector()
    artifacts = await asyncio.wait_for(runner.run(request("minimax-h3-image", {"prompt": "快"}), emit, asyncio.Event()), timeout=5)
    assert artifacts[0].mime == "image/png"


@pytest.mark.asyncio
async def test_temp_preview_filtered_and_outputs_unique(comfy):
    comfy.graph = api_graph("image_t2i.json")
    comfy.extra_output = True
    H3Image = load_main("h3-image").H3Image
    runner = H3Image({"text": "image_minimax_h3_image_t2i.json"}, models_for("minimax-h3-image"), ComfyClient(comfy.url))
    _, emit = collector()
    artifacts = await runner.run(request("minimax-h3-image", {"prompt": "两张"}), emit, asyncio.Event())
    assert [artifact.name for artifact in artifacts] == ["output-0.png", "output-1.png"]


@pytest.mark.asyncio
async def test_video_reference_three_and_four(comfy):
    H3Video = load_main("h3-video").H3Video
    for count in (3, 4):
        comfy.graph = api_graph("video_r2v.json")
        runner = H3Video({"ref2va": "video_minimax_h3_r2v.json"}, models_for("minimax-h3-ref2va"), ComfyClient(comfy.url))
        _, emit = collector()
        urls = [f"{comfy.url}/files/{index}.png" for index in range(count)]
        await runner.run(request("minimax-h3-ref2va", {"prompt": "她", "reference_urls": urls}), emit, asyncio.Event())
        node = comfy.submitted["4"]["inputs"]
        for index in range(count):
            load_id = node[f"ref_images.ref_image_{index}"][0]
            assert load_id in comfy.submitted
            assert comfy.submitted[load_id]["inputs"]["image"] == f"job_test-ref-{index}.png"
