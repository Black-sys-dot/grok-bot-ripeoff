"""Tools the bots can call."""

from __future__ import annotations

from typing import Any


def _tool(name: str, description: str, required: list[str], /, **properties: dict[str, Any]) -> dict[str, Any]:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties, "required": required},
        },
    }


_TEXT = {"type": "string"}

SCHEDULE_TOOLS = [
    _tool(
        "schedule_task",
        "Set up a task for yourself to run automatically, even while the user is away. Give either "
        "every_minutes (15 or more) or daily_at. The user has to turn it on in the app first.",
        ["task"],
        task={"type": "string", "description": "Full instructions, as if the user sent them each time."},
        every_minutes={"type": "integer"},
        daily_at={"type": "string", "description": "24-hour time in the user's time zone, like 08:30."},
    ),
    _tool("list_schedules", "List your own scheduled tasks.", []),
    _tool("cancel_schedule", "Delete one of your scheduled tasks.", ["id"], id=_TEXT),
]

# Only for Dr. Egg, the bot that makes other bots.
BOT_TOOLS = [
    _tool("list_bots", "List the other bots and what they do.", []),
    _tool(
        "create_bot",
        "Create a bot, or change the one that already has this name.",
        ["name", "prompt"],
        name=_TEXT,
        prompt={"type": "string", "description": "What the bot does, starting with 'You ...'"},
        look={"type": "integer", "description": "Appearance, 0-5"},
    ),
    _tool("delete_bot", "Delete a bot and its chat. Only when the user asked for that.", ["name"], name=_TEXT),
    _tool("message_bot", "Give another bot a task. It starts after you finish.", ["name", "text"], name=_TEXT, text=_TEXT),
]

CLOUD_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "browser_goto",
            "description": "Open a URL in the cloud browser tab.",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string"},
                    "wait_until": {"type": "string", "enum": ["domcontentloaded", "load", "networkidle"]},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_click",
            "description": "Click an interactive element in the cloud browser by ref (e.g. e3).",
            "parameters": {
                "type": "object",
                "properties": {"ref": {"type": "string"}},
                "required": ["ref"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_type",
            "description": "Type text into a cloud browser input/textarea by ref.",
            "parameters": {
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "text": {"type": "string"},
                    "clear": {"type": "boolean"},
                },
                "required": ["ref", "text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_press",
            "description": "Press a keyboard key in the cloud browser (Enter, Tab, Escape, etc.).",
            "parameters": {
                "type": "object",
                "properties": {"key": {"type": "string"}, "ref": {"type": "string"}},
                "required": ["key"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_scroll",
            "description": "Scroll the cloud browser page up or down.",
            "parameters": {
                "type": "object",
                "properties": {
                    "direction": {"type": "string", "enum": ["up", "down"]},
                    "amount": {"type": "integer"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_wait",
            "description": "Wait for dynamic content to load in the cloud browser.",
            "parameters": {
                "type": "object",
                "properties": {"seconds": {"type": "number"}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_back",
            "description": "Go back one page in the cloud browser.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_select",
            "description": "Choose an option in a cloud browser <select> by ref.",
            "parameters": {
                "type": "object",
                "properties": {"ref": {"type": "string"}, "value": {"type": "string"}},
                "required": ["ref", "value"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "browser_download",
            "description": "Click a cloud browser element by ref that starts a download and save the file to ~/Downloads.",
            "parameters": {
                "type": "object",
                "properties": {"ref": {"type": "string"}},
                "required": ["ref"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "download_file",
            "description": "Download a direct http(s) link to ~/Downloads on the cloud computer.",
            "parameters": {
                "type": "object",
                "properties": {"url": {"type": "string"}, "filename": {"type": "string"}},
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_files",
            "description": "List files in a folder inside the cloud computer's home directory.",
            "parameters": {"type": "object", "properties": {"path": {"type": "string"}}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read a text file inside the cloud computer's home directory.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string"}},
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_command",
            "description": "Run a non-root shell command on the cloud computer inside its home directory "
            "(curl, unzip, python, etc.). 60s timeout. Use run_root for anything needing root.",
            "parameters": {
                "type": "object",
                "properties": {"command": {"type": "string"}, "cwd": {"type": "string"}},
                "required": ["command"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "show_on_screen",
            "description": "Put one window on top of the cloud desktop (e.g. 'browser', 'terminal').",
            "parameters": {
                "type": "object",
                "properties": {"target": {"type": "string"}},
                "required": ["target"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_root",
            "description": "Run a shell command as root on the cloud VPS computer (requires user approval).",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {"type": "string"},
                    "reason": {"type": "string"},
                },
                "required": ["command", "reason"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "handoff_computer",
            "description": "Give the user control of the cloud computer screen when their manual input is needed.",
            "parameters": {
                "type": "object",
                "properties": {"reason": {"type": "string"}},
                "required": ["reason"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "ask_user",
            "description": "Pause and ask the human a clarifying question or request credentials/help.",
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                    "reason": {"type": "string"},
                },
                "required": ["question"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "finish_task",
            "description": "Mark the task as finished and provide a final answer or summary to the user.",
            "parameters": {
                "type": "object",
                "properties": {
                    "success": {"type": "boolean"},
                    "summary": {"type": "string"},
                    "reply": {"type": "string"},
                },
                "required": ["summary", "reply"],
            },
        },
    },
]
