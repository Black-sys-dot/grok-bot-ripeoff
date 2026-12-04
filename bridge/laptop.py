"""Let the bots use this machine's plugins and MCP servers while the app is open.

Off unless the user turns it on. The server never connects here: this asks it for
work, runs only tools that are in the local list, and redacts what it sends back.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any, Callable

import httpx

from bridge import settings
from bridge.mcp import REGISTRY as mcp_registry
from bridge.plugins import REGISTRY as plugin_registry
from bridge.sanitize import sanitize_sensitive_data

logger = logging.getLogger("grok.laptop")


def _run(name: str, arguments: dict[str, Any], allowed: set[str]) -> dict[str, Any]:
    if name not in allowed:
        return {"ok": False, "error": "That tool is not available."}
    registry = mcp_registry if name.startswith("mcp__") else plugin_registry
    result = registry.call_tool(name, arguments)
    ok = result.get("ok", True) is not False
    body = result.get("content") or result.get("error") or {k: v for k, v in result.items() if k != "ok"}
    text = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False, default=str)
    return {"ok": ok, "result" if ok else "error": sanitize_sensitive_data(text)[:60_000]}


def loop(request: Callable[..., httpx.Response], quit_event: threading.Event) -> None:
    while not quit_event.is_set():
        if not settings.laptop_tools():
            quit_event.wait(3)
            continue
        try:
            tools = plugin_registry.get_definitions() + mcp_registry.get_definitions()
            r = request("POST", "/laptop/poll", json={"tools": tools}, timeout=40)
            call = r.json().get("call") if r.is_success else None
            if not r.is_success:
                quit_event.wait(5)
            # Checked again: the user may have switched it off while this was waiting.
            if call and settings.laptop_tools():
                result = _run(call["name"], call["arguments"], {t["function"]["name"] for t in tools})
                request("POST", "/laptop/result", json={"id": call["id"], "result": result}, timeout=30)
        except Exception as exc:
            logger.info("laptop tools: %s", sanitize_sensitive_data(str(exc)))
            quit_event.wait(5)
