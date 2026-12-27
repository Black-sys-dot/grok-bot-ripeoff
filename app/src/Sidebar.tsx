import { MouseEvent, RefObject, useMemo, useState } from "react";
import { Bot, ServerState } from "./api";
import { Character } from "./characters";
import { needsUser, preview, when } from "./format";
import { Theme } from "./theme";
import { Icon } from "./ui";

type Props = {
  server: ServerState;
  activeId?: string;
  unread: (bot: Bot) => boolean;
  online: boolean | null;
  linkNote: string;
  host: string;
  theme: Theme;
  searchRef: RefObject<HTMLInputElement | null>;
  onOpen: (id: string) => void;
  onMenu: (event: MouseEvent, bot: Bot) => void;
  onNew: () => void;
  onTheme: () => void;
  onSettings: () => void;
  onTools: () => void;
};

export function Sidebar(props: Props) {
  const { server, activeId, online, searchRef } = props;
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return server.bots
      .filter((bot) => !needle || [bot.name, bot.prompt, ...bot.messages.map((m) => m.text)].some((t) => t.toLowerCase().includes(needle)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [server.bots, query]);

  function status(bot: Bot) {
    if (server.running?.bot_id === bot.id) return <span className="bot-preview working">Working…</span>;
    if (server.queued.includes(bot.id)) return <span className="bot-preview">Waiting for its turn…</span>;
    return <span className="bot-preview">{preview(bot)}</span>;
  }

  return (
    <aside className="sidebar panel">
      <header className="list-head">
        <h1>Chats</h1>
        <button
          type="button"
          className="round-btn"
          aria-label={props.theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={props.theme === "dark" ? "Light mode" : "Dark mode"}
          onClick={props.onTheme}
        >
          <Icon name={props.theme === "dark" ? "sun" : "moon"} />
        </button>
        <button
          type="button"
          className="round-btn primary"
          aria-label="New bot"
          title="New bot (Ctrl+N)"
          disabled={!online}
          onClick={props.onNew}
        >
          <Icon name="plus" />
        </button>
      </header>

      <label className="search">
        <Icon name="search" />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
            if (event.key === "Enter" && shown[0]) props.onOpen(shown[0].id);
          }}
          placeholder="Search"
          aria-label="Search bots and messages"
        />
        {query ? (
          <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
            <Icon name="close" />
          </button>
        ) : (
          <kbd>Ctrl K</kbd>
        )}
      </label>

      <nav className="roster" aria-label="Bots">
        {shown.map((bot) => (
          <button
            key={bot.id}
            type="button"
            className="bot-row"
            aria-current={bot.id === activeId}
            onClick={() => props.onOpen(bot.id)}
            onContextMenu={(event) => props.onMenu(event, bot)}
          >
            <Character look={bot.look} size="row" working={server.running?.bot_id === bot.id} />
            <span className="bot-meta">
              <span className="bot-line">
                <span className="bot-name">{bot.name}</span>
                {bot.pinned && <Icon name="pin" />}
                <span className="bot-time">{when(bot.updatedAt)}</span>
              </span>
              <span className="bot-line">
                {status(bot)}
                {needsUser(bot) ? (
                  <span className="needs-you">Needs you</span>
                ) : (
                  props.unread(bot) && <span className="unread" role="img" aria-label="New reply" />
                )}
              </span>
            </span>
          </button>
        ))}
        {shown.length === 0 && query && <p className="empty">Nothing matches “{query}”.</p>}
      </nav>

      <footer className="connection">
        <span className={`dot ${online ? "on" : online === null ? "wait" : ""}`} />
        <div className="conn-text">
          <strong>{online ? "Connected" : online === null ? "Connecting…" : "Not connected"}</strong>
          <span title={online === false ? props.linkNote : undefined}>
            {props.host === "local" ? "This computer" : props.host || "Not set up yet"}
          </span>
        </div>
        <button type="button" className="round-btn" aria-label="Plugins and MCP servers" title="Plugins and MCP servers" onClick={props.onTools}>
          <Icon name="tools" />
        </button>
        <button type="button" className="round-btn" aria-label="Settings" title="Settings" onClick={props.onSettings}>
          <Icon name="settings" />
        </button>
      </footer>
    </aside>
  );
}
