import { FormEvent, useState } from "react";
import { Bot, Schedule } from "./api";

type Props = {
  bot: Bot;
  schedules: Schedule[];
  act: (method: string, path: string, body?: unknown) => Promise<boolean>;
};

function when(s: Schedule) {
  return s.daily_at ? `Every day at ${s.daily_at}` : `Every ${s.every_minutes} minutes`;
}

export function Schedules({ bot, schedules, act }: Props) {
  const [task, setTask] = useState("");
  const [kind, setKind] = useState<"daily" | "every">("daily");
  const [time, setTime] = useState("09:00");
  const [minutes, setMinutes] = useState(60);

  async function add(event: FormEvent) {
    event.preventDefault();
    const timing = kind === "daily" ? { daily_at: time } : { every_minutes: minutes };
    if (await act("POST", "schedules", { bot_id: bot.id, task: task.trim(), ...timing })) setTask("");
  }

  return (
    <div className="activity-log">
      <p className="tools-intro">{bot.name} does these on the server, even when this app is closed.</p>
      {schedules.map((s) => (
        <div key={s.id} className="tool-card">
          <div className="tool-card-head">
            <span className="tool-card-title">{when(s)}</span>
            <button type="button" className="danger-btn-sm" onClick={() => act("DELETE", `schedules/${s.id}`)}>
              Delete
            </button>
          </div>
          <p className="tool-card-desc">{s.task}</p>
          <label>
            <input
              type="checkbox"
              checked={Boolean(s.enabled)}
              onChange={(e) => act("PUT", `schedules/${s.id}`, { enabled: e.target.checked })}
            />{" "}
            {s.enabled ? `On. Next: ${new Date(s.next_run * 1000).toLocaleString()}` : "Off"}
          </label>
        </div>
      ))}
      <form className="mcp-add-form" onSubmit={add}>
        <textarea value={task} onChange={(e) => setTask(e.target.value)} placeholder="What should it do?" rows={3} />
        <select value={kind} onChange={(e) => setKind(e.target.value as "daily" | "every")}>
          <option value="daily">Every day at</option>
          <option value="every">Every … minutes</option>
        </select>
        {kind === "daily" ? (
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
        ) : (
          <input type="number" min={15} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} required />
        )}
        <button type="submit" className="action-btn" disabled={!task.trim()}>
          Add schedule
        </button>
      </form>
    </div>
  );
}
