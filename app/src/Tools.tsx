import { FormEvent, useEffect, useState } from "react";
import {
  MCPServerInfo,
  PluginInfo,
  PluginTool,
  addMCPServer,
  deleteMCPServer,
  fetchMCPServers,
  fetchPlugins,
  refreshMCPServers,
  reloadPlugins,
} from "./api";
import { errorMessage } from "./format";
import { Confirm, ErrorNote, Icon, Modal, Tabs } from "./ui";

function parseArgs(raw: string): string[] {
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      /* not JSON: split it like a command line */
    }
  }
  return (raw.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((arg) => arg.replace(/^(["'])(.*)\1$/, "$2"));
}

function Functions({ tools }: { tools: PluginTool[] }) {
  return (
    <div className="pills">
      {tools.map((tool) => (
        <span key={tool.name} title={tool.description}>
          {tool.name}
        </span>
      ))}
    </div>
  );
}

export function Tools({ onClose, onSettings }: { onClose: () => void; onSettings: () => void }) {
  const [tab, setTab] = useState<"plugins" | "mcp">("plugins");
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [servers, setServers] = useState<MCPServerInfo[] | null>(null);
  const [form, setForm] = useState({ name: "", command: "", args: "" });
  const [removing, setRemoving] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function attempt(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  useEffect(() => {
    void attempt(() => Promise.all([fetchPlugins().then(setPlugins), fetchMCPServers().then(setServers)]));
  }, []);

  function add(event: FormEvent) {
    event.preventDefault();
    const command = form.command.trim();
    const config = /^https?:\/\//.test(command) ? { url: command } : { command, args: parseArgs(form.args.trim()) };
    void attempt(async () => {
      setServers(await addMCPServer(form.name.trim(), config));
      setForm({ name: "", command: "", args: "" });
    });
  }

  const reload = () => attempt(async () => (tab === "plugins" ? setPlugins(await reloadPlugins()) : setServers(await refreshMCPServers())));
  const list = tab === "plugins" ? plugins : servers;

  return (
    <Modal title="Tools on this computer" className="wide" onClose={onClose} closeOnBackdrop>
      <p className="hint">
        Bots can use these only while the app is open, and only if you allow it in{" "}
        <button type="button" className="link" onClick={onSettings}>
          Settings
        </button>
        .
      </p>
      <div className="tools-bar">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { id: "plugins", label: "Plugins", count: plugins?.length },
            { id: "mcp", label: "MCP servers", count: servers?.length },
          ]}
        />
        <button type="button" className="btn" disabled={busy} onClick={reload}>
          <Icon name="refresh" /> {busy ? "Working…" : "Reload"}
        </button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className="tools-list">
        {!list && !error && <p className="empty">Loading…</p>}
        {tab === "plugins" &&
          plugins?.map((plugin) => (
            <div key={plugin.id} className="card">
              <div className="card-head">
                <strong>{plugin.name}</strong>
                <span className="hint">v{plugin.version}</span>
              </div>
              <p>{plugin.description}</p>
              {plugin.error && <ErrorNote>{plugin.error}</ErrorNote>}
              <Functions tools={plugin.tools} />
            </div>
          ))}
        {tab === "plugins" && plugins?.length === 0 && <p className="empty">No plugins yet.</p>}
        {tab === "mcp" &&
          servers?.map((server) => (
            <div key={server.name} className="card">
              <div className="card-head">
                <span className={`dot ${server.running ? "on" : ""}`} title={server.running ? "Running" : "Not running"} />
                <strong>{server.name}</strong>
                <button type="button" className="round-btn small" aria-label={`Remove ${server.name}`} title="Remove" onClick={() => setRemoving(server.name)}>
                  <Icon name="trash" />
                </button>
              </div>
              <code className="command">{server.url || [server.command, ...(server.args ?? [])].join(" ")}</code>
              {server.error && <ErrorNote>{server.error}</ErrorNote>}
              <Functions tools={server.tools} />
            </div>
          ))}
        {tab === "mcp" && servers && (
          <form className="card form" onSubmit={add}>
            <strong>Add an MCP server</strong>
            <input
              placeholder="Name, such as filesystem"
              aria-label="Name"
              value={form.name}
              pattern="[a-zA-Z0-9_\-]+"
              title="Letters, numbers, - and _"
              maxLength={50}
              required
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input placeholder="Command, such as npx, or a URL" aria-label="Command or URL" value={form.command} required onChange={(e) => setForm({ ...form, command: e.target.value })} />
            {!/^https?:/.test(form.command) && (
              <input placeholder="Arguments (optional)" aria-label="Arguments" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} />
            )}
            <button type="submit" className="btn primary" disabled={busy}>
              Add server
            </button>
          </form>
        )}
      </div>
      {tab === "plugins" && (
        <p className="hint">
          To add one, put a .py file in <code>~/.local/share/grok-ripeoff/user-data/plugins</code> and reload.
        </p>
      )}
      {removing && (
        <Confirm
          question={{
            title: `Remove ${removing}?`,
            text: "Its command and any saved tokens are deleted from this computer.",
            yes: "Remove",
            danger: true,
            run: async () => setServers(await deleteMCPServer(removing)),
          }}
          onClose={() => setRemoving("")}
        />
      )}
    </Modal>
  );
}
