"""Find the newest OBS recording using the same profile files OBS writes on Windows."""

from __future__ import annotations

import os
from pathlib import Path

MEDIA_EXT = {".mkv", ".mp4", ".mov", ".flv", ".ts"}


def recording_folder_from_ini(ini_text: str) -> str | None:
    section = ""
    simple = None
    advanced = None
    mode = "Simple"
    for raw in ini_text.splitlines():
        line = raw.strip()
        if not line or line.startswith(";") or line.startswith("#"):
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1]
            continue
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if section == "Output" and key == "Mode":
            mode = value
        elif section == "SimpleOutput" and key == "FilePath":
            simple = value
        elif section == "AdvOut" and key == "RecFilePath":
            advanced = value
    if mode.lower() == "advanced":
        return advanced or simple
    return simple or advanced


def current_profile_from_global_ini(ini_text: str) -> str | None:
    section = ""
    for raw in ini_text.splitlines():
        line = raw.strip()
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1]
            continue
        if section == "Basic" and line.startswith("Profile="):
            value = line.split("=", 1)[1].strip()
            return value or None
    return None


def obs_config_root() -> Path:
    if os.name == "nt":
        return Path(os.environ.get("APPDATA", "")) / "obs-studio"
    return Path.home() / ".config" / "obs-studio"


def detect_recording_folder(override: str | None = None) -> dict:
    if override and Path(override).is_dir():
        return {"folder": override, "source": "settings"}
    root = obs_config_root()
    profile = "Untitled"
    global_ini = root / "global.ini"
    if global_ini.is_file():
        profile = current_profile_from_global_ini(global_ini.read_text(encoding="utf-8", errors="replace")) or profile
    basic = root / "basic" / "profiles" / profile / "basic.ini"
    if basic.is_file():
        folder = recording_folder_from_ini(basic.read_text(encoding="utf-8", errors="replace"))
        if folder:
            return {"folder": folder, "source": "obs-profile"}
    videos = Path.home() / "Videos"
    return {"folder": str(videos), "source": "videos-default"}


def latest_recording(folder: str) -> dict | None:
    root = Path(folder)
    if not root.is_dir():
        return None
    best = None
    for entry in root.iterdir():
        if not entry.is_file() or entry.suffix.lower() not in MEDIA_EXT:
            continue
        stat = entry.stat()
        if best is None or stat.st_mtime > best["mtime"]:
            best = {"path": str(entry), "mtime": stat.st_mtime, "size": stat.st_size}
    return best
