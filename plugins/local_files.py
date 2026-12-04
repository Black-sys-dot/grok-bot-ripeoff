"""Local Filesystem Plugin for Grok Bot.

Provides safe access to files on the user's laptop.
"""

from __future__ import annotations

import fnmatch
import os
from pathlib import Path
from typing import Any

PLUGIN_META = {
    "id": "local_files",
    "name": "Local Files",
    "description": "Read, list, and search files and directories on your local machine.",
    "version": "1.0.0",
}

MAX_FILE_BYTES = 500_000  # 500 KB limit for reading text files into context

# Where files may be read from. Leaves out /proc, /run and /etc, which hold
# other programs' secrets (/proc/self/environ has this app's API key).
ALLOWED_ROOTS = [Path.home().resolve(), Path("/mnt"), Path("/media"), Path("/run/media")]

BLOCKED_NAMES = ["id_rsa*", "id_ed25519*", "id_ecdsa*", "id_dsa*", "*.pem", "*.key", "*.p12", "*.pfx",
                 "*.kdbx", "*.keystore", "*.token", "credentials*.json", "client_secret*.json",
                 "service-account*.json", "mcp_servers.json"]

SKIP_DIRS = {"node_modules", "__pycache__"}
MAX_SEARCH_DEPTH = 3

BLOCKED = {
    "ok": False,
    "error": "Blocked for security: only regular files in your home folder or external drives can be "
    "opened, not hidden files, hidden folders, or files that hold keys.",
}


def _resolve_path(raw: str) -> Path:
    p = Path(raw).expanduser()
    return (p if p.is_absolute() else Path.home() / p).resolve()


def _is_allowed(target: Path) -> bool:
    """Check a resolved path, so a symlink can't lead somewhere blocked.

    Hidden files are refused as a whole. That is where nearly every program
    keeps its logins (.ssh, .env, .netrc, .config, browser profiles), and a
    list of known names would always miss some.
    """
    for root in ALLOWED_ROOTS:
        if target.is_relative_to(root):
            parts = target.relative_to(root).parts
            return not any(part.startswith(".") for part in parts) and not any(
                fnmatch.fnmatch(part.lower(), pattern) for part in parts for pattern in BLOCKED_NAMES
            )
    return False


def local_list_directory(path: str = "") -> dict[str, Any]:
    """List contents of a directory on your local laptop.

    Args:
        path: Directory path. Defaults to home directory if empty.
    """
    target = _resolve_path(path)
    if not _is_allowed(target):
        return BLOCKED
    if not target.is_dir():
        return {"ok": False, "error": f"Not a directory: {target}"}

    items = []
    try:
        for entry in sorted(target.iterdir()):
            if entry.name.startswith("."):
                continue
            items.append({
                "name": entry.name,
                "is_dir": entry.is_dir(),
                "size_bytes": entry.stat().st_size if entry.is_file() else None,
            })
        return {
            "ok": True,
            "path": str(target),
            "total": len(items),
            "items": items[:100],  # Bound to 100 items
        }
    except PermissionError:
        return {"ok": False, "error": f"Permission denied accessing {target}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def local_read_file(path: str) -> dict[str, Any]:
    """Read contents of a text file from your local laptop.

    Args:
        path: Path to the file.
    """
    target = _resolve_path(path)
    if not _is_allowed(target):
        return BLOCKED
    if not target.is_file():
        return {"ok": False, "error": f"File not found: {target}"}

    try:
        size = target.stat().st_size
        if size > MAX_FILE_BYTES:
            return {
                "ok": False,
                "error": f"File is too large ({size} bytes). Limit is {MAX_FILE_BYTES} bytes.",
            }
        return {
            "ok": True,
            "path": str(target),
            "size": size,
            "content": target.read_text(encoding="utf-8", errors="replace"),
        }
    except PermissionError:
        return {"ok": False, "error": f"Permission denied reading {target}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def local_search_files(folder: str = "", pattern: str = "*") -> dict[str, Any]:
    """Search for files matching a pattern in a local folder (depth 3 max).

    Args:
        folder: Folder to search in. Defaults to home directory.
        pattern: Wildcard search pattern (e.g. '*.py', '*.pdf', 'notes*').
    """
    base = _resolve_path(folder)
    if not _is_allowed(base):
        return BLOCKED
    if not base.is_dir():
        return {"ok": False, "error": f"Folder not found: {base}"}

    matches: list[dict[str, Any]] = []
    for root, dirs, files in os.walk(base):
        here = Path(root)
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS)
        for name in dirs + sorted(files):
            if name.startswith(".") or not fnmatch.fnmatch(name.lower(), pattern.lower()):
                continue
            item = here / name
            matches.append({
                "path": str(item),
                "is_dir": name in dirs,
                "size_bytes": item.stat().st_size if item.is_file() else None,
            })
            if len(matches) >= 50:
                return {"ok": True, "base": str(base), "pattern": pattern, "matches": matches}
        # Stop descending here rather than walking the whole disk and filtering.
        if len(here.relative_to(base).parts) >= MAX_SEARCH_DEPTH - 1:
            dirs.clear()
    return {"ok": True, "base": str(base), "pattern": pattern, "matches": matches}


TOOLS = [
    {
        "name": "local_list_directory",
        "description": "List files and directories in a local folder on your machine.",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Local directory path (defaults to home)."}
            },
        },
        "func": local_list_directory,
    },
    {
        "name": "local_read_file",
        "description": "Read the text contents of a file on your local machine.",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Absolute or home-relative path to the file."}
            },
            "required": ["path"],
        },
        "func": local_read_file,
    },
    {
        "name": "local_search_files",
        "description": "Search for files by wildcard pattern in a local directory.",
        "parameters": {
            "type": "object",
            "properties": {
                "folder": {"type": "string", "description": "Local base directory to search in."},
                "pattern": {"type": "string", "description": "Filename pattern e.g. '*.txt'."},
            },
        },
        "func": local_search_files,
    },
]
