# Extension points

EEDS Editor stays local. These hooks are for the church's other repositories. No tokens are committed.

## EEDS-AI-Operator

Repository: https://github.com/dtlegion1/EEDS-AI-Operator

The gateway listens on port **8710** by default (LAN example `192.168.1.148`).

Relevant endpoints, from that project's README:

- `GET /health` — no auth
- `GET /api/v1/tools` — bearer token
- `POST /api/v1/tools/{name}` — bearer token

In EEDS Editor Settings, set **EEDS-AI-Operator URL**. The editor only checks `/health` in v1. A later connector can register editor tools with the gateway. Store `GATEWAY_BEARER_TOKEN` in the environment or the OS credential store, never in this repository.

OBS on EEDSPC is already reachable to that gateway at `192.168.1.15:4455` when the OBS connector is enabled. The editor does not need the OBS password to import a finished recording from disk.

## EEDS OBS controller (Camera Hub)

Repository: https://github.com/dtlegion1/EEDS-OBS-controller

The camera hub runs on EEDSPC at port **8090**. Settings default to `http://127.0.0.1:8090`. v1 only checks that the UI responds. A later version can ask the hub which service just ended and then import the matching recording.

## OBS recording folder

**Pull latest OBS recording** reads, in order:

1. The folder saved in Settings
2. The active OBS profile: `%APPDATA%\obs-studio\basic\profiles\<profile>\basic.ini`
   - Simple output: `SimpleOutput/FilePath`
   - Advanced output: `AdvOut/RecFilePath`
3. The Windows Videos folder, which is OBS's default recording path

It then picks the newest `.mkv`, `.mp4`, `.mov`, `.flv`, or `.ts` file in that folder.
