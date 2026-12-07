"""The always-on backend. The desktop app is only a window onto this."""

from __future__ import annotations

import hmac
import os
from contextlib import asynccontextmanager
from typing import Any, AsyncGenerator
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from bridge.sanitize import sanitize_sensitive_data as clean
from server import config
from server.runner import DEFAULT_DAILY_USD, Busy, Gone, Runner
from server.store import EGG, Store

os.umask(0o077)
TOKEN = config.secret("server-token")
STORE = Store(config.DATA / "grok.db")
RUNNER = Runner(STORE, config.secret("agent-token"))


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    config.api_key()  # registers it for redaction before anything runs
    RUNNER.start()
    yield
    RUNNER.shutdown()


def check_token(authorization: str = Header(default="")) -> None:
    if not hmac.compare_digest(authorization.encode(), f"Bearer {TOKEN}".encode()):
        raise HTTPException(status_code=401, detail="invalid token")


app = FastAPI(lifespan=lifespan, dependencies=[Depends(check_token)], docs_url=None, redoc_url=None, openapi_url=None)


def _bot(bot_id: str) -> dict[str, Any]:
    bot = STORE.bot(bot_id)
    if not bot:
        raise HTTPException(status_code=404, detail="That bot no longer exists.")
    return bot


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def _for_app(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The app fetches this after every step, so keep it small: step details only for recent replies."""
    recent = messages[-100:]
    for old in recent[:-10]:
        old.pop("activity", None)
    return recent


@app.get("/state")
def state(rev: int = 0) -> dict[str, Any]:
    current = STORE.rev
    if rev == current:
        return {"rev": current}
    return {
        "rev": current,
        "bots": [{**b, "pinned": bool(b["pinned"]), "messages": _for_app(STORE.messages(b["id"]))} for b in STORE.rows("SELECT * FROM bots")],
        "running": RUNNER.current,
        "queued": [t["bot_id"] for t in STORE.rows("SELECT bot_id FROM tasks WHERE running=0")],
        "schedules": STORE.rows("SELECT * FROM schedules ORDER BY next_run"),
        "screen": {"rev": RUNNER.screen["rev"], "url": RUNNER.screen["url"]},
        "laptop_tools": len(RUNNER.laptop.tools()),
    }


@app.get("/screen")
def screen() -> dict[str, Any]:
    return RUNNER.screen


# --- bots and chat ---
class Bot(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    prompt: str = Field(min_length=1, max_length=4000)
    look: int = Field(default=0, ge=0, le=5)
    pinned: bool = False


class Text(BaseModel):
    text: str = Field(min_length=1, max_length=10000)


@app.post("/bots")
def create_bot(body: Bot) -> dict[str, str]:
    return {"id": STORE.save_bot(body.prompt, body.name, body.look, pinned=body.pinned)}


@app.put("/bots/{bot_id}")
def update_bot(bot_id: str, body: Bot) -> dict[str, str]:
    _bot(bot_id)
    return {"id": STORE.save_bot(body.prompt, body.name, body.look, bot_id, body.pinned or bot_id == EGG)}


@app.delete("/bots/{bot_id}")
def delete_bot(bot_id: str) -> dict[str, bool]:
    if bot_id == EGG:
        raise HTTPException(status_code=422, detail="Dr. Egg can't be deleted.")
    RUNNER.stop(bot_id)
    STORE.delete_bot(bot_id)
    return {"ok": True}


@app.delete("/bots/{bot_id}/messages")
def clear_chat(bot_id: str) -> dict[str, bool]:
    RUNNER.stop(bot_id)
    STORE.write("DELETE FROM messages WHERE bot_id=?", bot_id)
    return {"ok": True}


@app.post("/bots/{bot_id}/messages")
def send(bot_id: str, body: Text) -> dict[str, bool]:
    _bot(bot_id)
    text = clean(body.text)
    STORE.add_task(bot_id, text, STORE.add_message(bot_id, "user", text))
    return {"ok": True}


@app.post("/bots/{bot_id}/stop")
def stop(bot_id: str) -> dict[str, bool]:
    RUNNER.stop(bot_id)
    return {"ok": True}


@app.post("/messages/{message_id}/settle")
def settle_handoff(message_id: str) -> dict[str, bool]:
    STORE.patch_message(message_id, handoff=False)
    return {"ok": True}


# --- schedules ---
class Schedule(BaseModel):
    bot_id: str
    task: str = Field(min_length=1, max_length=4000)
    every_minutes: int | None = None
    daily_at: str | None = None


class Enabled(BaseModel):
    enabled: bool


@app.post("/schedules")
def add_schedule(body: Schedule) -> dict[str, str]:
    _bot(body.bot_id)
    try:
        return {"id": STORE.add_schedule(body.bot_id, clean(body.task), body.every_minutes, body.daily_at, enabled=True)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.put("/schedules/{schedule_id}")
def enable_schedule(schedule_id: str, body: Enabled) -> dict[str, bool]:
    return {"ok": STORE.enable_schedule(schedule_id, body.enabled)}


@app.delete("/schedules/{schedule_id}")
def delete_schedule(schedule_id: str) -> dict[str, bool]:
    return {"ok": STORE.write("DELETE FROM schedules WHERE id=?", schedule_id) > 0}


# --- root approvals: decided in the app, run by the app over its own login ---
class Claim(BaseModel):
    allow: bool


class Output(BaseModel):
    bot_id: str
    ok: bool
    output: str = Field(max_length=40000)


@app.post("/approvals/{approval_id}/claim")
def claim(approval_id: str, body: Claim) -> dict[str, Any]:
    found = STORE.claim_approval(approval_id, body.allow) if approval_id.isalnum() else None
    if not found:
        raise HTTPException(status_code=409, detail="That request was already answered.")
    if not body.allow:
        STORE.add_message(found["bot_id"], "assistant", "Denied. That root command did not run.")
    return found


@app.post("/approvals/result")
def approval_result(body: Output) -> dict[str, bool]:
    _bot(body.bot_id)
    text = f"The approved root command {'finished' if body.ok else 'failed'}. Output:\n{clean(body.output) or '(none)'}\n\nContinue."
    STORE.add_task(body.bot_id, text, STORE.add_message(body.bot_id, "user", text))
    return {"ok": True}


# --- settings: the key goes in and never comes out ---
class Settings(BaseModel):
    openrouter_api_key: str | None = Field(default=None, max_length=500)
    model: str | None = Field(default=None, max_length=200)
    daily_usd: float | None = Field(default=None, ge=0, le=1000)
    timezone: str | None = Field(default=None, max_length=64)


@app.get("/settings")
def get_settings() -> dict[str, Any]:
    return {
        "has_key": bool(config.api_key()),
        "model": STORE.setting("model"),
        "default_model": config.DEFAULT_MODEL,
        "daily_usd": float(STORE.setting("daily_usd", DEFAULT_DAILY_USD)),
        "today": STORE.usage(),
    }


@app.put("/settings")
def put_settings(body: Settings) -> dict[str, Any]:
    if body.timezone:
        try:
            ZoneInfo(body.timezone)
        except (ValueError, OSError, KeyError):
            raise HTTPException(status_code=422, detail="Unknown time zone.") from None
    if body.openrouter_api_key and body.openrouter_api_key.strip():
        config.save_api_key(body.openrouter_api_key.strip())
    for name in ("model", "daily_usd", "timezone"):
        value = getattr(body, name)
        if value is not None:
            STORE.set_setting(name, str(value).strip())
    return get_settings()


# --- computer, laptop tools, import ---
@app.post("/desktop/show")
def desktop_show() -> dict[str, Any]:
    return RUNNER.computer.post("/agent/desktop/show").json()


class Poll(BaseModel):
    tools: list[dict[str, Any]] = Field(max_length=200)


class CallResult(BaseModel):
    id: str
    result: dict[str, Any]


@app.post("/laptop/poll")
def laptop_poll(body: Poll) -> dict[str, Any]:
    return {"call": RUNNER.laptop.poll(body.tools, wait=20)}


@app.post("/laptop/result")
def laptop_result(body: CallResult) -> dict[str, bool]:
    RUNNER.laptop.finish(body.id, body.result)
    return {"ok": True}


# --- the user's own AI agent, through the MCP server on their machine ---
# The agent and its model run there; this server only works the computer for it.
class AgentStart(BaseModel):
    bot: str = Field(min_length=1, max_length=60)
    task: str = Field(min_length=1, max_length=10000)
    wait: float = Field(default=30, ge=0, le=120)


class AgentCall(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    arguments: dict[str, Any] = Field(default_factory=dict)


class AgentNote(BaseModel):
    ok: bool
    title: str = Field(min_length=1, max_length=100)
    detail: str = Field(max_length=40000)


class AgentFinish(BaseModel):
    reply: str = Field(min_length=1, max_length=20000)
    failed: bool = False
    handoff: bool = False


def _named(name: str) -> dict[str, Any]:
    bot = STORE.bot_named(name)
    if not bot:
        raise HTTPException(status_code=404, detail=f"There is no bot named {name!r}. list_bots shows them.")
    return bot


def _tool_names(bot_id: str) -> list[str]:
    return [t["function"]["name"] for t in RUNNER.agent_tools(bot_id)]


@app.get("/agent/bots")
def agent_bots() -> dict[str, Any]:
    working = (RUNNER.current or {}).get("bot_id")
    return {
        "busy": RUNNER.busy_text(),
        "bots": [
            {
                "name": b["name"],
                "job": clean(b["prompt"])[:300],
                "working_now": b["id"] == working,
                "schedules": len(STORE.rows("SELECT 1 FROM schedules WHERE bot_id=?", b["id"])),
            }
            for b in STORE.rows("SELECT * FROM bots ORDER BY pinned DESC, updatedAt DESC")
        ],
    }


@app.get("/agent/bots/{name}")
def agent_bot(name: str) -> dict[str, Any]:
    bot = _named(name)
    return {
        "name": bot["name"],
        "job": clean(bot["prompt"]),
        "recent_chat": [
            {"role": m["role"], "text": clean(m["text"])[:2000], "at": m["at"]} for m in STORE.messages(bot["id"])[-12:]
        ],
        "schedules": STORE.rows(
            "SELECT id, task, every_minutes, daily_at, enabled FROM schedules WHERE bot_id=?", bot["id"]
        ),
        "tools": _tool_names(bot["id"]),
    }


@app.post("/agent/sessions")
def agent_start(body: AgentStart) -> dict[str, Any]:
    bot = _named(body.bot)
    try:
        session = RUNNER.begin_session(bot["id"], body.task, body.wait)
    except Busy as exc:
        raise HTTPException(status_code=409, detail=f"{exc} Try again in a minute.") from None
    except Gone as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from None
    return {"session": session["id"], "bot": bot["name"], "job": clean(bot["prompt"]), "tools": _tool_names(bot["id"])}


@app.post("/agent/sessions/{session_id}/call")
def agent_call(session_id: str, body: AgentCall) -> dict[str, Any]:
    try:
        result = RUNNER.session_call(session_id, body.name, body.arguments)
    except Gone as exc:
        raise HTTPException(status_code=410, detail=str(exc)) from None
    return {"result": result, "screen": RUNNER.screen["rev"]}


@app.post("/agent/sessions/{session_id}/note")
def agent_note(session_id: str, body: AgentNote) -> dict[str, bool]:
    try:
        RUNNER.session_note(session_id, body.ok, body.title, body.detail)
    except Gone as exc:
        raise HTTPException(status_code=410, detail=str(exc)) from None
    return {"ok": True}


@app.post("/agent/sessions/{session_id}/finish")
def agent_finish(session_id: str, body: AgentFinish) -> dict[str, bool]:
    try:
        RUNNER.end_session(session_id, body.reply, body.failed, body.handoff)
    except Gone as exc:
        raise HTTPException(status_code=410, detail=str(exc)) from None
    return {"ok": True}


class Import(BaseModel):
    bots: list[dict[str, Any]] = Field(max_length=200)


@app.post("/import")
def import_bots(body: Import) -> dict[str, int]:
    """Bring over chats from versions that kept them on the laptop. Only into an empty server."""
    if STORE.rows("SELECT 1 FROM messages LIMIT 1"):
        return {"imported": 0}
    for old in body.bots:
        name, prompt = str(old.get("name", ""))[:60], str(old.get("prompt", ""))[:4000]
        if not name or not prompt:
            continue
        known = STORE.bot_named(name)
        bot_id = known["id"] if known else STORE.save_bot(clean(prompt), name, int(old.get("look") or 0), pinned=bool(old.get("pinned")))
        for m in list(old.get("messages") or [])[-100:]:
            if m.get("role") in ("user", "assistant") and m.get("text"):
                STORE.add_message(bot_id, m["role"], clean(str(m["text"]))[:20000], at=int(m.get("at") or 0))
    return {"imported": len(body.bots)}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8770, log_level="warning")
