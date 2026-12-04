"""Credential sanitizer.

Scrubs known secret formats from text before it reaches the LLM, the chat UI,
activity logs, or a remote request. It is a safety net, not a guarantee: a
secret with no recognisable shape will pass through.
"""

from __future__ import annotations

import re

_RULES: list[tuple[re.Pattern[str], str]] = [
    # Private key blocks (also when the output was cut off before the END line)
    (
        re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)"),
        "[REDACTED PRIVATE KEY]",
    ),
    # Vendor tokens. The prefix is kept so it stays clear what was removed.
    (re.compile(r"\b(sk-|hf_|ntn_|secret_|xai-|gsk_|npm_|pypi-)[A-Za-z0-9_-]{20,}"), r"\1[REDACTED]"),
    (re.compile(r"\b(gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_-]{20,}"), r"\1[REDACTED]"),
    (re.compile(r"\b(xox[abeprs]-|xapp-)[A-Za-z0-9-]{10,}"), r"\1[REDACTED]"),
    (re.compile(r"\b(AKIA|ASIA)[A-Z0-9]{16}\b"), r"\1[REDACTED]"),
    (re.compile(r"\b(AIza)[A-Za-z0-9_-]{30,}"), r"\1[REDACTED]"),
    # JSON Web Tokens
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+"), "[REDACTED JWT]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9_\-.=+/]{16,}", re.IGNORECASE), r"\1[REDACTED]"),
    # password="...", "api_key": "..."
    (
        re.compile(
            r"((?:api[_-]?key|secret|password|passwd|auth[_-]?token|access[_-]?token)['\"]?\s*[:=]\s*(['\"]))"
            r"[^'\"\s]{8,}(\2)",
            re.IGNORECASE,
        ),
        r"\1[REDACTED]\3",
    ),
    # .env style: SOME_API_KEY=value
    (
        re.compile(r"\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*\s*=\s*)[^\s'\"\[]{8,}"),
        r"\1[REDACTED]",
    ),
]

_SECRET_FLAG = re.compile(r"(key|token|secret|passw)", re.IGNORECASE)
_SECRET_QUERY = re.compile(r"([?&][^=&\s]*(?:key|token|secret|passw)[^=&\s]*=)[^&\s]+", re.IGNORECASE)


_EXACT: set[str] = set()


def register_secret(value: str) -> None:
    """Always remove this exact value, whatever it looks like."""
    if len(value) >= 12:
        _EXACT.add(value)


def sanitize_sensitive_data(val: str) -> str:
    """Scrub known secrets and token patterns from text."""
    if not isinstance(val, str) or not val:
        return val
    for secret in tuple(_EXACT):
        val = val.replace(secret, "[REDACTED]")
    for pattern, replacement in _RULES:
        val = pattern.sub(replacement, val)
    return val


def sanitize_url(url: str | None) -> str | None:
    """Hide secrets passed in a URL's query string."""
    return sanitize_sensitive_data(_SECRET_QUERY.sub(r"\1[REDACTED]", url)) if url else url


def sanitize_args(args: list[object]) -> list[str]:
    """Hide secrets passed as command-line arguments (--api-key X, --token=X)."""
    out: list[str] = []
    hide_next = False
    for arg in map(str, args):
        is_flag = arg.startswith("-")
        if hide_next and not is_flag:
            out.append("[REDACTED]")
            hide_next = False
            continue
        name, eq, _ = arg.partition("=")
        secret = is_flag and bool(_SECRET_FLAG.search(name))
        hide_next = secret and not eq
        out.append(f"{name}=[REDACTED]" if secret and eq else sanitize_url(arg) or arg)
    return out
