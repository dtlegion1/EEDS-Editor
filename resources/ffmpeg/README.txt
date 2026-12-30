FFmpeg and ffprobe binaries are downloaded at Windows installer build time.
They are not committed to this repository.

The Windows CI job fetches a GPL build from BtbN/FFmpeg-Builds
(https://github.com/BtbN/FFmpeg-Builds) because the editor needs libx264
for software encoding when no GPU encoder is available.

See THIRD_PARTY.md for license notes.
