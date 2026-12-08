"""Loader + patcher helpers for the shipped ComfyUI workflows."""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

_HERE = Path(__file__).resolve()


def workflow_dir() -> Path:
    import os

    configured = os.environ.get("WORKFLOW_DIR")
    if configured:
        return Path(configured)
    return _HERE.parents[2] / "workflows"


class WorkflowError(Exception):
    code = "model_error"
    retryable = False


def load(name: str) -> dict[str, Any]:
    candidates = [workflow_dir() / name, _HERE.parents[2] / "runners" / "workflows" / name, Path("/runner/workflows") / name]
    for directory in _HERE.parents[2].glob("*/workflows"):
        candidates.append(directory / name)
    path = next((candidate for candidate in candidates if candidate.exists()), None)
    if path is None:
        raise WorkflowError(f"工作流文件不在：{name}")
    return json.loads(path.read_text())


def keyed(graph: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    """Stable numeric order for node ids (including '105:104' subgraph ids)."""
    def rank(key: str) -> tuple[int, tuple[int, ...]]:
        parts = tuple(int(part) for part in key.split(":") if part.isdigit())
        return (0, parts) if parts else (1, ())

    return sorted(graph.items(), key=lambda entry: rank(entry[0]))


def find(graph: dict[str, Any], class_type: str) -> dict[str, Any]:
    for _, node in keyed(graph):
        if node.get("class_type") == class_type:
            return node
    raise WorkflowError(f"工作流里找不到 {class_type} 节点")


def find_all(graph: dict[str, Any], class_type: str) -> list[dict[str, Any]]:
    return [node for _, node in keyed(graph) if node.get("class_type") == class_type]


def put(node: dict[str, Any], name: str, value: Any) -> None:
    inputs = node.setdefault("inputs", {})
    if name not in inputs:
        raise WorkflowError(f"{node.get('class_type')} 没有 {name} 输入")
    inputs[name] = value


def images(graph: dict[str, Any]) -> list[dict[str, Any]]:
    return find_all(graph, "LoadImage")


def clone(workflow: dict[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(workflow)


MIME_BY_SUFFIX = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
}
