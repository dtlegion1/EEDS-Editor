"""Highlight finding from transcript text plus audio energy.

When ClipsAI is installed, its ClipFinder can propose topic segments. The
built-in scorer always works and is what a modest CPU uses by default.
Sermon cues cover English, French, and Haitian Creole.
"""

from __future__ import annotations

import math
import re
import wave
from pathlib import Path

CUES = [
    "jesus", "christ", "god", "lord", "amen", "grace", "faith", "pray", "holy",
    "dieu", "seigneur", "jésus", "amen", "grâce", "foi", "prière", "saint",
    "bondye", "senyè", "jezi", "lamen", "gras", "lafwa", "lapriyè", "sen",
    "amen", "hallelujah", "alleluia",
]


def _tokens(text: str) -> list[str]:
    return re.findall(r"[a-zàâäéèêëïîôùûüç']+", text.lower())


def score_window(text: str, energy: float) -> float:
    tokens = _tokens(text)
    if not tokens:
        return energy * 0.2
    hits = sum(1 for token in tokens if token in CUES)
    density = hits / max(1, len(tokens))
    length_bonus = min(1.0, len(tokens) / 40)
    return density * 2.0 + energy + length_bonus * 0.3


def load_energy(wav_path: str, window: float = 1.0) -> list[float]:
    path = Path(wav_path)
    if not path.is_file():
        return []
    with wave.open(str(path), "rb") as handle:
        rate = handle.getframerate()
        frames = handle.readframes(handle.getnframes())
        width = handle.getsampwidth()
    if width != 2:
        return []
    samples = memoryview(frames).cast("h")
    step = max(1, int(rate * window))
    energies = []
    for index in range(0, len(samples), step):
        chunk = samples[index : index + step]
        if not chunk:
            break
        mean = sum(sample * sample for sample in chunk) / len(chunk)
        energies.append(math.sqrt(mean) / 32768.0)
    return energies


def energy_between(energies: list[float], start: float, end: float) -> float:
    if not energies:
        return 0.0
    lo = max(0, int(start))
    hi = min(len(energies), max(lo + 1, int(math.ceil(end))))
    window = energies[lo:hi]
    return sum(window) / len(window)


def find_highlights(transcript: dict, count: int = 3, seconds: float = 60, energies: list[float] | None = None) -> list[dict]:
    words = []
    for segment in transcript.get("segments") or []:
        for word in segment.get("words") or []:
            if not word.get("deleted"):
                words.append(word)
    if not words:
        return []
    duration = float(words[-1]["end"])
    step = max(5.0, seconds / 3)
    candidates = []
    start = float(words[0]["start"])
    while start + seconds * 0.6 <= duration:
        end = min(duration, start + seconds)
        chosen = [word for word in words if word["start"] >= start and word["end"] <= end]
        text = " ".join(word["text"] for word in chosen)
        energy = energy_between(energies or [], start, end)
        candidates.append(
            {
                "start": start,
                "end": end,
                "score": score_window(text, energy),
                "text": text[:180],
            }
        )
        start += step

    candidates.sort(key=lambda item: item["score"], reverse=True)
    picked: list[dict] = []
    for candidate in candidates:
        if any(abs(candidate["start"] - item["start"]) < seconds * 0.6 for item in picked):
            continue
        picked.append(candidate)
        if len(picked) >= count:
            break
    return [
        {
            "title": f"Highlight {index + 1}",
            "start": round(item["start"], 2),
            "end": round(item["end"], 2),
            "score": round(item["score"], 3),
            "reason": item["text"] or "Strong sermon passage",
            "aspect": "9:16",
        }
        for index, item in enumerate(picked)
    ]


def clipsai_available() -> bool:
    try:
        import clipsai  # noqa: F401

        return True
    except Exception:
        return False


def find_highlights_with_clipsai(media_path: str, count: int, seconds: float) -> list[dict] | None:
    """Use ClipsAI ClipFinder when the package and its WhisperX stack import.

    Returns None when ClipsAI is not installed or cannot run, so the caller
    can use the built-in transcript scorer.
    """
    try:
        from clipsai import ClipFinder, Transcriber
    except Exception:
        return None
    try:
        transcription = Transcriber().transcribe(audio_file_path=media_path)
        found = ClipFinder().find_clips(transcription=transcription)
    except Exception:
        return None
    highlights = []
    for index, clip in enumerate(found[:count]):
        start = float(clip.start_time)
        end = float(clip.end_time)
        if end - start > seconds * 1.5:
            end = start + seconds
        highlights.append(
            {
                "title": f"Highlight {index + 1}",
                "start": round(start, 2),
                "end": round(end, 2),
                "score": 1.0,
                "reason": "ClipsAI topic segment",
                "aspect": "9:16",
            }
        )
    return highlights or None
