import { FormEvent, useEffect, useState } from "react";
import { LocalSettings, api, fetchSettings, installServer, saveSettings } from "./api";
import { errorMessage, plural } from "./format";
import { Confirm, ErrorNote, Icon, Modal, Tabs } from "./ui";

type BotSettings = {
  has_key: boolean;
  model: string;
  default_model: string;
  daily_usd: number;
  today: { usd: number; calls: number };
};

/** First-run setup, and Settings afterwards: first where the server runs, then how the bots behave. */
export function Setup({ connected, onClose, onSaved }: { connected: boolean; onClose: () => void; onSaved: () => void }) {
  const [local, setLocal] = useState<LocalSettings | null>(null);
  const [remote, setRemote] = useState<BotSettings | null>(null);
  const [where, setWhere] = useState<"local" | "server">("server");
  const [host, setHost] = useState("");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState("2");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setLocal(s);
        if (s.computer === "local") setWhere("local");
        else setHost(s.computer);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (!connected) return setRemote(null);
    api<BotSettings>("GET", "settings")
      .then((s) => {
        setRemote(s);
        setModel(s.model);
        setLimit(String(s.daily_usd));
      })
      .catch((err) => setError(errorMessage(err)));
  }, [connected]);

  const installing = local?.install.state === "running";
  const waiting = Boolean(local?.computer) && !connected;
  useEffect(() => {
    if (!installing && !waiting) return;
    const timer = setInterval(() => fetchSettings().then(setLocal).catch(() => undefined), 1500);
    return () => clearInterval(timer);
  }, [installing, waiting]);

  const target = where === "local" ? "local" : host.trim();
  const ready = connected && local?.computer === target;

  async function attempt(work: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const connect = () => attempt(async () => setLocal(await saveSettings({ computer: target })));

  async function install() {
    const saved = await saveSettings({ computer: target });
    setLocal({ ...saved, install: await installServer() });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void attempt(async () => {
      await api("PUT", "settings", {
        openrouter_api_key: key || null,
        model,
        daily_usd: Number(limit),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      onSaved();
      onClose();
    });
  }

  const linkError = !connected && local?.computer === target ? local?.tunnel.error : "";

  return (
    <Modal title="Settings" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <section>
          <h3>Where your bots run</h3>
          <Tabs
            value={where}
            onChange={setWhere}
            options={[
              { id: "server", label: "My server (24/7)" },
              { id: "local", label: "This computer" },
            ]}
          />
          {where === "local" ? (
            <p className="hint">Needs Docker and about 3 GB of disk space. Bots work while this computer is on.</p>
          ) : (
            <label className="field">
              Server
              <input value={host} spellCheck={false} onChange={(e) => setHost(e.target.value)} placeholder="root@203.0.113.5" />
              <span className="hint">It must accept your SSH key without a password. Connect once from a terminal first.</span>
            </label>
          )}
          {ready ? (
            <p className="ok-note">
              <Icon name="check" /> Connected
            </p>
          ) : (
            <div className="actions">
              <button type="button" className="btn primary" disabled={busy || installing || !target} onClick={connect}>
                Connect
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || installing || !target}
                onClick={() => (where === "server" ? setAsking(true) : void attempt(install))}
              >
                {installing ? "Installing, takes a few minutes…" : "Install"}
              </button>
              {!installing && local?.computer === target && target && !linkError && <span className="hint">Connecting…</span>}
            </div>
          )}
          {linkError && !installing && <ErrorNote>{linkError}</ErrorNote>}
          {local && local.install.state !== "idle" && !ready && (
            <pre className="install-log">{local.install.log.join("\n") || "Starting…"}</pre>
          )}
        </section>

        {remote && (
          <section>
            <h3>AI model</h3>
            <label className="field">
              OpenRouter API key
              <input
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={remote.has_key ? "Saved on the server. Leave empty to keep it." : "sk-or-…"}
              />
              {!remote.has_key && (
                <span className="hint">
                  Get one at{" "}
                  <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">
                    openrouter.ai/keys
                  </a>
                  .
                </span>
              )}
            </label>
            <label className="field">
              Model
              <input value={model} spellCheck={false} onChange={(e) => setModel(e.target.value)} placeholder={remote.default_model} />
            </label>
            <label className="field">
              Daily spending limit, in dollars
              <input type="number" min={0} max={1000} step="any" required value={limit} onChange={(e) => setLimit(e.target.value)} />
              <span className="hint">
                ${remote.today.usd.toFixed(2)} spent today, in {plural(remote.today.calls, "request")}.
              </span>
            </label>
          </section>
        )}

        <section>
          <h3>This computer</h3>
          <label className="toggle">
            <span>
              Let bots use its plugins and MCP servers
              <span className="hint">Only while the app is open. They could then read your files, notes and clipboard.</span>
            </span>
            <input
              type="checkbox"
              className="switch"
              checked={local?.laptop_tools ?? false}
              disabled={!local}
              onChange={(e) => {
                const on = e.target.checked;
                void attempt(async () => setLocal(await saveSettings({ laptop_tools: on })));
              }}
            />
          </label>
        </section>
        {error && <ErrorNote>{error}</ErrorNote>}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button type="submit" className="btn primary" disabled={busy || !remote}>
            Save
          </button>
        </div>
      </form>
      {asking && (
        <Confirm
          question={{
            title: `Install on ${target}?`,
            text: "This installs the bot server there, and Docker if it is missing. An earlier version is replaced; your bots and chats stay.",
            yes: "Install",
            run: install,
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </Modal>
  );
}
