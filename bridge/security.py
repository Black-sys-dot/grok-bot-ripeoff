"""Keep web pages away from the local bridge.

The bridge can start processes, read files and run approved root commands. It
listens on 127.0.0.1, but any website open in the user's browser can also send
requests there. CORS does not stop that: it hides responses, not side effects,
and it does not cover WebSockets or DNS rebinding.
"""

from __future__ import annotations

from urllib.parse import urlsplit

from starlette.types import ASGIApp, Receive, Scope, Send

LOCAL_HOSTS = {"127.0.0.1", "localhost"}
# The Vite dev server proxies /api from its own origin.
DEV_ORIGINS = {"http://127.0.0.1:5173", "http://localhost:5173"}
SAFE_METHODS = {"GET", "HEAD"}

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com data:; "
        "img-src 'self' data: blob:; connect-src 'self'; "
        "object-src 'none'; base-uri 'none'; form-action 'self'; "
        # Stops a website from framing the app and tricking a click on Approve.
        "frame-ancestors 'none'"
    ),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


def is_allowed(scope: Scope) -> bool:
    headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
    host = headers.get("host", "")
    try:
        if urlsplit(f"//{host}").hostname not in LOCAL_HOSTS:
            return False  # DNS rebinding: a foreign name that resolves to 127.0.0.1
    except ValueError:
        return False

    origin = headers.get("origin")
    if origin is not None:
        return origin == f"http://{host}" or origin in DEV_ORIGINS
    if scope["type"] == "websocket":
        return False  # browsers always send Origin here
    # No Origin: a plain GET, or a non-browser client such as curl.
    return scope["method"] in SAFE_METHODS or headers.get("sec-fetch-site", "none") in {"none", "same-origin"}


class LocalOnlyMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        if not is_allowed(scope):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
                return
            await send({
                "type": "http.response.start",
                "status": 403,
                "headers": [(b"content-type", b"application/json")],
            })
            await send({"type": "http.response.body", "body": b'{"detail":"Request blocked: not from this app."}'})
            return

        async def send_with_headers(message):  # type: ignore[no-untyped-def]
            if message["type"] == "http.response.start":
                message["headers"] = [
                    *message.get("headers", []),
                    *((k.lower().encode(), v.encode()) for k, v in SECURITY_HEADERS.items()),
                ]
            await send(message)

        await self.app(scope, receive, send_with_headers if scope["type"] == "http" else send)
