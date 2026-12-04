"""Bots, chats, queued tasks and schedules, in one SQLite file."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

EGG = "dr-egg"
KEEP_MESSAGES = 300

SCHEMA = """
CREATE TABLE IF NOT EXISTS bots (id TEXT PRIMARY KEY, name TEXT, prompt TEXT, look INT, pinned INT, updatedAt INT);
CREATE TABLE IF NOT EXISTS messages (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE, bot_id TEXT, role TEXT,
  text TEXT, at INT, extra TEXT);
CREATE INDEX IF NOT EXISTS by_bot ON messages (bot_id, n);
CREATE TABLE IF NOT EXISTS tasks (n INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT, message_id TEXT, text TEXT,
  schedule_id TEXT, running INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, bot_id TEXT, task TEXT, every_minutes INT, daily_at TEXT,
  enabled INT, next_run INT);
CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, usd REAL, calls INT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
"""


def now_ms() -> int:
    return int(time.time() * 1000)


class Store:
    def __init__(self, path: Path | str) -> None:
        self._db = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        self._lock = threading.RLock()
        self.changed = threading.Condition()
        self.rev = now_ms()
        if not self.rows("SELECT 1 FROM bots"):
            self.save_bot("I make bots from what you want and give them work to do.", "Dr. Egg", 4, EGG, pinned=True)
            self.save_bot("You handle general web tasks: open pages, fill forms, download files, and report back.", "Browser", 0)

    def rows(self, sql: str, *args: Any) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(r) for r in self._db.execute(sql, args)]

    def write(self, sql: str, *args: Any) -> int:
        with self._lock:
            count = self._db.execute(sql, args).rowcount
        self.touch()
        return count

    def touch(self) -> None:
        with self.changed:
            self.rev += 1
            self.changed.notify_all()

    # --- settings and usage ---
    def setting(self, key: str, default: str = "") -> str:
        found = self.rows("SELECT value FROM settings WHERE key=?", key)
        return found[0]["value"] if found else default

    def set_setting(self, key: str, value: str) -> None:
        self.write("INSERT OR REPLACE INTO settings VALUES (?,?)", key, value)

    def zone(self) -> ZoneInfo:
        return ZoneInfo(self.setting("timezone", "UTC"))

    def usage(self) -> dict[str, Any]:
        found = self.rows("SELECT usd, calls FROM usage WHERE day=?", datetime.now(self.zone()).date().isoformat())
        return found[0] if found else {"usd": 0.0, "calls": 0}

    def add_usage(self, usd: float) -> None:
        self.write(
            "INSERT INTO usage VALUES (?,?,1) ON CONFLICT(day) DO UPDATE SET usd=usd+excluded.usd, calls=calls+1",
            datetime.now(self.zone()).date().isoformat(), usd,
        )

    # --- bots ---
    def bot(self, bot_id: str) -> dict[str, Any] | None:
        found = self.rows("SELECT * FROM bots WHERE id=?", bot_id)
        return found[0] if found else None

    def bot_named(self, name: str) -> dict[str, Any] | None:
        found = self.rows("SELECT * FROM bots WHERE lower(trim(name))=lower(trim(?))", name)
        return found[0] if found else None

    def save_bot(self, prompt: str, name: str, look: int, bot_id: str = "", pinned: bool = False) -> str:
        bot_id = bot_id or uuid.uuid4().hex
        self.write(
            "INSERT INTO bots VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, "
            "prompt=excluded.prompt, look=excluded.look, pinned=excluded.pinned",
            bot_id, name, prompt, look % 6, int(pinned), now_ms(),
        )
        return bot_id

    def delete_bot(self, bot_id: str) -> None:
        with self._lock:
            for table in ("messages", "tasks", "schedules"):
                self._db.execute(f"DELETE FROM {table} WHERE bot_id=?", (bot_id,))
            self.write("DELETE FROM bots WHERE id=?", bot_id)

    # --- messages ---
    def add_message(self, bot_id: str, role: str, text: str, at: int = 0, **extra: Any) -> str:
        message_id, at = uuid.uuid4().hex, at or now_ms()
        with self._lock:
            self._db.execute(
                "INSERT INTO messages (id,bot_id,role,text,at,extra) VALUES (?,?,?,?,?,?)",
                (message_id, bot_id, role, text, at, json.dumps({k: v for k, v in extra.items() if v})),
            )
            self._db.execute(
                "DELETE FROM messages WHERE bot_id=? AND n NOT IN "
                "(SELECT n FROM messages WHERE bot_id=? ORDER BY n DESC LIMIT ?)",
                (bot_id, bot_id, KEEP_MESSAGES),
            )
            self.write("UPDATE bots SET updatedAt=? WHERE id=?", at, bot_id)
        return message_id

    def messages(self, bot_id: str) -> list[dict[str, Any]]:
        out = []
        for row in self.rows("SELECT id,role,text,at,extra FROM messages WHERE bot_id=? ORDER BY n", bot_id):
            extra = json.loads(row.pop("extra"))
            out.append({**row, **extra})
        return out

    def patch_message(self, message_id: str, **extra: Any) -> None:
        with self._lock:
            found = self.rows("SELECT extra FROM messages WHERE id=?", message_id)
            if found:
                merged = {**json.loads(found[0]["extra"]), **extra}
                self.write("UPDATE messages SET extra=? WHERE id=?", json.dumps(merged), message_id)

    def claim_approval(self, approval_id: str, allow: bool) -> dict[str, Any] | None:
        """Settle a pending root request. Works once, so a double click can't run it twice."""
        with self._lock:
            for row in self.rows("SELECT id, bot_id, extra FROM messages WHERE extra LIKE ?", f'%"{approval_id}"%'):
                root = json.loads(row["extra"]).get("root") or {}
                if root.get("id") == approval_id and root.get("state") == "pending":
                    root["state"] = "approved" if allow else "denied"
                    self.patch_message(row["id"], root=root)
                    return {"bot_id": row["bot_id"], **root}
        return None

    # --- tasks ---
    def add_task(self, bot_id: str, text: str, message_id: str = "", schedule_id: str = "") -> None:
        self.write(
            "INSERT INTO tasks (bot_id,message_id,text,schedule_id) VALUES (?,?,?,?)", bot_id, message_id, text, schedule_id
        )

    def take_task(self) -> dict[str, Any] | None:
        with self._lock:
            found = self.rows("SELECT * FROM tasks WHERE running=0 ORDER BY n LIMIT 1")
            if found:
                self.write("UPDATE tasks SET running=1 WHERE n=?", found[0]["n"])
            return found[0] if found else None

    def end_task(self, n: int) -> None:
        self.write("DELETE FROM tasks WHERE n=?", n)

    # --- schedules ---
    def next_run(self, every_minutes: int | None, daily_at: str | None) -> int:
        now = datetime.now(timezone.utc)
        if every_minutes:
            return int((now + timedelta(minutes=every_minutes)).timestamp())
        hour, minute = map(int, str(daily_at).split(":"))
        local = now.astimezone(self.zone())
        run = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if run <= local:
            run += timedelta(days=1)
        return int(run.timestamp())

    def add_schedule(self, bot_id: str, task: str, every_minutes: int | None, daily_at: str | None, enabled: bool) -> str:
        if bool(every_minutes) == bool(daily_at):
            raise ValueError("give either every_minutes or daily_at")
        if every_minutes and every_minutes < 15:
            raise ValueError("every_minutes must be 15 or more")
        if len(self.rows("SELECT 1 FROM schedules")) >= 50:
            raise ValueError("there are already 50 scheduled tasks")
        try:
            next_run = self.next_run(every_minutes, daily_at)
        except (ValueError, OverflowError):
            raise ValueError("daily_at must look like 08:30") from None
        schedule_id = uuid.uuid4().hex[:12]
        self.write(
            "INSERT INTO schedules VALUES (?,?,?,?,?,?,?)",
            schedule_id, bot_id, task, every_minutes, daily_at, int(enabled), next_run,
        )
        return schedule_id

    def enable_schedule(self, schedule_id: str, enabled: bool) -> bool:
        found = self.rows("SELECT * FROM schedules WHERE id=?", schedule_id)
        if not found:
            return False
        next_run = self.next_run(found[0]["every_minutes"], found[0]["daily_at"])
        self.write("UPDATE schedules SET enabled=?, next_run=? WHERE id=?", int(enabled), next_run, schedule_id)
        return True

    def queue_due_schedules(self) -> None:
        for s in self.rows("SELECT * FROM schedules WHERE enabled=1 AND next_run<=?", int(time.time())):
            self.write("UPDATE schedules SET next_run=? WHERE id=?", self.next_run(s["every_minutes"], s["daily_at"]), s["id"])
            # Skip this round if the last one hasn't finished, so runs can't pile up.
            if not self.rows("SELECT 1 FROM tasks WHERE schedule_id=?", s["id"]):
                self.add_task(s["bot_id"], s["task"], schedule_id=s["id"])
