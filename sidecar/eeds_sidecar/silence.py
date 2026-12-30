"""Silence detection.

Prefers WyattBlue/auto-editor (Unlicense) via its v1 timeline export, and falls
back to ffmpeg silencedetect so a PC without auto-editor can still cut dead air.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path


def _ffmpeg() -> str:
    import os

    return os.environ.get("EEDS_FFMPEG", "ffmpeg")


def parse_silencedetect(log: str) -> list[dict]:
    ranges: list[dict] = []
    pending = None
    for line in log.splitlines():
        if "silence_start:" in line:
            pending = float(line.split("silence_start:")[1].strip().split()[0])
        if "silence_end:" in line and pending is not None:
            end = float(line.split("silence_end:")[1].strip().split()[0])
            ranges.append({"start": pending, "end": end})
            pending = None
    return ranges


def ranges_from_auto_editor_v1(payload: dict) -> list[dict]:
    """Convert auto-editor v1 chunks into cut ranges in seconds.

    v1 chunks are [start_frame, end_frame, speed]. Speed 0 or 99999 means cut.
    """
    timebase = payload.get("timebase") or "30/1"
    num, den = timebase.split("/")
    fps = float(num) / float(den)
    ranges = []
    for start, end, speed in payload.get("chunks") or []:
        if float(speed) in (0.0, 99999.0):
            ranges.append({"start": float(start) / fps, "end": float(end) / fps})
    return ranges


def _auto_editor() -> str | None:
    configured = os.environ.get("EEDS_AUTO_EDITOR")
    if configured and Path(configured).exists():
        return configured
    return shutil.which("auto-editor")


def detect_silence(media_path: str, min_duration: float = 2.0) -> dict:
    auto_editor = _auto_editor()
    if auto_editor:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "timeline.v1"
            # margin keeps a little air; min clip uses the requested silence length
            # by raising the silent-speed threshold through --edit and --margin.
            cmd = [
                auto_editor,
                media_path,
                "--edit",
                "audio:threshold=0.04",
                "--margin",
                "0.2s",
                "--export",
                "v1",
                "-o",
                str(out),
                "--no-open",
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode == 0 and out.is_file():
                payload = json.loads(out.read_text(encoding="utf-8"))
                ranges = [
                    item
                    for item in ranges_from_auto_editor_v1(payload)
                    if item["end"] - item["start"] >= min_duration
                ]
                return {"ranges": ranges, "engine": "auto-editor"}

    proc = subprocess.run(
        [
            _ffmpeg(),
            "-i",
            media_path,
            "-af",
            f"silencedetect=noise=-35dB:d={min_duration}",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
    )
    return {"ranges": parse_silencedetect(proc.stderr), "engine": "ffmpeg-silencedetect"}
