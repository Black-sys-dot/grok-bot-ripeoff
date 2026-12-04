"""Run with: bridge/.venv/bin/python -m unittest discover tests"""

import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_TMP = tempfile.TemporaryDirectory()
os.environ["GROK_USER_DATA"] = _TMP.name
(Path(_TMP.name) / "mcp_servers.json").write_text('{"mcpServers": {}}')

import httpx  # noqa: E402

from bridge import mcp, root_gate  # noqa: E402
from bridge.sanitize import sanitize_args, sanitize_sensitive_data, sanitize_url  # noqa: E402
from bridge.security import is_allowed  # noqa: E402
from plugins import local_files  # noqa: E402


def scope(kind="http", method="POST", **headers):
    return {
        "type": kind,
        "method": method,
        "headers": [(k.replace("_", "-").encode(), v.encode()) for k, v in headers.items()],
    }


class RequestGuard(unittest.TestCase):
    def test_app_is_allowed(self):
        me = {"host": "127.0.0.1:8787", "origin": "http://127.0.0.1:8787"}
        self.assertTrue(is_allowed(scope(**me)))
        self.assertTrue(is_allowed(scope("websocket", **me)))
        self.assertTrue(is_allowed(scope(host="127.0.0.1:8787", origin="http://localhost:5173")))
        self.assertTrue(is_allowed(scope(method="GET", host="localhost:8787")))

    def test_websites_are_blocked(self):
        for origin in ("https://evil.example", "null", "http://localhost:3000"):
            self.assertFalse(is_allowed(scope(host="127.0.0.1:8787", origin=origin)))
            self.assertFalse(is_allowed(scope("websocket", host="127.0.0.1:8787", origin=origin)))
        # DNS rebinding: origin and host match, but the name is not local
        self.assertFalse(is_allowed(scope(host="evil.example:8787", origin="http://evil.example:8787")))
        self.assertFalse(is_allowed(scope("websocket", host="127.0.0.1:8787")))
        self.assertFalse(is_allowed(scope(method="GET")))


class Sanitizer(unittest.TestCase):
    def test_secrets_are_removed(self):
        body = "a1B2c3D4e5" * 4
        for secret in (
            f"sk-or-v1-{body}", f"hf_{body}", f"ntn_{body}", f"ghp_{body}", f"github_pat_{body}",
            f"Bearer {body}", f'"api_key": "{body}"', f"MY_TOKEN={body}",
            f"-----BEGIN OPENSSH PRIVATE KEY-----\n{body}\n-----END OPENSSH PRIVATE KEY-----",
        ):
            self.assertNotIn(body, sanitize_sensitive_data(f"x {secret} y"), secret[:12])

    def test_normal_text_is_untouched(self):
        for text in ("Password: required for login", "task-management for teams", '[{"op":"create","name":"A"}]'):
            self.assertEqual(sanitize_sensitive_data(text), text)

    def test_server_config(self):
        self.assertEqual(sanitize_args(["-y", "--api-key", "abc", "--token=abc", "x"]),
                         ["-y", "--api-key", "[REDACTED]", "--token=[REDACTED]", "x"])
        self.assertEqual(sanitize_url("https://a.b/mcp?api_key=abc&x=1"), "https://a.b/mcp?api_key=[REDACTED]&x=1")


class LocalFiles(unittest.TestCase):
    def test_access(self):
        with tempfile.TemporaryDirectory() as raw:
            home = Path(raw).resolve()
            (home / "docs").mkdir()
            (home / "docs" / "a.txt").write_text("hello")
            (home / ".env").write_text("KEY=1")
            (home / "id_rsa").write_text("k")
            (home / "link.txt").symlink_to(home / ".env")
            with mock.patch.object(local_files, "ALLOWED_ROOTS", [home]):
                self.assertEqual(local_files.local_read_file(str(home / "docs/a.txt"))["content"], "hello")
                for bad in (home / ".env", home / "id_rsa", home / "link.txt", "/proc/self/environ", "/etc/passwd"):
                    self.assertFalse(local_files.local_read_file(str(bad))["ok"], bad)
                found = local_files.local_search_files(str(home), "*.txt")["matches"]
                self.assertIn(str(home / "docs/a.txt"), [m["path"] for m in found])


class RootGate(unittest.TestCase):
    def test_runs_the_exact_command_inside_the_container(self):
        done = subprocess.CompletedProcess([], 0, "ok", "")
        with mock.patch.object(root_gate.computer.subprocess, "run", return_value=done) as run:
            self.assertEqual(root_gate.run("host", "echo 'a b'; id"), (True, "ok"))
        command = run.call_args.args[0][-1]
        self.assertTrue(command.startswith("exec docker exec -u root grok-computer "))
        self.assertIn("""'echo '"'"'a b'"'"'; id'""", command)

    def test_hidden_characters_are_refused(self):
        for command in ("", "ls \u202e fr", "ls\r rm"):
            with self.assertRaises(ValueError):
                root_gate.run("host", command)


class Mcp(unittest.TestCase):
    def test_event_stream_reply(self):
        reply = {"jsonrpc": "2.0", "id": 7, "result": {"tools": []}}
        text = 'data: {"method":"notifications/x"}\n\nevent: message\ndata: ' + json.dumps(reply) + "\n\n"
        r = httpx.Response(200, headers={"content-type": "text/event-stream"}, text=text)
        self.assertEqual(mcp._parse_response(r, 7), reply)

    def test_broken_config_is_kept(self):
        bad = Path(_TMP.name) / "broken.json"
        bad.write_text("{oops")
        with mock.patch.object(mcp, "get_mcp_config_path", return_value=bad):
            with self.assertRaises(ValueError):
                mcp.load_mcp_config()
        self.assertEqual(bad.read_text(), "{oops")

    def test_stdio_server_with_noisy_stderr_and_own_requests(self):
        server = Path(_TMP.name) / "server.py"
        server.write_text(
            "import sys, json\n"
            "for line in sys.stdin:\n"
            "    m = json.loads(line)\n"
            "    if 'method' not in m or 'id' not in m: continue\n"
            "    sys.stderr.write('x' * 200000)\n"
            "    print(json.dumps({'jsonrpc': '2.0', 'id': m['id'], 'method': 'ping'}), flush=True)\n"
            "    res = {'tools': [{'name': 'a.b'}]} if m['method'] == 'tools/list' else {'content': [{'type': 'text', 'text': 'hi'}]}\n"
            "    print(json.dumps({'jsonrpc': '2.0', 'id': m['id'], 'result': res}), flush=True)\n"
        )
        registry = mcp.MCPRegistry()
        registry.add_server("my__srv", {"command": sys.executable, "args": [str(server)]})
        self.addCleanup(registry.stop_all)
        name = registry.get_definitions()[0]["function"]["name"]
        self.assertRegex(name, r"^[a-zA-Z0-9_-]{1,64}$")
        self.assertEqual(registry.call_tool(name, {})["content"], "hi")


class CloudCommands(unittest.TestCase):
    """The agent package needs the VPS environment, so it runs in a child process."""

    def run_agent(self, code):
        env = {**os.environ, "HOME": _TMP.name, "GROK_AGENT_TOKEN": "topsecret"}
        return subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, text=True, capture_output=True, timeout=30)

    def test_background_program_does_not_block(self):
        start = time.monotonic()
        out = self.run_agent("from agent.computer import run_command as r; print(r('sleep 20 & echo hi'))")
        self.assertIn("hi", out.stdout, out.stderr)
        self.assertLess(time.monotonic() - start, 10)

    def test_command_cannot_read_the_token(self):
        out = self.run_agent(
            "from agent.config import TOKEN as t; from agent.computer import run_command as r\n"
            "assert t == 'topsecret'\n"
            "print(r('env; cat /proc/$PPID/environ'))"
        )
        self.assertIn("Permission denied", out.stdout, out.stderr)
        self.assertNotIn("topsecret", out.stdout)


if __name__ == "__main__":
    unittest.main()
