"""Extension points for the church's other local services.

EEDS-AI-Operator gateway: http://<host>:8710  (Bearer token, never stored in git)
  GET  /health
  GET  /api/v1/tools
  POST /api/v1/tools/{name}

EEDS OBS controller (Camera Hub): http://127.0.0.1:8090
  The controller README documents the LAN UI on port 8090.

These helpers only probe reachability. They do not send credentials.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.request


def probe(url: str, timeout: float = 1.5) -> dict:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            body = response.read(300).decode("utf-8", errors="replace")
            return {"ok": True, "status": response.status, "body": body}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "status": exc.code, "error": str(exc)}
    except Exception as exc:
        return {"ok": False, "status": None, "error": str(exc)}


def operator_health(base_url: str) -> dict:
    return probe(base_url.rstrip("/") + "/health")


def controller_status(base_url: str = "http://127.0.0.1:8090") -> dict:
    # The camera hub serves its UI at /. A 200 means the process is up.
    return probe(base_url.rstrip("/") + "/")
