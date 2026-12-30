import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from eeds_sidecar.highlights import find_highlights, find_highlights_with_clipsai, score_window
from eeds_sidecar.obs_recordings import current_profile_from_global_ini, recording_folder_from_ini
from eeds_sidecar.silence import parse_silencedetect, ranges_from_auto_editor_v1


def test_obs_ini_simple_and_advanced():
    simple = "[Output]\nMode=Simple\n[SimpleOutput]\nFilePath=D:\\Services\n[AdvOut]\nRecFilePath=E:\\Other\n"
    advanced = "[Output]\nMode=Advanced\n[SimpleOutput]\nFilePath=D:\\Services\n[AdvOut]\nRecFilePath=E:\\Other\n"
    assert recording_folder_from_ini(simple) == "D:\\Services"
    assert recording_folder_from_ini(advanced) == "E:\\Other"
    assert current_profile_from_global_ini("[Basic]\nProfile=Sunday\n") == "Sunday"


def test_auto_editor_v1_cut_ranges():
    payload = {
        "version": "1",
        "source": "service.mkv",
        "timebase": "30/1",
        "chunks": [[0, 30, 1], [30, 90, 0], [90, 120, 1]],
    }
    ranges = ranges_from_auto_editor_v1(payload)
    assert ranges == [{"start": 1.0, "end": 3.0}]


def test_silencedetect_parser():
    log = "silence_start: 2.0\nsilence_end: 5.5 | silence_duration: 3.5\n"
    assert parse_silencedetect(log) == [{"start": 2.0, "end": 5.5}]


def test_highlight_prefers_sermon_language():
    quiet = score_window("um so anyway the parking lot", 0.01)
    sermon = score_window("Jesus Christ is Lord and the grace of God Bondye Jezi", 0.2)
    assert sermon > quiet

    words = []
    t = 0.0
    text = "Jesus Christ grace of God amen Bondye Jezi Senye ".split()
    for i in range(80):
        token = text[i % len(text)]
        words.append({"id": f"w{i}", "text": token, "start": t, "end": t + 0.8})
        t += 1.0
    transcript = {"segments": [{"words": words, "text": " ".join(w["text"] for w in words)}]}
    found = find_highlights(transcript, count=2, seconds=20)
    assert len(found) == 2
    assert found[0]["end"] > found[0]["start"]


def test_clipsai_falls_back_when_missing():
    assert find_highlights_with_clipsai("missing.mp4", 3, 60) is None


def test_v1_json_roundtrip_shape():
    payload = {"version": "1", "source": "a.mkv", "chunks": [[0, 10, 1.0]]}
    assert json.loads(json.dumps(payload))["chunks"][0][2] == 1.0
