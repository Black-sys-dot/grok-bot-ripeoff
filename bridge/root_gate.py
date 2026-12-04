"""Run a root command on the cloud computer after the user approved it in the app.

It runs over the user's own login, inside the container. The server can only ask:
it has no way to run anything as root itself.
"""

from __future__ import annotations

import shlex
import subprocess
import unicodedata

from bridge import computer
from bridge.sanitize import sanitize_sensitive_data

RUN_TIMEOUT = 180
MAX_OUTPUT = 20_000


def check(command: str) -> None:
    """Refuse what the approval card could show differently from what would run."""
    if not command.strip() or len(command) > 8000:
        raise ValueError("The command is empty or too long to review.")
    if any(unicodedata.category(c) in ("Cc", "Cf") and c not in "\n\t" for c in command):
        raise ValueError("The command contains invisible characters.")


def run(host: str, command: str) -> tuple[bool, str]:
    check(command)
    remote = f"exec docker exec -u root grok-computer timeout {RUN_TIMEOUT} bash -lc {shlex.quote(command)}"
    try:
        proc = computer.run(host, remote, timeout=RUN_TIMEOUT + 15)
    except subprocess.TimeoutExpired:
        return False, "The command timed out."
    output = sanitize_sensitive_data((proc.stdout + proc.stderr).strip())[:MAX_OUTPUT]
    return proc.returncode == 0, output or f"(no output, exit code {proc.returncode})"
