# Third-party software

EEDS Editor is MIT licensed. It calls other projects as libraries, command-line tools, or separate programs. No GPL or AGPL application source was copied into this repository.

| Project | Role in EEDS Editor | License | How it is used |
| --- | --- | --- | --- |
| [FFmpeg](https://ffmpeg.org/) | Probe, proxy, trim, concat, crop, caption burn-in, encode | The Windows binaries shipped in the installer are a **GPL** build from [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) because software H.264 needs libx264. FFmpeg itself is LGPL-2.1+ when built without GPL libraries. | Bundled as `ffmpeg.exe` / `ffprobe.exe` and invoked as separate programs. The installer includes the FFmpeg license text when the build archive provides it. |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | Local transcription with word timestamps | MIT | Python dependency of the sidecar |
| [CTranslate2](https://github.com/OpenNMT/CTranslate2) | Inference engine used by faster-whisper | MIT | Transitive dependency |
| [WhisperX](https://github.com/m-bain/whisperX) | Optional wav2vec2 word alignment | BSD-2-Clause | Used only if the operator installs it |
| [stable-ts](https://github.com/jianfch/stable-ts) | Optional timestamp refinement after faster-whisper | MIT | Used only if installed. Upstream development is archived, so it is not a required dependency. |
| [PySceneDetect](https://github.com/Breakthrough/PySceneDetect) | Optional shot detection | BSD-3-Clause | Python dependency; sidecar `/scenes` |
| [auto-editor](https://github.com/WyattBlue/auto-editor) | Silence / dead-air analysis | Unlicense | Optional CLI. Editor reads its v1 timeline export. Falls back to FFmpeg `silencedetect`. |
| [ClipsAI](https://github.com/ClipsAI/clipsai) | Optional topic-based highlight finder | MIT | Called when installed. Otherwise the built-in transcript and energy scorer runs. ClipsAI reframing is not required; vertical crop uses MediaPipe or center crop. |
| [MediaPipe](https://github.com/google-ai-edge/mediapipe) | Optional face-centered 9:16 crop | Apache-2.0 | Used if installed; otherwise center crop |
| [Ollama](https://github.com/ollama/ollama) | Local LLM for the assistant | MIT | Separate install. Editor talks to `127.0.0.1:11434`. |
| [pycaps](https://github.com/francozanardi/pycaps) | Optional CSS animated caption render | MIT | Called when installed and the operator enables it. Default burn-in is FFmpeg ASS karaoke, which needs no extra renderer. |
| [auto-subtitle](https://github.com/m1guelpf/auto-subtitle) | Reference for Whisper + FFmpeg caption burn-in | MIT | Ideas only; no code copied |
| [LosslessCut](https://github.com/mifi/lossless-cut) | Reference for stream-copy trims | GPL-2.0 | Ideas only. No LosslessCut code is included. The editor can emit `ffmpeg -c copy` trims. |
| [audapolis](https://github.com/bugbakery/audapolis) | Reference for transcript-based spoken-word editing | AGPL-3.0 | Ideas only. No audapolis code is included. |
| [MLT](https://github.com/mltframework/mlt) / [Shotcut](https://github.com/mltframework/shotcut) | Reference for timeline concepts | MLT LGPL-2.1; Shotcut GPL-3.0 | Ideas only. v1 timeline is a clip list rendered by FFmpeg, which keeps the Windows install smaller. |
| [Electron](https://github.com/electron/electron) | Desktop shell | MIT | Application dependency |
| [React](https://github.com/facebook/react) | UI | MIT | Application dependency |
| [pyannote.audio](https://github.com/pyannote/pyannote-audio) | Speaker diarization used by WhisperX / ClipsAI | MIT code; model weights are gated | **Not required.** Diarization stays off unless an operator later installs it and accepts the model terms. |

Whisper model weights downloaded by faster-whisper come from the OpenAI Whisper model family and are fetched on first transcription. They are not stored in this git repository.
