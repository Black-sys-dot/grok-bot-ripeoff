import { useEffect, useMemo, useRef } from "react";
import { ActivityEntry, Bot, ServerState } from "./api";
import { clock, day, stepName } from "./format";
import { LiveDesktop } from "./LiveDesktop";
import { Schedules } from "./Schedules";
import { Icon, Tabs } from "./ui";

export type Pane = "computer" | "activity" | "schedules";

type Props = {
  bot?: Bot;
  server: ServerState;
  shot?: string;
  pane: Pane;
  controlling: boolean;
  full: boolean;
  onPane: (pane: Pane) => void;
  onTakeOver: () => void;
  onRelease: () => void;
  onFull: (full: boolean) => void;
  onHide: () => void;
  change: (method: string, path: string, body?: unknown) => Promise<void>;
  attempt: (work: () => Promise<unknown>) => Promise<boolean>;
};

function Activity({ bot, server }: { bot: Bot; server: ServerState }) {
  const end = useRef<HTMLDivElement>(null);
  const running = server.running?.bot_id === bot.id ? server.running.activity : undefined;

  const groups = useMemo(() => {
    const done: { id: string; label: string; steps: ActivityEntry[] }[] = bot.messages
      .filter((m) => m.activity?.length)
      .map((m) => ({ id: m.id, label: `${day(m.at)}, ${clock(m.at)}`, steps: m.activity! }));
    return running ? [...done, { id: "now", label: "Now", steps: running }] : done;
  }, [bot.messages, running]);

  const count = running?.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [groups.length, count]);

  if (!groups.length) return <p className="empty">What {bot.name} does, step by step, shows up here.</p>;
  return (
    <div className="pane-scroll">
      {groups.map((group) => (
        <section key={group.id} className="log-group">
          <h3>{group.label}</h3>
          {group.steps.map((entry, index) => (
            <details key={index} className={`log-row ${entry.kind}`}>
              <summary>
                <span className="log-title">{stepName(entry)}</span>
                <span className="log-detail">{entry.detail}</span>
              </summary>
              <pre>{entry.detail || "No details."}</pre>
            </details>
          ))}
          {group.id === "now" && !group.steps.length && <p className="hint">Getting started…</p>}
        </section>
      ))}
      <div ref={end} />
    </div>
  );
}

export function ComputerPane(props: Props) {
  const { bot, server, pane, controlling, full } = props;
  const schedules = server.schedules.filter((s) => s.bot_id === bot?.id);

  return (
    <aside className="computer-pane panel">
      <div className="pane-head">
        <Tabs
          value={pane}
          onChange={props.onPane}
          options={[
            { id: "computer", label: "Computer" },
            { id: "activity", label: "Activity" },
            { id: "schedules", label: "Schedules", count: schedules.length },
          ]}
        />
        <button type="button" className="round-btn narrow-only" aria-label="Hide this panel" title="Hide" onClick={props.onHide}>
          <Icon name="close" />
        </button>
      </div>

      {pane === "computer" && (
        <>
          <div className="computer-toolbar">
            <button type="button" className={controlling ? "btn" : "btn primary"} onClick={controlling ? props.onRelease : props.onTakeOver}>
              {controlling ? "Release" : "Take control"}
            </button>
            <span className="hint">{controlling ? "You have the mouse and keyboard" : "All your bots share this screen"}</span>
            <button
              type="button"
              className="round-btn"
              aria-label={full ? "Leave full window" : "Fill the window"}
              title={full ? "Leave full window (Esc)" : "Fill the window"}
              onClick={() => props.onFull(!full)}
            >
              <Icon name={full ? "shrink" : "expand"} />
            </button>
          </div>
          <div className="screen-frame">
            {controlling ? (
              <LiveDesktop />
            ) : props.shot ? (
              <img src={props.shot} alt="The bots’ screen after their last step" />
            ) : (
              <p className="empty">The screen shows up here when a bot uses it. Take control to use it yourself.</p>
            )}
          </div>
          {server.screen.url && !controlling && (
            <div className="url-bar" title={server.screen.url}>
              {server.screen.url}
            </div>
          )}
        </>
      )}
      {pane === "activity" && bot && <Activity key={bot.id} bot={bot} server={server} />}
      {pane === "schedules" && bot && (
        <Schedules key={bot.id} bot={bot} schedules={schedules} change={props.change} attempt={props.attempt} />
      )}
    </aside>
  );
}
