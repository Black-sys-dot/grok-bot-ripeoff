"""Where the server keeps its data and secrets. Nothing secret comes from the environment."""

from __future__ import annotations

import os
from pathlib import Path

from bridge.sanitize import register_secret

DATA = Path(os.environ.get("GROK_SERVER_DATA", "/data"))
SECRETS = Path(os.environ.get("GROK_SERVER_SECRETS", "/secrets"))
COMPUTER_URL = "http://grok-computer:8765"
# Fixed in code: the API key is only ever sent here.
LLM_URL = "https://openrouter.ai/api/v1"
DEFAULT_MODEL = "google/gemini-2.5-flash"

_KEY_FILE = DATA / "openrouter.key"


def secret(name: str) -> str:
    value = (SECRETS / name).read_text(encoding="utf-8").strip()
    if len(value) < 32:
        raise RuntimeError(f"secret {name} is missing or too short")
    register_secret(value)
    return value


def api_key() -> str:
    try:
        key = _KEY_FILE.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return ""
    register_secret(key)
    return key


def save_api_key(key: str) -> None:
    tmp = _KEY_FILE.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    tmp.touch(mode=0o600)
    tmp.write_text(key, encoding="utf-8")
    tmp.replace(_KEY_FILE)
    register_secret(key)
