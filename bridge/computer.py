"""Run commands on, and install, the cloud computer: a server over SSH or Docker here."""

from __future__ import annotations

import os
import subprocess
import threading
from pathlib import Path
from typing import Any

from bridge.sanitize import sanitize_sensitive_data
from bridge.settings import DATA_DIR, LOCAL

ROOT = Path(__file__).resolve().parents[1]
LOCAL_DIR = DATA_DIR / "computer"


def run(host: str, command: str, timeout: float) -> subprocess.CompletedProcess[str]:
    """Run a shell command as the machine's owner: root on a server, you on this one."""
    if host == LOCAL:
        argv = ["sh", "-c", command]
    else:
        argv = ["ssh", "-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "--", host, command]
    return subprocess.run(
        argv, stdin=subprocess.DEVNULL, text=True, errors="replace", capture_output=True, timeout=timeout
    )


def read_token(host: str) -> str:
    if host == LOCAL:
        return (LOCAL_DIR / "server-token").read_text(encoding="utf-8").strip()
    proc = run(host, "cat /etc/grok-agent/server-token", timeout=12)
    proc.check_returncode()
    return proc.stdout.strip()


class Installer:
    """One install at a time, with its output kept for the setup screen."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._log: list[str] = []
        self._state = "idle"

    def snapshot(self) -> dict[str, Any]:
        return {"state": self._state, "log": self._log[-12:]}

    def start(self, host: str) -> None:
        with self._lock:
            if self._state == "running":
                return
            self._state, self._log = "running", []
        threading.Thread(target=self._run, args=(host,), name="computer-install", daemon=True).start()

    def _run(self, host: str) -> None:
        env = dict(os.environ)
        if host == LOCAL:
            argv = ["sh", str(ROOT / "deploy" / "docker" / "install.sh")]
            env["GROK_LOCAL_DIR"] = str(LOCAL_DIR)
        else:
            argv = ["bash", str(ROOT / "scripts" / "deploy-docker.sh"), host, "--install-docker"]
        code = 1
        try:
            proc = subprocess.Popen(
                argv, env=env, text=True, errors="replace",
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            )
            assert proc.stdout
            for line in proc.stdout:
                if line.strip():
                    self._log.append(sanitize_sensitive_data(line.rstrip()))
            code = proc.wait()
        except OSError as exc:
            self._log.append(str(exc))
        self._state = "done" if code == 0 else "failed"


INSTALLER = Installer()
