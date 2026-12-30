"""Shot detection via PySceneDetect (BSD-3-Clause), optional."""

from __future__ import annotations


def detect_scenes(media_path: str) -> dict:
    try:
        from scenedetect import ContentDetector, detect
    except Exception as exc:
        return {"scenes": [], "engine": "unavailable", "error": str(exc)[:160]}
    scenes = detect(media_path, ContentDetector())
    return {
        "engine": "pyscenedetect",
        "scenes": [
            {"start": start.get_seconds(), "end": end.get_seconds()}
            for start, end in scenes
        ],
    }
