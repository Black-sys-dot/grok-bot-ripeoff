"""The app's local half: shows the UI and connects it to the server that runs the bots."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import subprocess
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncGenerator

import httpx
from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from starlette.staticfiles import StaticFiles

from bridge import computer, laptop, root_gate, settings
from bridge.mcp import REGISTRY as mcp_registry
from bridge.plugins import REGISTRY as plugin_registry
from bridge.security import LocalOnlyMiddleware
from bridge.tunnel import DESKTOP_SOCKET, SERVER, Tunnel

logger = logging.getLogger("grok.bridge")

ROOT = Path(__file__).resolve().parents[1]
APP_DIST = ROOT / "app" / "dist"

_TOKEN = ""
_TOKEN_LOCK = threading.Lock()
_TOKEN_RETRY_AT = 0.0

TUNNEL = Tunnel(settings.computer())


def _load_token() -> str:
    global _TOKEN, _TOKEN_RETRY_AT
    with _TOKEN_LOCK:
        # The UI polls; don't start a new ssh login every time.
        if not _TOKEN and time.monotonic() >= _TOKEN_RETRY_AT and TUNNEL.is_up("server"):
            try:
                _TOKEN = computer.read_token(TUNNEL.host)
            except (OSError, subprocess.SubprocessError) as exc:
                logger.warning("Could not read the server token: %s", exc)
                _TOKEN_RETRY_AT = time.monotonic() + 15
        return _TOKEN


def _forget_token() -> None:
    global _TOKEN, _TOKEN_RETRY_AT
    with _TOKEN_LOCK:
        _TOKEN, _TOKEN_RETRY_AT = "", 0.0


def server(method: str, path: str, **kwargs: Any) -> httpx.Response:
    """Call the server. Raises HTTPException(503) when it can't be reached."""
    token = _load_token()
    if not token:
        raise HTTPException(status_code=503, detail=TUNNEL.error or "Connecting to the server…")
    try:
        r = SERVER.request(method, path, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, **{"timeout": 30, **kwargs})
    except httpx.HTTPError:
        raise HTTPException(status_code=503, detail="The server is unreachable.") from None
    if r.status_code == 401:
        _forget_token()  # it changes when the server is reinstalled
    return r


def _import_old_chats() -> None:
    """Older versions kept the chats on this machine. The server only accepts them while empty."""
    old = settings.DATA_DIR / "bots.json"
    if not old.is_file() or settings.load().get("imported_to") == TUNNEL.host:
        return
    r = server("POST", "/import", json={"bots": json.loads(old.read_text(encoding="utf-8")).get("bots") or []})
    if r.is_success:
        settings.save(imported_to=TUNNEL.host)


def _background(quit_event: threading.Event) -> None:
    while not quit_event.wait(3):
        try:
            _import_old_chats()
            break
        except (HTTPException, ValueError, OSError):
            continue
    laptop.loop(server, quit_event)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    quit_event = threading.Event()
    TUNNEL.start()
    threading.Thread(target=_background, args=(quit_event,), name="laptop-tools", daemon=True).start()
    yield
    quit_event.set()
    TUNNEL.stop()
    mcp_registry.stop_all()


app = FastAPI(title="Grok Ripeoff", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(LocalOnlyMiddleware)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"bridge": "ok"}


# --- Server ---
@app.api_route("/api/server/{path:path}", methods=["GET", "POST", "PUT", "DELETE"])
async def forward(path: str, request: Request) -> Response:
    # Approvals go through /api/root/decide and laptop tools through laptop.py.
    if not re.fullmatch(r"(state|screen|bots|messages|schedules|settings|desktop)(/[A-Za-z0-9_-]+)*", path):
        raise HTTPException(status_code=404)
    body = await request.body()
    r = await asyncio.to_thread(
        server, request.method, f"/{path}", params=dict(request.query_params), content=body
    )
    return Response(r.content, status_code=r.status_code, media_type="application/json")


class RootDecision(BaseModel):
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    command: str = Field(max_length=8000)  # exactly what the user saw on the card
    allow: bool


@app.post("/api/root/decide")
def root_decide(body: RootDecision) -> dict[str, bool]:
    if body.allow:
        try:
            root_gate.check(body.command)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    r = server("POST", f"/approvals/{body.id}/claim", json={"allow": body.allow})
    if not r.is_success:
        raise HTTPException(status_code=r.status_code, detail=r.json().get("detail", "That did not work."))
    if body.allow:
        found = r.json()
        if found["command"] != body.command:
            raise HTTPException(status_code=409, detail="The command changed after it was shown, so nothing ran.")
        ok, output = root_gate.run(TUNNEL.host, body.command)
        server("POST", "/approvals/result", json={"bot_id": found["bot_id"], "ok": ok, "output": output})
    return {"ok": True}


# --- Setup ---
class SettingsUpdate(BaseModel):
    computer: str | None = Field(default=None, max_length=255, pattern=settings.HOST_PATTERN)
    laptop_tools: bool | None = None


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    return {
        "computer": TUNNEL.host,
        "laptop_tools": settings.laptop_tools(),
        "tunnel": TUNNEL.snapshot(),
        "install": computer.INSTALLER.snapshot(),
    }


@app.put("/api/settings")
def put_settings(body: SettingsUpdate) -> dict[str, Any]:
    global TUNNEL
    settings.save(**body.model_dump(exclude_none=True))
    if settings.computer() != TUNNEL.host:
        TUNNEL.stop()
        TUNNEL = Tunnel(settings.computer())
        TUNNEL.start()
        _forget_token()
    return get_settings()


@app.post("/api/computer/install")
def install_computer() -> dict[str, Any]:
    if not TUNNEL.host:
        raise HTTPException(status_code=422, detail="Choose where it should run first.")
    computer.INSTALLER.start(TUNNEL.host)
    _forget_token()
    return computer.INSTALLER.snapshot()


# --- Laptop tools ---
@app.get("/api/plugins")
def list_plugins() -> list[dict[str, Any]]:
    return plugin_registry.get_status()


@app.post("/api/plugins/reload")
def reload_plugins() -> list[dict[str, Any]]:
    plugin_registry.reload()
    return plugin_registry.get_status()


class MCPServerAdd(BaseModel):
    name: str = Field(min_length=1, max_length=50, pattern=r"^[a-zA-Z0-9_-]+$")
    config: dict[str, Any]


@app.get("/api/mcp")
def list_mcp_servers() -> list[dict[str, Any]]:
    return mcp_registry.get_status()


@app.post("/api/mcp/refresh")
def refresh_mcp() -> list[dict[str, Any]]:
    mcp_registry.refresh()
    return mcp_registry.get_status()


@app.post("/api/mcp/server")
def add_mcp_server(body: MCPServerAdd) -> list[dict[str, Any]]:
    try:
        mcp_registry.add_server(body.name, body.config)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return mcp_registry.get_status()


@app.delete("/api/mcp/server/{name}")
def delete_mcp_server(name: str) -> list[dict[str, Any]]:
    try:
        mcp_registry.remove_server(name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return mcp_registry.get_status()


# --- Screen ---
@app.websocket("/api/desktop/ws")
async def desktop_ws(ws: WebSocket) -> None:
    """Carry the VNC screen between the app and the SSH tunnel."""
    await ws.accept(subprotocol="binary" if "binary" in ws.scope.get("subprotocols", []) else None)
    try:
        reader, writer = await asyncio.open_unix_connection(str(DESKTOP_SOCKET))
    except OSError:
        await ws.close(code=1011, reason="desktop tunnel is down")
        return

    async def to_app() -> None:
        while data := await reader.read(65536):
            await ws.send_bytes(data)

    async def to_desktop() -> None:
        while True:
            writer.write(await ws.receive_bytes())
            await writer.drain()

    tasks = [asyncio.create_task(to_app()), asyncio.create_task(to_desktop())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        results = await asyncio.gather(*tasks, return_exceptions=True)
        writer.close()
        if not any(isinstance(r, WebSocketDisconnect) for r in results):
            try:
                await ws.close()
            except RuntimeError:
                pass  # the app closed it first


class _AppFiles(StaticFiles):
    """Serve the UI so a rebuilt app is never shadowed by Electron's HTTP cache.

    index.html must be revalidated every load; hashed assets never change.
    """

    async def get_response(self, path: str, scope):  # type: ignore[override]
        response = await super().get_response(path, scope)
        if path.startswith("assets/"):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
        return response


if APP_DIST.is_dir():
    app.mount("/", _AppFiles(directory=str(APP_DIST), html=True), name="static")
