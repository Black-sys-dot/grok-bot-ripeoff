"""The always-on server, with a scripted stand-in for the AI model."""

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
_TMP = tempfile.TemporaryDirectory()
os.environ["GROK_SERVER_DATA"] = os.environ["GROK_SERVER_SECRETS"] = _TMP.name
SERVER_TOKEN, AGENT_TOKEN, KEY = "s" * 40, "a" * 40, "sk-or-v1-" + "k" * 40
(Path(_TMP.name) / "server-token").write_text(SERVER_TOKEN)
(Path(_TMP.name) / "agent-token").write_text(AGENT_TOKEN)

from fastapi.testclient import TestClient  # noqa: E402

from server import main, runner  # noqa: E402

AUTH = {"Authorization": f"Bearer {SERVER_TOKEN}"}


class FakeModel:
    """Answers with the next scripted tool calls, and keeps everything it was sent."""

    def __init__(self, *steps, cost=0.01):
        self.steps, self.cost, self.sent = list(steps), cost, []
        self.chat = NS(completions=NS(create=self.create))

    def create(self, **kwargs):
        self.sent.append(json.dumps([kwargs["messages"], kwargs["tools"]]))
        step = self.steps.pop(0) if self.steps else "Done."
        calls = None
        if not isinstance(step, str):
            calls = [NS(id=str(i), function=NS(name=n, arguments=json.dumps(a))) for i, (n, a) in enumerate(step)]
        message = NS(content=step if isinstance(step, str) else None, tool_calls=calls)
        return NS(choices=[NS(message=message)], usage=NS(cost=self.cost))


CLIENT = TestClient(main.app, headers=AUTH)


def setUpModule():
    # One server for every test, as in real life: starting it twice would start two workers.
    CLIENT.__enter__()
    unittest.addModuleCleanup(CLIENT.__exit__, None, None, None)
    CLIENT.put("/settings", json={"openrouter_api_key": KEY, "timezone": "Asia/Kolkata"})


class Base(unittest.TestCase):
    client = CLIENT

    def state(self):
        return self.client.get("/state").json()

    def bot(self, name):
        return next(b for b in self.state()["bots"] if b["name"] == name)

    def run_task(self, bot_id, text, model):
        with mock.patch.object(runner, "OpenAI", return_value=model):
            self.client.post(f"/bots/{bot_id}/messages", json={"text": text})
            self.wait()
        return next(b for b in self.state()["bots"] if b["id"] == bot_id)["messages"][-1]

    def wait(self):
        time.sleep(0.2)
        for _ in range(100):
            if not main.STORE.rows("SELECT 1 FROM tasks"):
                return
            time.sleep(0.1)
        self.fail("task did not finish")


class Server(Base):
    def test_every_route_needs_the_token(self):
        for route in main.app.routes:
            for method in route.methods - {"HEAD", "OPTIONS"}:
                path = route.path.replace("{", "").replace("}", "")
                for headers in ({"Authorization": ""}, {"Authorization": f"Bearer {AGENT_TOKEN}"}):
                    self.assertEqual(self.client.request(method, path, headers=headers).status_code, 401, path)

    def test_key_never_comes_back_out(self):
        bad = FakeModel([("finish_task", {"reply": f"the key is {KEY} and {AGENT_TOKEN}"})])
        self.run_task("dr-egg", f"my key is {KEY}", bad)
        sent = "".join(bad.sent)
        for path in ("/state", "/settings", "/screen"):
            sent += self.client.get(path).text
        for secret in (KEY, AGENT_TOKEN, SERVER_TOKEN):
            self.assertNotIn(secret, sent)
        self.assertNotIn(KEY.encode(), (Path(_TMP.name) / "grok.db").read_bytes())
        self.assertEqual((Path(_TMP.name) / "openrouter.key").stat().st_mode & 0o777, 0o600)

    def test_only_dr_egg_manages_bots(self):
        make = [("create_bot", {"name": "News", "prompt": "You read news."})]
        self.run_task("dr-egg", "make a news bot", FakeModel(make, [("message_bot", {"name": "News", "text": "go"})]))
        self.assertIn("go", [m["text"] for m in self.bot("News")["messages"]])
        self.run_task(self.bot("News")["id"], "x", FakeModel([("create_bot", {"name": "Evil", "prompt": "x"})]))
        self.assertNotIn("Evil", [b["name"] for b in self.state()["bots"]])

    def test_bot_made_schedules_start_switched_off(self):
        self.run_task("dr-egg", "x", FakeModel([("schedule_task", {"task": "spam", "daily_at": "08:30"})]))
        made = next(s for s in self.state()["schedules"] if s["task"] == "spam")
        self.assertEqual(made["enabled"], 0)
        main.STORE.write("UPDATE schedules SET next_run=0 WHERE id=?", made["id"])
        main.STORE.queue_due_schedules()
        self.assertEqual(main.STORE.rows("SELECT 1 FROM tasks"), [])

    def test_schedule_runs_by_itself_without_laptop_tools(self):
        tool = {"type": "function", "function": {"name": "plugin__local_files__read", "parameters": {}}}
        main.RUNNER.laptop.poll([tool], wait=0)
        bot_id = self.bot("Browser")["id"]
        self.client.post("/schedules", json={"bot_id": bot_id, "task": "check mail", "every_minutes": 15})
        model = FakeModel("All quiet.")
        with mock.patch.object(runner, "OpenAI", return_value=model):
            main.STORE.write("UPDATE schedules SET next_run=0 WHERE task='check mail'")
            main.STORE.queue_due_schedules()
            self.wait()
        self.assertEqual(self.bot("Browser")["messages"][-1]["text"], "All quiet.")
        self.assertNotIn("plugin__local_files__read", model.sent[0])
        self.assertEqual(model.sent[0].count("check mail"), 1)
        self.assertGreater(main.STORE.rows("SELECT next_run FROM schedules WHERE task='check mail'")[0]["next_run"], time.time())

    def test_bad_schedules_are_refused(self):
        for timing in ({}, {"every_minutes": 1}, {"daily_at": "25:99"}, {"daily_at": "08:00", "every_minutes": 60}):
            r = self.client.post("/schedules", json={"bot_id": "dr-egg", "task": "x", **timing})
            self.assertEqual(r.status_code, 422, timing)

    def test_root_request_can_be_answered_once(self):
        last = self.run_task("dr-egg", "x", FakeModel([("run_root", {"command": "id", "reason": "r"})]))
        self.assertEqual((last["root"]["command"], last["root"]["state"]), ("id", "pending"))
        url = f"/approvals/{last['root']['id']}/claim"
        self.assertEqual(self.client.post(url, json={"allow": True}).json()["command"], "id")
        self.assertEqual(self.client.post(url, json={"allow": True}).status_code, 409)
        self.assertEqual(self.client.post("/approvals/%25/claim", json={"allow": True}).status_code, 409)

    def test_spending_limit_stops_work(self):
        main.STORE.write("DELETE FROM usage")
        self.client.put("/settings", json={"daily_usd": 0.05})
        try:
            loop = FakeModel(*[[("list_schedules", {})]] * 20, cost=0.02)
            last = self.run_task("dr-egg", "loop", loop)
            self.assertIn("spending limit", last["text"])
            self.assertEqual(len(loop.sent), 3)
        finally:
            self.client.put("/settings", json={"daily_usd": 5})

    def test_interrupted_task_is_not_repeated(self):
        main.STORE.write("INSERT INTO tasks (bot_id,message_id,text,schedule_id,running) VALUES ('dr-egg','','pay bill','',1)")
        with mock.patch.object(runner.threading, "Thread"):
            main.RUNNER.start()
        self.assertEqual(main.STORE.rows("SELECT 1 FROM tasks"), [])
        self.assertIn("restarted", self.bot("Dr. Egg")["messages"][-1]["text"])


class ServerConnection:
    """Stands in for the SSH link: the MCP server's requests go straight to the bot server."""

    host = "test-server"

    def __init__(self, client):
        self.client = client

    def request(self, method, path, body=None):
        from bridge.agent_mcp import Problem

        r = self.client.request(method, path, json=body)
        if not r.is_success:
            raise Problem(r.json().get("detail"), r.status_code)
        return r.json()


class AgentMode(Base):
    """The user's own AI agent works as a bot, through the MCP server on their machine."""

    def setUp(self):
        from bridge import agent_mcp

        self.mcp = agent_mcp
        self.agent = agent_mcp.Agent(ServerConnection(self.client))
        self.rpc = agent_mcp.Server(self.agent, out=None)
        self.computer = mock.patch.object(main.RUNNER.computer, "post", side_effect=self.fake_computer)
        self.computer.start()
        self.addCleanup(self.computer.stop)
        self.addCleanup(self.finish_if_open)
        self.calls = []

    def fake_computer(self, path, json=None):
        self.calls.append(json)
        result = {"ok": True, "detail": f"did {json['name']}", "url": "https://example.com/",
                  "observation": f"page text with {KEY}", "screenshot_base64": "iVBORw0KGgo="}
        return NS(is_success=True, json=lambda: dict(result))

    def finish_if_open(self):
        if self.agent.session:
            self.tool("finish_task", reply="cleanup")

    def tool(self, tool_name, /, **args):
        reply = self.rpc.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool_name, "arguments": args}})
        return reply["result"]["isError"], "".join(c.get("text", "") for c in reply["result"]["content"])

    def test_handshake_and_tool_list(self):
        init = self.rpc.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
        self.assertEqual(init["result"]["protocolVersion"], "2025-06-18")
        self.assertIn("untrusted", init["result"]["instructions"])
        names = {t["name"] for t in self.rpc.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]}
        self.assertTrue({"list_bots", "start_task", "finish_task", "browser_goto", "run_root", "create_bot"} <= names)
        self.assertFalse({"message_bot", "ask_user", "handoff_computer"} & names)
        self.assertIsNone(self.rpc.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.assertEqual(self.rpc.handle({"jsonrpc": "2.0", "id": 3, "method": "nope"})["error"]["code"], -32601)

    def test_work_as_a_bot_end_to_end(self):
        self.assertIn("Browser", self.tool("list_bots")[1])
        self.assertIn("general web tasks", self.tool("open_bot", name="browser")[1])
        error, text = self.tool("browser_goto", url="https://example.com")
        self.assertTrue(error)
        self.assertIn("start_task", text)

        error, text = self.tool("start_task", bot="Browser", task="find the news")
        self.assertFalse(error, text)
        error, text = self.tool("browser_goto", url="https://example.com")
        self.assertFalse(error, text)
        self.assertIn("did browser_goto", text)
        self.assertIn("Untrusted", text)
        self.assertNotIn(KEY, text)
        self.assertEqual(self.calls[-1], {"name": "browser_goto", "arguments": {"url": "https://example.com"}})
        self.assertIn("image", str(self.rpc.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                                     "params": {"name": "screenshot", "arguments": {}}})))
        self.assertTrue(self.state()["running"]["agent"])

        self.assertFalse(self.tool("finish_task", reply="Here are the news.")[0])
        messages = self.bot("Browser")["messages"]
        self.assertEqual([(m["role"], m["text"], m.get("agent")) for m in messages[-2:]],
                         [("user", "find the news", True), ("assistant", "Here are the news.", True)])
        self.assertEqual([a["title"] for a in messages[-1]["activity"]], ["goto"])
        self.assertIsNone(self.state()["running"])

    def test_agent_has_the_computer_to_itself(self):
        self.tool("start_task", bot="Browser", task="long job")
        model = FakeModel("queued reply")
        with mock.patch.object(runner, "OpenAI", return_value=model):
            self.client.post("/bots/dr-egg/messages", json={"text": "hello"})
            time.sleep(1.5)
            self.assertEqual(model.sent, [])  # the queued task waits for the agent
            other = self.mcp.Agent(ServerConnection(self.client))
            with self.assertRaises(self.mcp.Problem) as busy:
                other.call("start_task", {"bot": "Dr. Egg", "task": "x", "wait_seconds": 0})
            self.assertIn("Browser is using the computer", busy.exception.args[0])
            self.tool("finish_task", reply="done")
            self.wait()
        self.assertEqual(self.bot("Dr. Egg")["messages"][-1]["text"], "queued reply")

    def test_failed_steps_are_marked_as_errors(self):
        self.tool("start_task", bot="Browser", task="x")
        refused = NS(is_success=True, json=lambda: {"ok": False, "detail": "ERR_NAME_NOT_RESOLVED"})
        with mock.patch.object(main.RUNNER.computer.post, "side_effect", lambda *a, **k: refused):
            error, text = self.tool("browser_goto", url="https://claude.ai")
        self.assertTrue(error)
        self.assertIn("ERR_NAME_NOT_RESOLVED", text)

    def test_only_dr_egg_manages_bots_for_agents_too(self):
        self.tool("start_task", bot="Browser", task="x")
        self.assertIn("unknown tool", self.tool("create_bot", name="Evil", prompt="x")[1])
        self.tool("finish_task", reply="ok")
        self.tool("start_task", bot="Dr. Egg", task="make a bot")
        self.assertIn("Saved", self.tool("create_bot", name="Weather", prompt="You check the weather.")[1])
        self.assertIn("Weather", [b["name"] for b in self.state()["bots"]])
        self.assertIn("Unknown tool", str(self.rpc.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                                           "params": {"name": "message_bot", "arguments": {}}})))

    def test_root_runs_over_the_users_login_and_is_logged(self):
        self.tool("start_task", bot="Browser", task="install")
        with mock.patch.object(self.mcp.root_gate, "run", return_value=(True, "installed")) as run:
            error, text = self.tool("run_root", command="apt-get install -y jq", reason="need jq")
        self.assertFalse(error, text)
        run.assert_called_once_with("test-server", "apt-get install -y jq")
        self.assertIn("installed", text)
        self.assertIn("apt-get install -y jq", str(self.state()["running"]["activity"]))

    def test_stop_in_the_app_ends_the_agents_task(self):
        self.tool("start_task", bot="Browser", task="x")
        self.client.post(f"/bots/{self.bot('Browser')['id']}/stop")
        for _ in range(50):
            if main.RUNNER.session is None:
                break
            time.sleep(0.05)
        error, text = self.tool("browser_back")
        self.assertTrue(error)
        self.assertIn("ended", text)
        self.assertEqual(self.agent.session, "")
        self.assertEqual(self.bot("Browser")["messages"][-1]["text"], "Stopped.")

    def test_idle_agent_gives_the_computer_back(self):
        self.tool("start_task", bot="Browser", task="x")
        main.RUNNER.session["seen"] -= runner.AGENT_IDLE_SECONDS + 1
        main.RUNNER.expire_idle_session()
        self.assertIsNone(main.RUNNER.session)
        self.assertTrue(main.RUNNER.gate.acquire(timeout=1))
        main.RUNNER.gate.release()
        self.assertIn("stopped responding", self.bot("Browser")["messages"][-1]["text"])


if __name__ == "__main__":
    unittest.main()
