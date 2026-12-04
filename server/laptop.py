"""Tools on the user's own machine, usable only while their app is open and allows it.

The app asks for work; the server has no way to connect to the laptop.
"""

from __future__ import annotations

import threading
import time
import uuid
from typing import Any

ATTACHED_FOR = 40.0


class Laptop:
    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._tools: list[dict[str, Any]] = []
        self._seen = 0.0
        self._calls: list[dict[str, Any]] = []
        self._results: dict[str, dict[str, Any]] = {}

    def tools(self) -> list[dict[str, Any]]:
        return self._tools if time.monotonic() - self._seen < ATTACHED_FOR else []

    def poll(self, tools: list[dict[str, Any]], wait: float) -> dict[str, Any] | None:
        with self._cond:
            self._tools, self._seen = tools, time.monotonic()
            self._cond.wait_for(lambda: bool(self._calls), timeout=wait)
            self._seen = time.monotonic()
            return self._calls.pop(0) if self._calls else None

    def finish(self, call_id: str, result: dict[str, Any]) -> None:
        with self._cond:
            self._results[call_id] = result
            self._cond.notify_all()

    def call(self, name: str, arguments: dict[str, Any], timeout: float = 120) -> dict[str, Any]:
        if name not in {t["function"]["name"] for t in self.tools()}:
            return {"ok": False, "error": "The user's laptop is not connected."}
        call = {"id": uuid.uuid4().hex, "name": name, "arguments": arguments}
        with self._cond:
            self._calls.append(call)
            self._cond.notify_all()
            done = self._cond.wait_for(lambda: call["id"] in self._results, timeout=timeout)
            if call in self._calls:
                self._calls.remove(call)
            if not done:
                return {"ok": False, "error": "The user's laptop did not answer."}
            return self._results.pop(call["id"])
