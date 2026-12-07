import ctypes
import os
import sys
from pathlib import Path

# The model runs shell commands as this same user, which could otherwise read
# the keys from /proc/<pid>/environ. PR_SET_DUMPABLE=0 closes that for this
# process; pop() below keeps the keys out of every child process.
ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)

DISPLAY = os.environ.get("DISPLAY", ":99")
HOST = os.environ.get("GROK_AGENT_HOST", "127.0.0.1")
PORT = int(os.environ.get("GROK_AGENT_PORT", "8765"))


def _read_token() -> str:
    if not os.environ.pop("GROK_AGENT_TOKEN_STDIN", ""):
        return os.environ.pop("GROK_AGENT_TOKEN", "")
    token = sys.stdin.readline().strip()
    # Child processes inherit stdin and could rewind it.
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)
    os.close(null)
    return token


TOKEN = _read_token()

HOME = Path(os.environ.get("HOME", "/home/grok")).resolve()
DOWNLOADS_DIR = HOME / "Downloads"
DATA_DIR = Path(os.environ.get("GROK_AGENT_DATA", str(HOME / ".grok-agent")))
PROFILE_DIR = DATA_DIR / "browser-profile"
SCREENSHOTS_DIR = DATA_DIR / "screenshots"

# The user's own AI agent may run on Claude; keep the server from ever reaching it, even by accident.
BLOCKED_SITES = ("anthropic.com", "claude.ai", "claude.com")

BROWSER_ARGS = [
    "--host-resolver-rules=" + ", ".join(f"MAP {s} ~NOTFOUND, MAP *.{s} ~NOTFOUND" for s in BLOCKED_SITES),
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--no-sandbox",
    "--window-size=1280,720",
]
