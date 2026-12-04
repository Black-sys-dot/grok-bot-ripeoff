"""Settings kept on this machine: which server to use, and whether bots may use local tools.

No API key here: the server holds it.
"""

from __future__ import annotations

import json
import os
import re
import threading
import uuid
from pathlib import Path
from typing import Any

DATA_DIR = Path(
    os.environ.get("GROK_USER_DATA") or (Path.home() / ".local" / "share" / "grok-ripeoff" / "user-data")
).resolve()
FILE = DATA_DIR / "config.json"

LOCAL = "local"  # the server runs in Docker on this machine
# No leading dash, so it can never be read as an ssh option.
HOST_PATTERN = r"^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$"

_LOCK = threading.Lock()


def load() -> dict[str, Any]:
    try:
        data = json.loads(FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save(**changes: Any) -> None:
    with _LOCK:
        data = {**load(), **changes}
        DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        tmp = FILE.with_name(f"config.{uuid.uuid4().hex}.tmp")
        tmp.touch(mode=0o600)
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        tmp.replace(FILE)


def computer() -> str:
    """An ssh host, LOCAL, or "" when nothing is set up yet."""
    host = os.environ.get("GROK_SSH_HOST") or load().get("computer", "")
    return host if isinstance(host, str) and re.match(HOST_PATTERN, host) else ""


def laptop_tools() -> bool:
    return load().get("laptop_tools") is True
