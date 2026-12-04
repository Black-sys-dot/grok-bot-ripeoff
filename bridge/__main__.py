"""Start the bridge: python -m bridge [--with-parent]"""

import ctypes
import signal
import sys

import uvicorn

if __name__ == "__main__":
    if "--with-parent" in sys.argv:
        ctypes.CDLL(None).prctl(1, signal.SIGTERM)  # stop when the desktop app dies, even if it crashes
    uvicorn.run("bridge.main:app", host="127.0.0.1", port=8787, log_level="warning")
