"""Stand-in for `ssh -L` when the cloud computer is a container on this machine.

Connects a private socket file to a port inside the container. Publishing the
port instead would let every website open in the user's browser reach it.
"""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import sys


def main(path: str, container: str, port: str) -> None:
    state = subprocess.run(
        ["docker", "inspect", "-f", "{{.State.Running}}", container], capture_output=True, text=True
    )
    if state.stdout.strip() != "true":
        sys.exit("The server is not running. Install it from Settings.")

    signal.signal(signal.SIGCHLD, signal.SIG_IGN)  # no zombies
    if os.path.exists(path):
        os.unlink(path)
    os.umask(0o177)
    server = socket.socket(socket.AF_UNIX)
    server.bind(path)
    server.listen(16)
    while True:
        conn, _ = server.accept()
        subprocess.Popen(
            ["docker", "exec", "-i", container, "socat", "-", f"TCP:127.0.0.1:{port}"],
            stdin=conn, stdout=conn, stderr=subprocess.DEVNULL,
        )
        conn.close()


if __name__ == "__main__":
    main(*sys.argv[1:])
