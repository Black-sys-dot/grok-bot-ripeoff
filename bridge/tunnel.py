"""Keep the connections to the cloud computer up for as long as the app is open."""

from __future__ import annotations

import os
import subprocess
import sys
import threading
from pathlib import Path

import httpx

from bridge.settings import DATA_DIR, LOCAL

ROOT = Path(__file__).resolve().parents[1]

# Socket files, not TCP ports: only this user can open them. Every website can
# reach a port on 127.0.0.1 (the desktop has no password), and any program could
# sit on the server's port and be handed its token.
# (In the runtime folder because socket paths are limited to 108 characters.)
_RUN_DIR = Path(os.environ.get("XDG_RUNTIME_DIR") or DATA_DIR)
SERVER_SOCKET = _RUN_DIR / f"grok-ripeoff-{os.getpid()}-server.sock"
DESKTOP_SOCKET = _RUN_DIR / f"grok-ripeoff-{os.getpid()}-desktop.sock"

# trust_env off: a proxy set in the environment would otherwise see the token.
SERVER = httpx.Client(
    base_url="http://server",
    transport=httpx.HTTPTransport(uds=str(SERVER_SOCKET), limits=httpx.Limits(keepalive_expiry=4)),
    trust_env=False,
)


class Tunnel:
    def __init__(self, host: str, only: tuple[str, ...] = ("server", "desktop"), label: str = "tunnel") -> None:
        self.host = host
        self.error = ""
        self.label = label
        forwards = {
            "server": (SERVER_SOCKET, "grok-server", 8770),
            "desktop": (DESKTOP_SOCKET, "grok-computer", 5900),
        }
        self._forwards = {name: forwards[name] for name in only}
        self._procs: dict[str, subprocess.Popen[bytes]] = {}
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.log_dir = DATA_DIR / "logs"
        try:
            self.log_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        except OSError:
            pass

    def start(self) -> None:
        if not self.host or (self._thread and self._thread.is_alive()):
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="ssh-tunnel", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        # Let the loop finish first so it can't start a tunnel we never stop.
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        for proc in self._procs.values():
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
        for path, _, _ in self._forwards.values():
            path.unlink(missing_ok=True)

    def is_up(self, name: str) -> bool:
        proc = self._procs.get(name)
        return proc is not None and proc.poll() is None and self._forwards[name][0].exists()

    def snapshot(self) -> dict[str, object]:
        return {"server": self.is_up("server"), "desktop": self.is_up("desktop"), "error": self.error}

    def _command(self, name: str) -> list[str]:
        path, container, port = self._forwards[name]
        if self.host == LOCAL:
            return [sys.executable, "-m", "bridge.relay", str(path), container, str(port)]
        return [
            "ssh", "-N",
            "-S", "none",  # a shared master would keep the forward alive after we exit
            "-o", "ExitOnForwardFailure=yes",
            "-o", "StreamLocalBindUnlink=yes",
            "-o", "StreamLocalBindMask=0177",
            "-o", "ServerAliveInterval=20",
            "-o", "ServerAliveCountMax=3",
            "-o", "ConnectTimeout=8",
            "-o", "BatchMode=yes",
            "-L", f"{path}:127.0.0.1:{port}",
            "--", self.host,
        ]

    def _open(self, name: str) -> None:
        # Truncate: only the latest attempt matters, and retries run for hours
        # when the machine is off.
        with open(self.log_dir / f"{self.label}-{name}.log", "w", encoding="utf-8") as log:
            self._procs[name] = subprocess.Popen(
                self._command(name),
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=log,
            )

    def _loop(self) -> None:
        while not self._stop.is_set():
            missing = [name for name in self._forwards if not self.is_up(name)]
            if not missing:
                self.error = ""
                self._stop.wait(3)
                continue

            for name in missing:
                proc = self._procs.get(name)
                if proc is None or proc.poll() is not None:
                    try:
                        self._open(name)
                    except OSError as exc:
                        self.error = f"could not connect: {exc}"

            self._stop.wait(3)
            for name in missing:
                proc = self._procs.get(name)
                if proc is None or proc.poll() is None:
                    continue
                try:
                    lines = (self.log_dir / f"{self.label}-{name}.log").read_text(encoding="utf-8").splitlines()
                except OSError:
                    lines = []
                self.error = lines[-1] if lines else f"{name} tunnel exited (code {proc.returncode})"
                self._stop.wait(4)
