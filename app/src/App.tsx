import { FormEvent, KeyboardEvent, MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  MCPServerInfo,
  Message,
  PluginInfo,
  ServerState,
  addMCPServer,
  api,
  decideRoot,
  deleteMCPServer,
  fetchMCPServers,
  fetchPlugins,
  fetchSettings,
  refreshMCPServers,
  reloadPlugins,
} from "./api";
import { AmbientScene } from "./AmbientScene";
import { LOOKS, Character } from "./characters";
import { LiveDesktop } from "./LiveDesktop";
import { Schedules } from "./Schedules";
import { Setup } from "./Setup";
import { Theme, applyTheme, currentTheme } from "./theme";

type BotMenu = { id: string; x: number; y: number };
type Draft = { id?: string; name: string; prompt: string; look: number };

const EGG_ID = "dr-egg";
const isEgg = (id: string) => id === EGG_ID;
const EMPTY: ServerState = {
  rev: 0,
  bots: [],
  running: null,
  queued: [],
  schedules: [],
  screen: { rev: 0, url: "" },
  laptop_tools: 0,
};

function formatWhen(ts: number) {
  const date = new Date(ts);
  const now = new Date();
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return `Today, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function clock(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function preview(bot: Bot) {
  const last = [...bot.messages].reverse().find((message) => message.text.trim());
  if (!last) return "No messages yet";
  const who = last.role === "user" ? "You: " : "";
  return `${who}${last.text}`.replace(/\s+/g, " ").slice(0, 72);
}

export default function App() {
  const [server, setServer] = useState<ServerState>(EMPTY);
  const [activeId, setActiveId] = useState(EGG_ID);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [online, setOnline] = useState<boolean | null>(null);
  const [sshHost, setSshHost] = useState("");
  const [showSetup, setShowSetup] = useState(false);
  const askedSetup = useRef(false);
  const [linkNote, setLinkNote] = useState("Connecting to the server…");
  const [lastShot, setLastShot] = useState<string | undefined>();
  const [pane, setPane] = useState<"computer" | "activity" | "schedules">("computer");
  const [controlling, setControlling] = useState(false);
  const [computerWide, setComputerWide] = useState(false);
  const [computerFull, setComputerFull] = useState(false);
  const [desktopSession, setDesktopSession] = useState(0);
  const [menu, setMenu] = useState<BotMenu | null>(null);
  const [theme, setTheme] = useState<Theme>(() => currentTheme());
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [mcpServers, setMcpServers] = useState<MCPServerInfo[]>([]);
  const [showToolsModal, setShowToolsModal] = useState(false);
  const [toolsTab, setToolsTab] = useState<"plugins" | "mcp">("plugins");
  const [reloadingTools, setReloadingTools] = useState(false);
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpCmd, setNewMcpCmd] = useState("");
  const [newMcpArgs, setNewMcpArgs] = useState("");
  const [mcpFormError, setMcpFormError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const rev = useRef(0);

  const { bots } = server;
  const active = bots.find((bot) => bot.id === activeId) ?? bots[0];
  const isWorking = (id: string) => server.running?.bot_id === id;
  const isBusy = (id: string) => isWorking(id) || server.queued.includes(id);

  const refresh = useCallback(async () => {
    try {
      const next = await api<ServerState>("GET", `state?rev=${rev.current}`);
      setOnline(true);
      setLinkNote("Connected");
      if (next.bots) {
        rev.current = next.rev;
        setServer(next);
      }
    } catch (err) {
      setOnline(false);
      setLinkNote(err instanceof Error ? err.message : "The server is unreachable.");
      try {
        const settings = await fetchSettings();
        setSshHost(settings.computer);
        if (!settings.computer && !askedSetup.current) {
          askedSetup.current = true;
          setShowSetup(true);
        }
      } catch {
        /* the app itself is still starting */
      }
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      await refresh();
      if (!stopped) timer = setTimeout(tick, 1500);
    }
    void tick();
    fetchSettings().then((s) => setSshHost(s.computer)).catch(() => undefined);
    fetchPlugins().then(setPlugins).catch(() => undefined);
    fetchMCPServers().then(setMcpServers).catch(() => undefined);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!server.screen.rev) return;
    api<{ png: string }>("GET", "screen")
      .then((s) => setLastShot(`data:image/png;base64,${s.png}`))
      .catch(() => undefined);
  }, [server.screen.rev]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [active?.messages.length, activeId, server.running?.bot_id]);

  /** Change something on the server, then show the result. */
  async function act(method: string, path: string, body?: unknown): Promise<boolean> {
    setError("");
    try {
      await api(method, path, body);
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
      return false;
    }
  }

  async function handleReloadPlugins() {
    setReloadingTools(true);
    try {
      const updated = await reloadPlugins();
      setPlugins(updated);
    } catch {
      /* ignore */
    } finally {
      setReloadingTools(false);
    }
  }

  async function handleRefreshMcp() {
    setReloadingTools(true);
    try {
      const updated = await refreshMCPServers();
      setMcpServers(updated);
    } catch {
      /* ignore */
    } finally {
      setReloadingTools(false);
    }
  }

  async function handleAddMcp(e: FormEvent) {
    e.preventDefault();
    setMcpFormError(null);
    const name = newMcpName.trim();
    const command = newMcpCmd.trim();
    if (!name || !command) {
      setMcpFormError("Name and command (or URL) are required.");
      return;
    }

    const isUrl = command.startsWith("http://") || command.startsWith("https://");
    let args: string[] = [];
    const rawArgs = newMcpArgs.trim();
    if (!isUrl && rawArgs) {
      if (rawArgs.startsWith("[") && rawArgs.endsWith("]")) {
        try {
          const parsed = JSON.parse(rawArgs);
          args = Array.isArray(parsed) ? parsed.map(String) : [rawArgs];
        } catch {
          args = rawArgs.split(/\s+/).filter(Boolean);
        }
      } else {
        args = rawArgs.split(/\s+/).filter(Boolean);
      }
    }

    try {
      const config = isUrl ? { url: command } : { command, args };
      const updated = await addMCPServer(name, config);
      setMcpServers(updated);
      setNewMcpName("");
      setNewMcpCmd("");
      setNewMcpArgs("");
    } catch (err) {
      setMcpFormError(err instanceof Error ? err.message : "Failed to add MCP server");
    }
  }

  async function handleDeleteMcp(name: string) {
    try {
      const updated = await deleteMCPServer(name);
      setMcpServers(updated);
    } catch {
      /* ignore */
    }
  }

  const activity = useMemo(() => {
    const done = (active?.messages ?? []).flatMap((message) => message.activity ?? []);
    return server.running?.bot_id === active?.id ? [...done, ...(server.running?.activity ?? [])] : done;
  }, [active, server.running]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...bots]
      .filter((bot) => {
        if (!needle) return true;
        return (
          bot.name.toLowerCase().includes(needle) ||
          bot.prompt.toLowerCase().includes(needle) ||
          bot.messages.some((m) => m.text.toLowerCase().includes(needle))
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [bots, query]);

  const closeMenu = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (!menu) return;
    const onDocClick = () => closeMenu();
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("click", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu, closeMenu]);

  useEffect(() => {
    if (!computerFull) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setComputerFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [computerFull]);

  function expandComputer() {
    setPane("computer");
    setComputerFull(true);
  }

  function shrinkComputer() {
    setComputerFull(false);
    setComputerWide(false);
  }

  async function takeOver() {
    setPane("computer");
    setControlling(true);
    setComputerWide(true);
    setDesktopSession((s) => s + 1);
    await api("POST", "desktop/show").catch(() => undefined);
  }

  function releaseComputer() {
    setControlling(false);
    setComputerWide(false);
  }

  async function onSend() {
    const text = input.trim();
    if (!text || !active || sending) return;
    setSending(true);
    if (await act("POST", `bots/${active.id}/messages`, { text })) setInput("");
    setSending(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void onSend();
    }
  }

  async function onRoot(message: Message, allow: boolean) {
    if (!message.root) return;
    setSending(true);
    setError("");
    try {
      await decideRoot(message.root, allow);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.");
    }
    await refresh();
    setSending(false);
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const bot = {
      name: draft.name.trim(),
      prompt: draft.prompt.trim(),
      look: draft.look,
      pinned: bots.find((b) => b.id === draft.id)?.pinned ?? false,
    };
    if (!bot.name || !bot.prompt) return;
    if (await act(draft.id ? "PUT" : "POST", draft.id ? `bots/${draft.id}` : "bots", bot)) setDraft(null);
  }

  function removeBot(id: string) {
    void act("DELETE", `bots/${id}`);
    setDraft(null);
    setMenu(null);
  }

  function togglePin(id: string) {
    const bot = bots.find((b) => b.id === id);
    if (bot) void act("PUT", `bots/${id}`, { name: bot.name, prompt: bot.prompt, look: bot.look, pinned: !bot.pinned });
    setMenu(null);
  }

  function openBotMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    event.stopPropagation();
    const width = 188;
    const height = 96;
    setMenu({
      id,
      x: Math.min(event.clientX, window.innerWidth - width - 8),
      y: Math.min(event.clientY, window.innerHeight - height - 8),
    });
  }

  function clearChat() {
    if (active) void act("DELETE", `bots/${active.id}/messages`);
  }

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next, true);
  }


  return (
    <div
      className={
        computerFull
          ? "shell screen-maximized"
          : controlling && computerWide
            ? "shell live"
            : "shell"
      }
    >
      <AmbientScene />
      <aside className="chat-list glass-panel">
        <div className="list-head">
          <div>
            <h1>Chats</h1>
            <p>Same computer, different bots</p>
          </div>
          <div className="head-actions">
            <button
              type="button"
              className="theme-btn"
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Light mode" : "Dark mode"}
              onClick={toggleTheme}
            >
              {theme === "dark" ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="4.2" />
                  <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20.2 15.1A8.6 8.6 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="plus-btn"
              aria-label="New bot"
              onClick={() => setDraft({ name: "", prompt: "", look: bots.length % LOOKS.length })}
            >
              +
            </button>
          </div>
        </div>
        <label className="search-wrap">
          <input
            className="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
          />
        </label>
        <div className="roster">
          {shown.map((bot) => (
            <div
              key={bot.id}
              className={bot.id === activeId ? "bot-row active" : "bot-row"}
              onClick={() => setActiveId(bot.id)}
              onContextMenu={(event) => openBotMenu(event, bot.id)}
            >
              <Character look={bot.look} size="row" working={isWorking(bot.id)} />
              <div className="bot-meta">
                <div className="bot-name-row">
                  <span className="bot-name">{bot.name}</span>
                  {bot.pinned && <span className="pinned-dot" title="Pinned" />}
                  <span className="spacer" />
                  <span className="bot-time">{formatWhen(bot.updatedAt)}</span>
                </div>
                <div className="bot-preview">{preview(bot)}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="conn-status">
          <span className={`status-dot ${online ? "online" : "offline"}`} />
          <div>
            <div className="conn-title">{online ? "Server connected" : "Not connected"}</div>
            <div className="conn-sub">{sshHost === "local" ? "This computer" : sshHost || "Not set up yet"}</div>
          </div>
          <button type="button" className="tools-badge-btn" onClick={() => setShowSetup(true)}>
            Settings
          </button>
          <button
            type="button"
            className="tools-badge-btn"
            title="Manage local Plugins & MCP servers"
            onClick={() => setShowToolsModal(true)}
          >
            ⚙️ {plugins.length} plugins · {mcpServers.length} mcp
          </button>
        </div>
      </aside>

      <main className="thread glass-panel">
        {active && (
          <>
            <header className="thread-head">
              <Character look={active.look} size="head" working={isWorking(active.id)} />
              <div className="thread-id">
                <h2>{active.name}</h2>
                <p>{active.prompt}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                title="Manage local Plugins & MCP servers"
                onClick={() => setShowToolsModal(true)}
              >
                Tools ({plugins.reduce((acc, p) => acc + p.tools.length, 0) + mcpServers.reduce((acc, m) => acc + m.tools_count, 0)})
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() =>
                  setDraft({
                    id: active.id,
                    name: active.name,
                    prompt: active.prompt,
                    look: active.look,
                  })
                }
              >
                Edit
              </button>
              <button type="button" className="icon-btn" onClick={clearChat}>
                Clear
              </button>
            </header>

            <div className="messages">
              {active.messages.length === 0 && (
                <div className="hero-stage">
                  <Character look={active.look} size="hero" working={isWorking(active.id)} />
                  <h2>{active.name}</h2>
                  <p>{active.prompt}</p>
                </div>
              )}
              {active.messages.map((message) => (
                <div key={message.id} className={`bubble-row ${message.role}`}>
                  {message.role === "assistant" && (
                    <Character look={active.look} size="bubble" working={isWorking(active.id)} />
                  )}
                  <div className={`bubble ${message.role} ${message.failed ? "failed" : ""}`}>
                    <div className="bubble-text">{message.text}</div>
                    <div className="bubble-time">
                      {message.agent ? "Your agent · " : message.scheduled ? "Scheduled · " : ""}
                      {clock(message.at)}
                    </div>
                    {message.handoff && (
                      <div className="handoff-card">
                        <div className="handoff-label">Computer is ready</div>
                        <p>Do this step on the computer. Don’t paste passwords or codes into the chat.</p>
                        <div className="root-actions">
                          <button type="button" onClick={takeOver}>
                            Take control
                          </button>
                          <button
                            type="button"
                            className="deny"
                            onClick={() => {
                              releaseComputer();
                              void act("POST", `messages/${message.id}/settle`).then(() =>
                                act("POST", `bots/${active.id}/messages`, {
                                  text: "I'm done. Continue where you left off.",
                                }),
                              );
                            }}
                          >
                            I'm done
                          </button>
                        </div>
                      </div>
                    )}
                    {message.root?.state === "pending" && (
                      <div className="root-card">
                        <div className="root-label">Root command requested</div>
                        <pre>{message.root.command}</pre>
                        <div className="root-reason">{message.root.reason}</div>
                        <div className="root-actions">
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => onRoot(message, true)}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="deny"
                            disabled={sending}
                            onClick={() => onRoot(message, false)}
                          >
                            Deny
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {isBusy(active.id) && (
                <div className="bubble-row assistant">
                  <div className="bubble assistant">
                    {isWorking(active.id) ? "Working… you can close the app." : "Waiting for its turn…"}
                  </div>
                </div>
              )}
              {error && <div className="tool-card-error">{error}</div>}
              <div ref={bottomRef} />
            </div>

            <footer className="composer">
              <div className="composer-box">
                <textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={onKeyDown}
                  placeholder={online ? `Message ${active.name}…` : linkNote}
                  disabled={online === false}
                  rows={1}
                />
                {isBusy(active.id) && !input.trim() ? (
                  <button
                    type="button"
                    className="send-btn"
                    aria-label="Stop"
                    title="Stop after the current step"
                    onClick={() => act("POST", `bots/${active.id}/stop`)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="6" y="6" width="12" height="12" rx="2" />
                    </svg>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="send-btn"
                    aria-label="Send"
                    disabled={!input.trim() || sending || online === false}
                    onClick={onSend}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3.4 11.2 20 4.2c.7-.3 1.4.4 1.1 1.1l-7 16.6c-.3.8-1.5.7-1.7-.1l-2.2-7.2-7.2-2.2c-.8-.2-.9-1.4-.1-1.7Z" />
                    </svg>
                  </button>
                )}
              </div>
            </footer>
          </>
        )}
      </main>

      <aside className="computer-pane glass-panel">
        <div className="pane-tabs">
          <button
            type="button"
            className={pane === "computer" ? "active" : ""}
            onClick={() => setPane("computer")}
          >
            Computer
          </button>
          <button
            type="button"
            className={pane === "activity" ? "active" : ""}
            onClick={() => setPane("activity")}
          >
            Activity
            {activity.length > 0 && <span className="tab-count">{activity.length}</span>}
          </button>
          <button
            type="button"
            className={pane === "schedules" ? "active" : ""}
            onClick={() => setPane("schedules")}
          >
            Schedules
          </button>
        </div>

        {pane === "schedules" && active ? (
          <Schedules
            key={active.id}
            bot={active}
            schedules={server.schedules.filter((s) => s.bot_id === active.id)}
            act={act}
          />
        ) : pane === "computer" ? (
          <>
            <div className="computer-toolbar">
              {controlling ? (
                <button type="button" onClick={releaseComputer}>
                  Release
                </button>
              ) : (
                <button type="button" onClick={takeOver}>
                  Take control
                </button>
              )}
              <span>{controlling ? "You have the mouse and keyboard" : "Shared by every bot"}</span>
              <div className="screen-controls">
                <button
                  type="button"
                  className="screen-btn"
                  aria-label="Minimize computer"
                  title="Minimize"
                  disabled={!computerFull && !computerWide}
                  onClick={shrinkComputer}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3.5 8h9" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="screen-btn"
                  aria-label={computerFull ? "Restore computer" : "Full screen computer"}
                  title={computerFull ? "Restore" : "Full screen"}
                  onClick={() => (computerFull ? setComputerFull(false) : expandComputer())}
                >
                  {computerFull ? (
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="5.5" y="2.5" width="8" height="8" rx="1.2" />
                      <rect x="2.5" y="5.5" width="8" height="8" rx="1.2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
                    </svg>
                  )}
                </button>
              </div>
            </div>
            <div className="screen-frame">
              {controlling ? (
                <LiveDesktop key={desktopSession} active={controlling} />
              ) : lastShot ? (
                <img src={lastShot} alt="Cloud computer" />
              ) : (
                <div className="screen-placeholder">
                  Take control to use the cloud computer. Every bot works on this same screen.
                </div>
              )}
            </div>
            {server.screen.url && (
              <div className="url-bar" title={server.screen.url}>
                {server.screen.url}
              </div>
            )}
          </>
        ) : (
          <div className="activity-log">
            {activity.length === 0 && (
              <div className="screen-placeholder">Steps from this chat show up here.</div>
            )}
            {activity.map((entry, index) => (
              <div key={`${entry.step}-${index}`} className={`log-row ${entry.kind}`}>
                <div className="log-title">
                  <span>
                    {entry.title.startsWith("mcp:")
                      ? `🔌 ${entry.title}`
                      : entry.title.startsWith("plugin:")
                        ? `🧩 ${entry.title}`
                        : entry.title}
                  </span>
                  <span className="log-step">step {entry.step}</span>
                </div>
                {entry.detail && <div className="log-detail">{entry.detail}</div>}
              </div>
            ))}
          </div>
        )}
      </aside>

      {menu && (
        <div
          className="ctx-menu"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button type="button" disabled={isEgg(menu.id)} onClick={() => togglePin(menu.id)}>
            {isEgg(menu.id)
              ? "Pinned"
              : bots.find((bot) => bot.id === menu.id)?.pinned
                ? "Unpin bot"
                : "Pin bot"}
          </button>
          <button
            type="button"
            className="danger"
            disabled={isEgg(menu.id)}
            onClick={() => removeBot(menu.id)}
          >
            Delete bot
          </button>
        </div>
      )}

      {/* Edit / Draft Modal */}
      {draft && (
        <div className="modal-backdrop" onClick={() => setDraft(null)}>
          <form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={saveDraft}>
            <h2>{draft.id ? "Edit bot" : "New bot"}</h2>
            <p>It uses the same computer as the others. Pick who they look like, then the prompt on top.</p>
            <div className="look-picker">
              {LOOKS.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  className={draft.look === index ? "look active" : "look"}
                  aria-label={`Character ${index + 1}`}
                  onClick={() => setDraft({ ...draft, look: index })}
                >
                  <Character look={index} size="pick" />
                </button>
              ))}
            </div>
            <label className="field">
              Name
              <input
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="Research"
                autoFocus
              />
            </label>
            <label className="field">
              Prompt
              <textarea
                value={draft.prompt}
                onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
                placeholder="You look up sources, save useful pages, and keep notes short."
                rows={5}
              />
            </label>
            <div className="modal-actions">
              {draft.id && !isEgg(draft.id) && (
                <button type="button" className="danger" onClick={() => removeBot(draft.id!)}>
                  Delete
                </button>
              )}
              <span className="spacer" />
              <button type="button" className="icon-btn" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="save-btn" disabled={!draft.name.trim() || !draft.prompt.trim()}>
                Save
              </button>
            </div>
          </form>
        </div>
      )}
      {showSetup && <Setup connected={online === true} onClose={() => setShowSetup(false)} />}
      {/* Tools & MCP Modal */}
      {showToolsModal && (
        <div className="modal-backdrop" onClick={() => setShowToolsModal(false)}>
          <div className="modal tools-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <h2>Local Tools & Capabilities</h2>
              <p>
                These run on this machine. Bots can use them only while the app is open, and only if you turn that on
                in Settings. {server.laptop_tools ? "It is on." : "It is off."}
              </p>
              <div className="modal-tabs">
                <button
                  type="button"
                  className={`modal-tab ${toolsTab === "plugins" ? "active" : ""}`}
                  onClick={() => setToolsTab("plugins")}
                >
                  🧩 Local Plugins ({plugins.length})
                </button>
                <button
                  type="button"
                  className={`modal-tab ${toolsTab === "mcp" ? "active" : ""}`}
                  onClick={() => setToolsTab("mcp")}
                >
                  🔌 Local MCP Servers ({mcpServers.length})
                </button>
              </div>
            </div>

            <div className="tools-content">
              {toolsTab === "plugins" ? (
                <>
                  <div className="tools-actions-bar">
                    <p className="tools-intro">
                      Plugins live in <code>plugins/</code> or <code>user-data/plugins/</code> and run directly in the local bridge process.
                    </p>
                    <button
                      type="button"
                      className="action-btn"
                      disabled={reloadingTools}
                      onClick={handleReloadPlugins}
                    >
                      {reloadingTools ? "Reloading…" : "↻ Reload Plugins"}
                    </button>
                  </div>

                  <div className="tools-list">
                    {plugins.length === 0 ? (
                      <div className="tools-empty">No plugins detected. Place .py plugins in user-data/plugins/</div>
                    ) : (
                      plugins.map((plugin) => (
                        <div key={plugin.id} className="tool-card">
                          <div className="tool-card-head">
                            <div>
                              <span className="tool-card-title">{plugin.name}</span>
                              <span className="tool-card-version">v{plugin.version}</span>
                            </div>
                            <span className="tool-card-id">{plugin.id}</span>
                          </div>
                          <p className="tool-card-desc">{plugin.description}</p>
                          {plugin.error && <div className="tool-card-error">Error: {plugin.error}</div>}
                          <div className="tool-functions">
                            {plugin.tools.map((fn) => (
                              <span
                                key={fn.name}
                                className="tool-fn-pill"
                                title={fn.description}
                              >
                                ⚙️ {fn.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="tools-actions-bar">
                    <p className="tools-intro">
                      Model Context Protocol (MCP) servers run locally over stdio. They are defined in <code>user-data/mcp_servers.json</code>.
                    </p>
                    <button
                      type="button"
                      className="action-btn"
                      disabled={reloadingTools}
                      onClick={handleRefreshMcp}
                    >
                      {reloadingTools ? "Refreshing…" : "↻ Refresh MCP"}
                    </button>
                  </div>

                  <div className="tools-list">
                    {mcpServers.length === 0 ? (
                      <div className="tools-empty">No MCP servers configured yet. Add one below!</div>
                    ) : (
                      mcpServers.map((srv) => (
                        <div key={srv.name} className="tool-card">
                          <div className="tool-card-head">
                            <div>
                              <span className="tool-card-title">{srv.name}</span>
                              <span className={`status-dot ${srv.running ? "online" : "offline"}`} style={{ display: "inline-block", verticalAlign: "middle", marginLeft: "0.4rem" }} />
                            </div>
                            <button
                              type="button"
                              className="danger-btn-sm"
                              onClick={() => handleDeleteMcp(srv.name)}
                            >
                              Delete
                            </button>
                          </div>
                          <div className="tool-command-preview">
                            <code>{srv.url || `${srv.command || ""} ${(srv.args || []).join(" ")}`}</code>
                          </div>
                          {srv.error && <div className="tool-card-error">Error: {srv.error}</div>}
                          <div className="tool-functions">
                            {srv.tools.length === 0 ? (
                              <span className="tool-fn-empty">{srv.running ? "No tools exported" : "Offline"}</span>
                            ) : (
                              srv.tools.map((fn) => (
                                <span
                                  key={fn.name}
                                  className="tool-fn-pill"
                                  title={fn.description}
                                >
                                  🔌 {fn.name}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="mcp-add-section">
                    <h3>Add MCP Server</h3>
                    <form className="mcp-add-form" onSubmit={handleAddMcp}>
                      {mcpFormError && <div className="tool-card-error">{mcpFormError}</div>}
                      <input
                        placeholder="Server Name (e.g. filesystem)"
                        value={newMcpName}
                        onChange={(e) => setNewMcpName(e.target.value)}
                      />
                      <input
                        placeholder="Command (e.g. npx, python3) or URL (e.g. https://...)"
                        value={newMcpCmd}
                        onChange={(e) => setNewMcpCmd(e.target.value)}
                      />
                      <input
                        placeholder="Arguments (e.g. -y @modelcontextprotocol/server-filesystem /tmp)"
                        value={newMcpArgs}
                        onChange={(e) => setNewMcpArgs(e.target.value)}
                      />
                      <button type="submit" className="action-btn">
                        + Add MCP Server
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>

            <div className="modal-actions" style={{ marginTop: "1rem" }}>
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowToolsModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
