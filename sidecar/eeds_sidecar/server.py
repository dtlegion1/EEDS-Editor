#!/usr/bin/env python3
"""Localhost JSON sidecar. Binds to 127.0.0.1 only."""

from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from eeds_sidecar.captions_anim import pycaps_available, render_with_pycaps  # noqa: E402
from eeds_sidecar.highlights import find_highlights, find_highlights_with_clipsai  # noqa: E402
from eeds_sidecar.obs_recordings import detect_recording_folder, latest_recording  # noqa: E402
from eeds_sidecar.reframe import estimate_crop_x  # noqa: E402
from eeds_sidecar.scenes import detect_scenes  # noqa: E402
from eeds_sidecar.silence import detect_silence  # noqa: E402
from eeds_sidecar.transcribe import transcribe  # noqa: E402


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[eeds-sidecar] " + (fmt % args) + "\n")

    def _send(self, code: int, payload: dict) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read(self) -> dict:
        length = int(self.headers.get("content-length") or 0)
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self._send(
                200,
                {
                    "ok": True,
                    "ffmpeg": os.environ.get("EEDS_FFMPEG", "ffmpeg"),
                    "engines": {
                        "faster_whisper": _can_import("faster_whisper"),
                        "whisperx": _can_import("whisperx"),
                        "scenedetect": _can_import("scenedetect"),
                        "auto_editor": _which("auto-editor"),
                        "mediapipe": _can_import("mediapipe"),
                        "clipsai": _can_import("clipsai"),
                        "stable_ts": _can_import("stable_whisper"),
                        "pycaps": pycaps_available(),
                    },
                },
            )
            return
        self._send(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            body = self._read()
            if self.path == "/transcribe":
                self._send(200, transcribe(body["path"], body.get("model") or "small"))
                return
            if self.path == "/silence":
                self._send(200, detect_silence(body["path"], float(body.get("minDuration") or 2)))
                return
            if self.path == "/scenes":
                self._send(200, detect_scenes(body["path"]))
                return
            if self.path == "/highlights":
                transcript = body.get("transcript") or {"segments": []}
                count = int(body.get("count") or 3)
                seconds = float(body.get("seconds") or 60)
                aspect = body.get("aspect") or "9:16"
                engine = "transcript+energy"
                highlights = None
                if body.get("path"):
                    highlights = find_highlights_with_clipsai(body["path"], count, seconds)
                    if highlights:
                        engine = "clipsai"
                if not highlights:
                    highlights = find_highlights(transcript, count=count, seconds=seconds)
                for item in highlights:
                    item["aspect"] = aspect
                self._send(200, {"highlights": highlights, "engine": engine})
                return
            if self.path == "/captions/pycaps":
                self._send(200, render_with_pycaps(body["path"], body.get("transcript") or {}, body["output"]))
                return
            if self.path == "/reframe":
                self._send(
                    200,
                    estimate_crop_x(
                        body["path"],
                        float(body.get("start") or 0),
                        float(body.get("end") or 1),
                        int(body.get("width") or 1920),
                        int(body.get("height") or 1080),
                    ),
                )
                return
            if self.path == "/obs/latest":
                detected = detect_recording_folder(body.get("folder"))
                recording = latest_recording(detected["folder"]) if detected.get("folder") else None
                self._send(200, {**detected, "recording": recording})
                return
            self._send(404, {"error": "not found"})
        except Exception as exc:
            traceback.print_exc()
            self._send(500, {"error": str(exc)})


def _can_import(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:
        return False


def _which(name: str) -> bool:
    from shutil import which

    return which(name) is not None


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"eeds sidecar on 127.0.0.1:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
