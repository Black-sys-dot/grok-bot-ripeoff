import { FormEvent, useState } from "react";
import { Bot, Schedule } from "./api";
import { clock, day, errorMessage, timing } from "./format";
import { ErrorNote, Icon } from "./ui";

type Props = {
  bot: Bot;
  schedules: Schedule[];
  change: (method: string, path: string, body?: unknown) => Promise<void>;
  attempt: (work: () => Promise<unknown>) => Promise<boolean>;
};

function next(s: Schedule) {
  const at = s.next_run * 1000;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const name = new Date(at).toDateString() === tomorrow.toDateString() ? "tomorrow" : day(at) === "Today" ? "today" : day(at);
  return `Next: ${name}, ${clock(at)}`;
}

export function Schedules({ bot, schedules, change, attempt }: Props) {
  const [task, setTask] = useState("");
  const [kind, setKind] = useState<"daily" | "minutes" | "hours">("daily");
  const [time, setTime] = useState("09:00");
  const [amount, setAmount] = useState("1");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const every = Number(amount) * (kind === "hours" ? 60 : 1);
      await change("POST", "schedules", {
        bot_id: bot.id,
        task: task.trim(),
        ...(kind === "daily" ? { daily_at: time } : { every_minutes: every }),
      });
      setTask("");
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <div className="pane-scroll">
      <p className="hint">{bot.name} does these on the server, even when this app is closed.</p>
      {schedules.map((s) => (
        <div key={s.id} className={`card ${s.enabled ? "" : "off"}`}>
          <div className="card-head">
            <strong>{timing(s)}</strong>
            <button type="button" className="round-btn small" aria-label="Delete schedule" title="Delete" onClick={() => attempt(() => change("DELETE", `schedules/${s.id}`))}>
              <Icon name="trash" />
            </button>
            <input
              type="checkbox"
              className="switch"
              aria-label={`${timing(s)}: on`}
              checked={Boolean(s.enabled)}
              onChange={(e) => {
                const enabled = e.target.checked;
                void attempt(() => change("PUT", `schedules/${s.id}`, { enabled }));
              }}
            />
          </div>
          <p>{s.task}</p>
          <span className="hint">{s.enabled ? next(s) : "Off"}</span>
        </div>
      ))}
      <form className="card form" onSubmit={add}>
        <strong>New schedule</strong>
        <textarea value={task} maxLength={4000} onChange={(e) => setTask(e.target.value)} placeholder="What should it do?" aria-label="Task" rows={3} />
        <div className="inline-fields">
          <select
            value={kind}
            aria-label="How often"
            onChange={(e) => {
              const picked = e.target.value as typeof kind;
              setKind(picked);
              setAmount(picked === "minutes" ? "30" : "1");
            }}
          >
            <option value="daily">Every day at</option>
            <option value="hours">Every few hours</option>
            <option value="minutes">Every few minutes</option>
          </select>
          {kind === "daily" ? (
            <input type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} required />
          ) : (
            <input type="number" aria-label={kind} min={kind === "minutes" ? 15 : 1} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} required />
          )}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button type="submit" className="btn primary" disabled={busy || !task.trim()}>
          Add schedule
        </button>
      </form>
    </div>
  );
}
