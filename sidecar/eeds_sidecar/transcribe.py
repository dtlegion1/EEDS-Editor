"""Local transcription with word timestamps.

Primary engine: SYSTRAN/faster-whisper (MIT), CPU int8 by default, CUDA when
available. multilingual=True re-detects language about every 30 seconds so
English, French, and Haitian Creole can mix in one service.

Optional: WhisperX alignment (BSD-2-Clause) when the package imports cleanly.
stable-ts is archived upstream and is not a dependency.
"""

from __future__ import annotations

import uuid
from typing import Any

_MODEL = None
_MODEL_NAME = None


def _device() -> tuple[str, str]:
    try:
        import ctranslate2

        if ctranslate2.get_cuda_device_count() > 0:
            return "cuda", "float16"
    except Exception:
        pass
    return "cpu", "int8"


def load_model(name: str):
    global _MODEL, _MODEL_NAME
    if _MODEL is not None and _MODEL_NAME == name:
        return _MODEL
    from faster_whisper import WhisperModel

    device, compute = _device()
    _MODEL = WhisperModel(name, device=device, compute_type=compute)
    _MODEL_NAME = name
    return _MODEL


def _lang(code: str | None) -> str:
    if code in {"en", "fr", "ht"}:
        return code
    return "und"


def transcribe(media_path: str, model_name: str = "small") -> dict[str, Any]:
    model = load_model(model_name)
    segments_iter, info = model.transcribe(
        media_path,
        word_timestamps=True,
        multilingual=True,
        vad_filter=True,
        condition_on_previous_text=False,
    )
    segments = []
    for segment in segments_iter:
        language = _lang(getattr(segment, "language", None) or info.language)
        words = []
        for word in segment.words or []:
            words.append(
                {
                    "id": f"w_{uuid.uuid4().hex[:10]}",
                    "text": (word.word or "").strip(),
                    "start": float(word.start),
                    "end": float(word.end),
                    "language": language,
                }
            )
        segments.append(
            {
                "id": f"seg_{uuid.uuid4().hex[:10]}",
                "start": float(segment.start),
                "end": float(segment.end),
                "text": (segment.text or "").strip(),
                "language": language,
                "words": words,
            }
        )
    transcript = {"language": _lang(info.language), "segments": segments, "engine": "faster-whisper"}
    transcript = maybe_refine_stable_ts(media_path, transcript, model_name)
    aligned = maybe_align_whisperx(media_path, transcript)
    return aligned


def maybe_refine_stable_ts(media_path: str, transcript: dict, model_name: str) -> dict:
    """Optional stable-ts pass. Upstream is archived, so this runs only if installed."""
    try:
        import stable_whisper
    except Exception:
        transcript["stabilizer"] = "none"
        return transcript
    try:
        model = stable_whisper.load_faster_whisper(model_name)
        result = model.transcribe(media_path, word_timestamps=True)
        refined = []
        for segment in result.segments:
            words = []
            for word in segment.words or []:
                words.append(
                    {
                        "id": f"w_{uuid.uuid4().hex[:10]}",
                        "text": (word.word or "").strip(),
                        "start": float(word.start),
                        "end": float(word.end),
                        "language": transcript.get("language") or "und",
                    }
                )
            refined.append(
                {
                    "id": f"seg_{uuid.uuid4().hex[:10]}",
                    "start": float(segment.start),
                    "end": float(segment.end),
                    "text": (segment.text or "").strip(),
                    "language": transcript.get("language") or "und",
                    "words": words,
                }
            )
        if refined:
            transcript["segments"] = refined
            transcript["engine"] = "faster-whisper+stable-ts"
            transcript["stabilizer"] = "stable-ts"
        return transcript
    except Exception as exc:
        transcript["stabilizer"] = "none"
        transcript["stabilizerError"] = str(exc)[:200]
        return transcript


def maybe_align_whisperx(media_path: str, transcript: dict) -> dict:
    try:
        import whisperx  # type: ignore
    except Exception:
        transcript["alignment"] = "faster-whisper"
        return transcript
    try:
        device = "cpu"
        audio = whisperx.load_audio(media_path)
        language = transcript.get("language") if transcript.get("language") in {"en", "fr"} else "en"
        model_a, metadata = whisperx.load_align_model(language_code=language, device=device)
        raw = {
            "segments": [
                {"start": seg["start"], "end": seg["end"], "text": seg["text"]}
                for seg in transcript["segments"]
            ]
        }
        aligned = whisperx.align(raw["segments"], model_a, metadata, audio, device)
        # Keep original word ids where counts match; otherwise rebuild ids.
        for seg, aligned_seg in zip(transcript["segments"], aligned.get("segments") or []):
            aligned_words = aligned_seg.get("words") or []
            if len(aligned_words) == len(seg["words"]):
                for word, aligned_word in zip(seg["words"], aligned_words):
                    if aligned_word.get("start") is not None:
                        word["start"] = float(aligned_word["start"])
                    if aligned_word.get("end") is not None:
                        word["end"] = float(aligned_word["end"])
        transcript["alignment"] = "whisperx"
        transcript["engine"] = "faster-whisper+whisperx"
    except Exception as exc:
        transcript["alignment"] = "faster-whisper"
        transcript["alignmentError"] = str(exc)[:200]
    return transcript
