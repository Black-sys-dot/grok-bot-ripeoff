import { FormEvent, useEffect, useState } from "react";
import { LocalSettings, api, fetchSettings, installServer, saveSettings } from "./api";

type BotSettings = {
  has_key: boolean;
  model: string;
  default_model: string;
  daily_usd: number;
  today: { usd: number; calls: number };
};

/** First-run setup, and Settings afterwards: first where the server runs, then how the bots behave. */
export function Setup({ connected, onClose }: { connected: boolean; onClose: () => void }) {
  const [local, setLocal] = useState<LocalSettings | null>(null);
  const [remote, setRemote] = useState<BotSettings | null>(null);
  const [where, setWhere] = useState<"local" | "server">("server");
  const [host, setHost] = useState("");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState(2);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setLocal(s);
        if (s.computer === "local") setWhere("local");
        else setHost(s.computer);
      })
      .catch((err) => setError(String(err.message || err)));
  }, []);

  useEffect(() => {
    if (!connected) return setRemote(null);
    api<BotSettings>("GET", "settings")
      .then((s) => {
        setRemote(s);
        setModel(s.model);
        setLimit(s.daily_usd);
      })
      .catch(() => undefined);
  }, [connected]);

  const installing = local?.install.state === "running";
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(() => fetchSettings().then(setLocal).catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [installing]);

  const target = where === "local" ? "local" : host.trim();
  const ready = connected && local?.computer === target;

  async function attempt(work: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  }

  const connect = () => attempt(async () => setLocal(await saveSettings({ computer: target })));

  const install = () =>
    attempt(async () => {
      if (
        where === "server" &&
        !window.confirm(
          `This installs the bot server on ${target}. It also installs Docker there if it is missing, and replaces an earlier version. Continue?`,
        )
      )
        return;
      const saved = await saveSettings({ computer: target });
      setLocal({ ...saved, install: await installServer() });
    });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void attempt(async () => {
      await api("PUT", "settings", {
        openrouter_api_key: key || null,
        model,
        daily_usd: limit,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setKey("");
      onClose();
    });
  }

  return (
    <div className="modal-backdrop">
      <form className="modal setup-modal" onSubmit={onSubmit}>
        <h2>Settings</h2>
        <div className="field">
          Where do your bots run?
          <div className="modal-tabs">
            <button
              type="button"
              className={`modal-tab ${where === "server" ? "active" : ""}`}
              onClick={() => setWhere("server")}
            >
              My server (24/7)
            </button>
            <button
              type="button"
              className={`modal-tab ${where === "local" ? "active" : ""}`}
              onClick={() => setWhere("local")}
            >
              This computer
            </button>
          </div>
        </div>
        {where === "local" ? (
          <p>Needs Docker and about 3 GB of disk space. Bots work while this computer is on.</p>
        ) : (
          <label className="field">
            Server
            <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="root@203.0.113.5" />
            <p>Must accept your SSH key without a password. Connect once from a terminal first.</p>
          </label>
        )}
        {ready ? (
          <p>✓ Connected</p>
        ) : (
          <div className="root-actions">
            <button type="button" className="action-btn" disabled={busy || installing || !target} onClick={connect}>
              Connect
            </button>
            <button type="button" className="action-btn" disabled={busy || installing || !target} onClick={install}>
              {installing ? "Installing, takes a few minutes…" : "Install"}
            </button>
          </div>
        )}
        {local && local.install.state !== "idle" && !ready && (
          <pre className="install-log">{local.install.log.join("\n") || "Starting…"}</pre>
        )}

        {remote && (
          <>
            <label className="field">
              OpenRouter API key
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={remote.has_key ? "Saved on the server. Leave empty to keep it." : "Get one at openrouter.ai/keys"}
              />
            </label>
            <label className="field">
              Model
              <input value={model} onChange={(e) => setModel(e.target.value)} placeholder={remote.default_model} />
            </label>
            <label className="field">
              Most to spend per day, in dollars (today: ${remote.today.usd.toFixed(2)})
              <input type="number" min={0} step="0.5" value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
            </label>
          </>
        )}
        <label>
          <input
            type="checkbox"
            checked={local?.laptop_tools ?? false}
            onChange={(e) => {
              const on = e.target.checked;
              void attempt(async () => setLocal(await saveSettings({ laptop_tools: on })));
            }}
          />{" "}
          Let bots use this computer's plugins and MCP servers while the app is open. They could then read your files,
          notes and clipboard.
        </label>
        {error && <div className="tool-card-error">{error}</div>}

        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" className="icon-btn" onClick={onClose}>
            Close
          </button>
          <button type="submit" className="save-btn" disabled={busy || !remote}>
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
