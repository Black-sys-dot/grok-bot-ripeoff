import { KeyboardEvent as ReactKeyboardEvent, MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { Bot, Message, ServerState, api, decideRoot, fetchSettings } from "./api";
import { BotEditor, Draft } from "./BotEditor";
import { LOOKS } from "./characters";
import { ComputerPane, Pane } from "./ComputerPane";
import { EGG_ID, errorMessage, lastReplyAt } from "./format";
import { Setup } from "./Setup";
import { Sidebar } from "./Sidebar";
import { Theme, applyTheme, currentTheme } from "./theme";
import { Thread } from "./Thread";
import { Tools } from "./Tools";
import { Confirm, Icon, Question } from "./ui";

const EMPTY: ServerState = {
  rev: 0,
  bots: [],
  running: null,
  queued: [],
  schedules: [],
  screen: { rev: 0, url: "" },
  laptop_tools: 0,
};

const SEEN_KEY = "grok-ripeoff-seen";
/** The newest reply read in each chat, by the server's clock. `start` covers chats from before this was tracked. */
type Seen = Record<string, number>;

function loadSeen(): Seen {
  try {
    const saved = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null");
    if (saved && typeof saved === "object") return saved;
  } catch {
    /* start over */
  }
  return {};
}

export default function App() {
  const [server, setServer] = useState<ServerState>(EMPTY);
  const [online, setOnline] = useState<boolean | null>(null);
  const [linkNote, setLinkNote] = useState("");
  const [host, setHost] = useState("");
  const [shot, setShot] = useState<string>();

  const [activeId, setActiveId] = useState(EGG_ID);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<{ bot: string; text: string } | null>(null);
  const [deciding, setDeciding] = useState(false);
  const [seen, setSeen] = useState(loadSeen);

  const [pane, setPane] = useState<Pane>("computer");
  const [controlling, setControlling] = useState(false);
  const [full, setFull] = useState(false);
  const [drawer, setDrawer] = useState(false); // the computer panel, on narrow windows

  const [theme, setTheme] = useState<Theme>(currentTheme);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);

  const search = useRef<HTMLInputElement>(null);
  const rev = useRef(0);
  const asked = useRef(0);
  const applied = useRef(0);
  const offeredSetup = useRef(false);

  const { bots } = server;
  const active = bots.find((bot) => bot.id === activeId) ?? bots[0];

  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await api<ServerState>("GET", `state?rev=${rev.current}`);
      if (turn < applied.current) return; // a newer answer is already on screen
      applied.current = turn;
      setOnline(true);
      if (next.bots) {
        rev.current = next.rev;
        setServer(next);
      }
    } catch (err) {
      setOnline(false);
      setLinkNote(err instanceof Error ? err.message : "The server is unreachable.");
      const settings = await fetchSettings().catch(() => null);
      if (!settings) return; // the app itself is still starting
      setHost(settings.computer);
      if (!settings.computer && !offeredSetup.current) {
        offeredSetup.current = true;
        setShowSetup(true);
      }
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      clearTimeout(timer);
      await refresh();
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(tick, document.hidden ? 10_000 : 1500);
    }
    const onShow = () => {
      if (!document.hidden) void tick();
    };
    void tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [refresh]);

  useEffect(() => {
    fetchSettings()
      .then((s) => setHost(s.computer))
      .catch(() => undefined);
  }, [online, showSetup]);

  useEffect(() => {
    if (!server.screen.rev) return;
    let old = false;
    api<{ png: string }>("GET", "screen")
      .then((s) => !old && s.png && setShot(`data:image/png;base64,${s.png}`))
      .catch(() => undefined);
    return () => {
      old = true;
    };
  }, [server.screen.rev]);

  useEffect(() => {
    if (bots.length) setSeen((s) => (s.start === undefined ? { ...s, start: Math.max(...bots.map((b) => lastReplyAt(b.messages))) } : s));
  }, [bots]);

  // The open chat counts as read while the window has focus.
  const newest = active ? lastReplyAt(active.messages) : 0;
  const readId = active?.id;
  useEffect(() => {
    if (!readId) return;
    const mark = () => {
      if (document.hasFocus()) setSeen((s) => ((s[readId] ?? s.start ?? 0) >= newest ? s : { ...s, [readId]: newest }));
    };
    mark();
    window.addEventListener("focus", mark);
    return () => window.removeEventListener("focus", mark);
  }, [readId, newest]);

  useEffect(() => {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch {
      /* storage can be unavailable */
    }
  }, [seen]);

  const unread = (bot: Bot) => lastReplyAt(bot.messages) > (seen[bot.id] ?? seen.start ?? Infinity);
  const unreadCount = bots.filter(unread).length;
  useEffect(() => {
    document.title = unreadCount ? `(${unreadCount}) Grok Ripeoff` : "Grok Ripeoff";
  }, [unreadCount]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.bad ? 7000 : 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  /** Change something on the server, then show the result. */
  const change = useCallback(
    async (method: string, path: string, body?: unknown) => {
      await api(method, path, body);
      await refresh();
    },
    [refresh],
  );

  /** Run something; if it fails, say why. */
  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    try {
      await work();
      return true;
    } catch (err) {
      setToast({ text: errorMessage(err), bad: true });
      return false;
    }
  }, []);

  const newBot = useCallback(() => setEditing({ name: "", prompt: "", look: bots.length % LOOKS.length }), [bots.length]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const key = event.key.toLowerCase();
      const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
      if (event.key === "Escape") {
        if (menu) setMenu(null);
        else if (full) setFull(false);
        else setDrawer(false);
      } else if (ctrl && key === "k") {
        event.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (ctrl && key === "n" && online) {
        event.preventDefault();
        newBot();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, full, online, newBot]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  function openPane(next: Pane) {
    setPane(next);
    setDrawer(true);
  }

  function takeOver() {
    openPane("computer");
    setControlling(true);
    api("POST", "desktop/show").catch(() => undefined);
  }

  function release() {
    setControlling(false);
    setFull(false);
  }

  async function send() {
    const text = active ? (drafts[active.id] ?? "").trim() : "";
    if (!active || !text || pending || !online) return;
    const { id } = active;
    setPending({ bot: id, text });
    setDrafts((d) => ({ ...d, [id]: "" }));
    const sent = await attempt(() => api("POST", `bots/${id}/messages`, { text }));
    // Keep the words if they did not arrive, along with anything typed since.
    if (sent) await refresh();
    else setDrafts((d) => ({ ...d, [id]: [text, d[id]].filter(Boolean).join("\n") }));
    setPending(null);
  }

  async function decide(message: Message, allow: boolean) {
    const { root } = message;
    if (!root) return;
    setDeciding(true);
    await attempt(() => decideRoot(root, allow));
    await refresh();
    setDeciding(false);
  }

  async function handoffDone(bot: Bot, message: Message) {
    release();
    setDeciding(true);
    await attempt(async () => {
      await api("POST", `messages/${message.id}/settle`);
      await change("POST", `bots/${bot.id}/messages`, { text: "I'm done. Continue where you left off." });
    });
    setDeciding(false);
  }

  const save = ({ id, ...bot }: Draft) =>
    change(id ? "PUT" : "POST", id ? `bots/${id}` : "bots", { ...bot, pinned: bots.find((b) => b.id === id)?.pinned ?? false });

  function openMenu(event: MouseEvent, bot: Bot) {
    event.preventDefault();
    event.stopPropagation();
    // A keyboard press has no pointer position, so open next to the button.
    const box = event.currentTarget.getBoundingClientRect();
    const [x, y] = event.clientX || event.clientY ? [event.clientX, event.clientY] : [box.left, box.bottom];
    setMenu({ id: bot.id, x: Math.min(x, window.innerWidth - 200), y: Math.min(y, window.innerHeight - 190) });
  }

  function onMenuKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + move + items.length) % items.length]?.focus();
  }

  function toggleTheme() {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next, true);
  }

  const target = bots.find((bot) => bot.id === menu?.id);
  const edit = (bot: Bot) => setEditing({ id: bot.id, name: bot.name, prompt: bot.prompt, look: bot.look });
  const shell = ["shell", full && pane === "computer" ? "full" : controlling ? "live" : "", drawer ? "drawer" : ""].join(" ");

  return (
    <div className={shell}>
      <Sidebar
        server={server}
        activeId={active?.id}
        unread={unread}
        online={online}
        linkNote={linkNote}
        host={host}
        theme={theme}
        searchRef={search}
        onOpen={setActiveId}
        onMenu={openMenu}
        onNew={newBot}
        onTheme={toggleTheme}
        onSettings={() => setShowSetup(true)}
        onTools={() => setShowTools(true)}
      />

      <main className="thread panel">
        {active ? (
          <Thread
            key={active.id}
            bot={active}
            server={server}
            online={online}
            linkNote={linkNote}
            draft={drafts[active.id] ?? ""}
            pending={pending?.bot === active.id ? pending.text : ""}
            sending={Boolean(pending) || deciding}
            onDraft={(text) => setDrafts((d) => ({ ...d, [active.id]: text }))}
            onSend={send}
            onStop={() => attempt(() => change("POST", `bots/${active.id}/stop`))}
            onRoot={decide}
            onTakeOver={takeOver}
            onHandoffDone={(message) => handoffDone(active, message)}
            onActivity={() => openPane("activity")}
            onScreen={() => setDrawer(true)}
            onEdit={() => edit(active)}
            onMenu={openMenu}
          />
        ) : (
          <div className="hero">
            <h2>{online === false ? "Not connected" : "Connecting…"}</h2>
            <p>{online === false ? linkNote : "Getting your chats from the server."}</p>
            {online === false && (
              <button type="button" className="btn primary" onClick={() => setShowSetup(true)}>
                Open settings
              </button>
            )}
          </div>
        )}
      </main>

      <div className="scrim" onClick={() => setDrawer(false)} />
      <ComputerPane
        bot={active}
        server={server}
        shot={shot}
        pane={pane}
        controlling={controlling}
        full={full}
        onPane={setPane}
        onTakeOver={takeOver}
        onRelease={release}
        onFull={setFull}
        onHide={() => setDrawer(false)}
        change={change}
        attempt={attempt}
      />

      {menu && target && (
        <div className="menu" role="menu" style={{ left: menu.x, top: menu.y }} onKeyDown={onMenuKey} onContextMenu={(event) => event.preventDefault()}>
          <button type="button" role="menuitem" autoFocus onClick={() => edit(target)}>
            <Icon name="edit" /> Edit
          </button>
          {target.id !== EGG_ID && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const { name, prompt, look, pinned } = target;
                void attempt(() => change("PUT", `bots/${target.id}`, { name, prompt, look, pinned: !pinned }));
              }}
            >
              <Icon name="pin" /> {target.pinned ? "Unpin" : "Pin"}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={!target.messages.length}
            onClick={() =>
              setQuestion({
                title: "Clear this chat?",
                text: `Every message with ${target.name} is deleted for good, and anything it is doing stops.`,
                yes: "Clear chat",
                danger: true,
                run: () => change("DELETE", `bots/${target.id}/messages`),
              })
            }
          >
            <Icon name="erase" /> Clear chat
          </button>
          {target.id !== EGG_ID && (
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={() =>
                setQuestion({
                  title: `Delete ${target.name}?`,
                  text: "Its chat and schedules are deleted for good. Files it saved on the computer stay.",
                  yes: "Delete bot",
                  danger: true,
                  run: () => change("DELETE", `bots/${target.id}`),
                })
              }
            >
              <Icon name="trash" /> Delete bot
            </button>
          )}
        </div>
      )}

      {editing && <BotEditor initial={editing} onSave={save} onClose={() => setEditing(null)} />}
      {showTools && (
        <Tools
          onClose={() => setShowTools(false)}
          onSettings={() => {
            setShowTools(false);
            setShowSetup(true);
          }}
        />
      )}
      {showSetup && <Setup connected={online === true} onClose={() => setShowSetup(false)} onSaved={() => setToast({ text: "Settings saved.", bad: false })} />}
      {question && <Confirm question={question} onClose={() => setQuestion(null)} />}
      {toast && (
        <div className={toast.bad ? "toast bad" : "toast"} role={toast.bad ? "alert" : "status"}>
          {toast.text}
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)}>
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}
