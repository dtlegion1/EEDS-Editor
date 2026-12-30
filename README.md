# EEDS Editor

Free, open-source desktop editor for Sunday service and sermon recordings at **Église Évangélique Des Sanctifiés**. It runs on the Windows 11 OBS PC (**EEDSPC**), works on CPU, and uses a GPU encoder or CUDA when one is present. There are no paid services. Speech and language models run locally.

Built on FFmpeg, with a React timeline and a local Python helper.

## What v1 does

- Import a long OBS recording (MKV/MP4) and build a 720p-class preview proxy.
- **Pull latest OBS recording** from the folder in the active OBS profile, or from Settings.
- Transcribe locally with [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and word timestamps. English, French, and Haitian Creole are supported. Language is detected again about every 30 seconds so a mixed service is not locked to the opening language.
- Edit by selecting transcript words, or with a simple timeline: trim, split, reorder, delete, preview.
- Mark highlight clips, including vertical 9:16. The crop follows a face when MediaPipe is installed, otherwise it stays centered.
- Style burned-in captions (font, size, color, highlight color, position, karaoke) and export SRT.
- Export YouTube 1080p, Facebook 720p, Instagram Reel / Shorts vertical, or sermon MP3. Hardware H.264 (NVENC, Quick Sync, AMF) is used when FFmpeg reports it; otherwise libx264.
- Assistant chat that proposes edit commands and applies them only after confirmation. Uses Ollama when it is running, otherwise built-in rules.
- **My editing style** records edits and accept/reject decisions locally, shows the learned defaults, and can be reset.
- UI in English, French, and Haitian Creole.

## Install on EEDSPC

1. Download the GitHub Actions artifact **eeds-editor-windows-x64** from the latest workflow run and run `eeds-editor-windows-x64.exe`.
2. The installer includes FFmpeg. Windows SmartScreen may warn because the build is unsigned.
3. Install [Python 3.12](https://www.python.org/downloads/windows/) and enable **Add python.exe to PATH**.
4. From the install folder, run `resources\setup-windows.ps1` (or the copy placed by the installer). That creates a virtual environment and installs faster-whisper and PySceneDetect.
5. The setup script also installs auto-editor for silence cuts. If it is missing, the editor falls back to FFmpeg silence detection.
6. Optional face crop, stable-ts, MediaPipe, WhisperX, ClipsAI, and pycaps: install `sidecar\requirements-optional.txt` and the extra commands listed in that file.
7. Optional assistant model:
   - Install [Ollama](https://ollama.com/download).
   - `ollama pull llama3.2:3b`
   - A larger model can be chosen in Settings. `llama3.2:3b` is the default because it can run on a modest CPU.

The first transcription downloads the Whisper `small` model. Later runs stay offline.

If the Python helper is not installed, the timeline and preview still open, and the app says which helper is missing.

## Use

1. After the service, click **Pull latest OBS recording**, or **Import recording**.
2. Wait for the preview proxy. A 2–3 hour 1080p file takes a while on CPU; the proxy is what the player uses.
3. Click **Transcribe**.
4. Select words to cut them, or trim and split on the timeline.
5. Ask the assistant, for example: `find the 3 best 60-second moments from the sermon and make vertical clips with captions`, `cut out the announcements`, `remove silences longer than 2 seconds`, `make the captions yellow`, `title it Sunday sermon`.
6. Review the proposed commands, then **Apply** or **Discard**.
7. Choose an export preset and export. Use **Export SRT** for a caption file.

OBS's default recording folder on Windows is the user's Videos folder. If EEDSPC saves elsewhere, the editor reads `FilePath` or `RecFilePath` from the current OBS profile.

## Architecture

```
Electron main  →  bundled ffmpeg / ffprobe
       ↓
React UI       →  edit-command API, undo history, style profile
       ↓
Python sidecar on 127.0.0.1:8765
       → faster-whisper, optional stable-ts, optional WhisperX alignment
       → auto-editor or ffmpeg silencedetect
       → PySceneDetect scene splits, optional MediaPipe crop
       → ClipsAI highlights when installed, otherwise transcript + energy scoring
       → ASS karaoke captions, optional pycaps animated render
Ollama on 127.0.0.1:11434 when installed
```

Projects, proxies, settings, and the style profile live in the Electron user-data folder, not in git.

The edit-command API is in `src/shared/editCommands.ts`. FFmpeg argument builders are in `src/shared/ffmpeg.ts`. Both have unit tests.

## Develop

```bash
npm install
npm test
python3 -m pip install pytest
python3 -m pytest sidecar/tests -q
npm run build
```

Windows installer (on Windows, with FFmpeg already placed in `resources/ffmpeg`):

```bash
npm run dist:win
```

CI builds that installer and uploads the artifact `eeds-editor-windows-x64`.

## Church integrations

See [docs/integrations.md](docs/integrations.md).

- [EEDS-AI-Operator](https://github.com/dtlegion1/EEDS-AI-Operator) gateway, port 8710. Settings stores the URL. v1 only checks health. Do not commit the bearer token.
- [EEDS-OBS-controller](https://github.com/dtlegion1/EEDS-OBS-controller) camera hub on EEDSPC, port 8090. v1 only checks that it responds.

## Third-party licenses

See [THIRD_PARTY.md](THIRD_PARTY.md). GPL and AGPL editors were used as references only. Their source is not copied here.

## License

MIT. See [LICENSE](LICENSE).
