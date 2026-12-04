from __future__ import annotations

import hmac
import json
from contextlib import asynccontextmanager
from typing import Any, AsyncGenerator

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from agent.browser_session import get_session, is_dead_browser_error, show_on_screen
from agent.config import HOST, PORT, TOKEN


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    yield
    get_session().shutdown()


app = FastAPI(title="Grok Agent Browser Worker", version="0.2.0", lifespan=lifespan)


def verify_token(authorization: str | None = Header(default=None)) -> None:
    if not TOKEN:
        raise HTTPException(
            status_code=500,
            detail="Authentication token is misconfigured on the agent server.",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="missing bearer token")
    provided = authorization.removeprefix("Bearer ").strip()
    if not hmac.compare_digest(provided.encode("utf-8"), TOKEN.encode("utf-8")):
        raise HTTPException(status_code=401, detail="invalid token")


@app.get("/health")
def health(_: None = Depends(verify_token)) -> dict[str, str]:
    return {"status": "ok"}


class ToolExecutionRequest(BaseModel):
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


@app.post("/agent/tool")
def agent_tool(body: ToolExecutionRequest, _: None = Depends(verify_token)) -> dict[str, Any]:
    session = get_session()
    name = body.name
    args = body.arguments

    if name == "show_on_screen":
        return show_on_screen(str(args.get("target", "")))

    from agent.computer import COMPUTER_TOOL_NAMES, execute_computer_tool
    if name in COMPUTER_TOOL_NAMES:
        return execute_computer_tool(name, args)

    from agent.browser_tools import execute_browser_tool
    from agent.page_observe import observe_page
    from agent.config import SCREENSHOTS_DIR

    def _on_page(page: Any) -> dict[str, Any]:
        result = execute_browser_tool(page, name, args)
        if not result.get("ok") and is_dead_browser_error(str(result.get("detail", ""))):
            # Surface as an exception so with_page relaunches the browser once.
            raise RuntimeError(result["detail"])
        if result.get("ok"):
            try:
                obs = observe_page(page, SCREENSHOTS_DIR)
                result["observation"] = "Current browser state:\n" + json.dumps(
                    {
                        "url": obs.get("url"),
                        "title": obs.get("title"),
                        "elements": [
                            {k: v for k, v in el.items() if v not in ("", None)}
                            for el in obs.get("elements", [])
                        ],
                        "page_text_excerpt": obs.get("page_text_excerpt", ""),
                    },
                    separators=(",", ":"),
                )
                result["url"] = page.url
                result["screenshot_base64"] = obs.get("screenshot_base64")
            except Exception:
                pass
        return result

    try:
        return session.with_page(_on_page)
    except Exception as exc:
        return {"ok": False, "detail": f"browser unavailable: {exc}"}


@app.post("/agent/desktop/show")
def desktop_show(_: None = Depends(verify_token)) -> dict[str, Any]:
    try:
        return session_show_browser()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def session_show_browser() -> dict[str, Any]:
    """Bring the browser to the front for Take control, starting it if needed."""
    result = show_on_screen("browser")
    if result.get("ok"):
        return result
    get_session().get_page()  # launches the browser and raises it
    return show_on_screen("browser")


def main() -> None:
    import uvicorn

    uvicorn.run("agent.server:app", host=HOST, port=PORT, log_level="info")


if __name__ == "__main__":
    main()
