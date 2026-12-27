import { ActivityEntry, Bot, Message, Schedule } from "./api";

export const EGG_ID = "dr-egg";

export function clock(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** "Today", "Yesterday" or a date. */
export function day(ts: number) {
  const date = new Date(ts);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString([], { month: "short", day: "numeric", year });
}

/** Short enough for a row in the chat list. */
export function when(ts: number) {
  const name = day(ts);
  return name === "Today" ? clock(ts) : name;
}

export function preview(bot: Bot) {
  const last = bot.messages.findLast((message) => message.text.trim());
  if (!last) return "No messages yet";
  const text = last.text.replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim();
  return `${last.role === "user" ? "You: " : ""}${text}`.slice(0, 90);
}

/** The bot stopped at something only the user can do. */
export function needsUser(bot: Bot) {
  const last = bot.messages.at(-1);
  return Boolean(last?.handoff || last?.root?.state === "pending");
}

export function lastReplyAt(messages: Message[]) {
  return messages.findLast((message) => message.role === "assistant")?.at ?? 0;
}

const STEPS: Record<string, string> = {
  goto: "Opening a page",
  click: "Clicking",
  type: "Typing",
  press: "Pressing a key",
  scroll: "Scrolling",
  select: "Choosing an option",
  back: "Going back",
  wait: "Waiting for the page",
  download: "Downloading",
  download_file: "Downloading a file",
  run_command: "Running a command",
  list_files: "Looking at files",
  read_file: "Reading a file",
  show_on_screen: "Showing it on screen",
  thinking: "Thinking",
  schedule_task: "Setting up a schedule",
  list_schedules: "Checking schedules",
  cancel_schedule: "Deleting a schedule",
  list_bots: "Looking at your bots",
  create_bot: "Making a bot",
  delete_bot: "Deleting a bot",
  message_bot: "Messaging a bot",
};

/** Laptop tools arrive as plugin__files__read or mcp__github__search. */
export function stepName({ title }: ActivityEntry) {
  if (Object.hasOwn(STEPS, title)) return STEPS[title];
  const [kind, owner, ...tool] = title.split("__");
  if ((kind === "plugin" || kind === "mcp") && tool.length) return `${owner}: ${tool.join(" ").replace(/_/g, " ")}`;
  return title.replace(/_/g, " ");
}

export function timing(s: Schedule) {
  if (s.daily_at) return `Every day at ${s.daily_at}`;
  const minutes = s.every_minutes ?? 0;
  if (minutes % 60) return `Every ${minutes} minutes`;
  return minutes === 60 ? "Every hour" : `Every ${minutes / 60} hours`;
}

export const errorMessage = (err: unknown) => (err instanceof Error && err.message) || "That did not work.";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
