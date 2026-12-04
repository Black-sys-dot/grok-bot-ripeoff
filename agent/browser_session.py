from __future__ import annotations

import os
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, TypeVar

from patchright.sync_api import BrowserContext, Page, sync_playwright

from agent.config import BROWSER_ARGS, DISPLAY, DOWNLOADS_DIR, HOME, PROFILE_DIR, SCREENSHOTS_DIR

T = TypeVar("T")


def _xdo(args: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["xdotool", *args],
        env={**os.environ, "DISPLAY": DISPLAY},
        timeout=5,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )


def show_on_screen(what: str) -> dict[str, Any]:
    """Map one window and put it above the others. Take control does not change this."""
    label = (what or "").strip()
    kind = label.lower()
    if kind in {"browser", "chrome", "chromium"}:
        found = _xdo(["search", "--class", "Chromium-browser"])
    elif kind in {"terminal", "xterm", "shell"}:
        found = _xdo(["search", "--class", "XTerm"])
    elif label:
        found = _xdo(["search", "--name", label])
    else:
        return {"ok": False, "detail": "Say browser, terminal, or a window title."}

    best = ""
    best_area = -1
    for wid in found.stdout.split():
        geo = _xdo(["getwindowgeometry", "--shell", wid])
        width = height = 0
        for line in geo.stdout.splitlines():
            if line.startswith("WIDTH="):
                width = int(line.split("=", 1)[1] or 0)
            elif line.startswith("HEIGHT="):
                height = int(line.split("=", 1)[1] or 0)
        if width * height >= best_area:
            best_area = width * height
            best = wid
    if not best:
        return {"ok": False, "detail": f"No window on screen matched {label!r}."}

    _xdo(["windowmap", best])
    _xdo(["windowmove", best, "0", "0"])
    _xdo(["windowsize", best, "1280", "720"])
    _xdo(["windowraise", best])
    _xdo(["windowactivate", best])
    name = _xdo(["getwindowname", best]).stdout.strip()
    return {"ok": True, "detail": name or label}


class BrowserSession:
    """One browser, driven from one thread.

    Playwright's sync API is bound to the thread that started it. FastAPI runs
    sync endpoints on a pool of worker threads, so touching the page from a
    second request used to fail with "Playwright connection closed". Every
    Playwright call is therefore funnelled through a single dedicated thread.
    """

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="browser")
        self._thread_id: int | None = None
        self._playwright = None
        self._context: BrowserContext | None = None
        self._page: Page | None = None
        self._executor.submit(self._mark_thread).result()

    def _mark_thread(self) -> None:
        self._thread_id = threading.get_ident()

    def call(self, fn: Callable[..., T], *args: Any, **kwargs: Any) -> T:
        """Run fn on the browser thread and return its result (re-entrant)."""
        if threading.get_ident() == self._thread_id:
            return fn(*args, **kwargs)
        return self._executor.submit(fn, *args, **kwargs).result()

    def _reset(self) -> None:
        self._page = None
        if self._context:
            try:
                self._context.close()
            except Exception:
                pass
            self._context = None
        if self._playwright:
            try:
                self._playwright.stop()
            except Exception:
                pass
            self._playwright = None

    def _page_alive(self) -> bool:
        if not self._page or not self._context:
            return False
        try:
            if self._page.is_closed():
                return False
            # Cheap round trip: fails fast if the driver or browser has died.
            self._page.evaluate("1")
            return True
        except Exception:
            return False

    def _ensure(self) -> Page:
        if self._page_alive():
            return self._page  # type: ignore[return-value]

        # The page may be gone while the context is still open (tab closed).
        if self._context:
            try:
                live = [p for p in self._context.pages if not p.is_closed()]
                self._page = live[0] if live else self._context.new_page()
                self._page.evaluate("1")
                return self._page
            except Exception:
                pass

        PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
        DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
        self._reset()
        self._playwright = sync_playwright().start()

        try:
            self._context = self._playwright.chromium.launch_persistent_context(
                user_data_dir=str(PROFILE_DIR),
                headless=False,
                accept_downloads=True,
                downloads_path=str(DOWNLOADS_DIR),
                args=BROWSER_ARGS,
                viewport={"width": 1280, "height": 720},
                env={"DISPLAY": DISPLAY, "HOME": str(HOME)},
            )
            if self._context.pages:
                self._page = self._context.pages[0]
            else:
                self._page = self._context.new_page()
        except Exception:
            self._reset()
            raise
        show_on_screen("browser")
        return self._page

    def get_page(self) -> Page:
        """Return the live page. Only use the page on the browser thread."""
        return self.call(self._ensure)

    def with_page(self, fn: Callable[[Page], T]) -> T:
        """Run fn(page) on the browser thread, relaunching once if the browser died."""

        def _go() -> T:
            page = self._ensure()
            try:
                return fn(page)
            except Exception as exc:
                if not is_dead_browser_error(exc) or self._page_alive():
                    raise
                self._reset()
                return fn(self._ensure())

        return self.call(_go)

    def shutdown(self) -> None:
        try:
            self.call(self._reset)
        finally:
            self._executor.shutdown(wait=False)


def is_dead_browser_error(exc: Exception | str) -> bool:
    text = str(exc).lower()
    return any(
        marker in text
        for marker in (
            "connection closed",
            "target page, context or browser has been closed",
            "browser has been closed",
            "target closed",
            "has been closed",
        )
    )


_SESSION = BrowserSession()


def get_session() -> BrowserSession:
    return _SESSION
