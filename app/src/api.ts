export type PluginTool = {
  name: string;
  description: string;
};

export type PluginInfo = {
  id: string;
  name: string;
  description: string;
  version: string;
  file: string;
  error?: string;
  tools: PluginTool[];
};

export type MCPTool = {
  name: string;
  description: string;
};

export type MCPServerInfo = {
  name: string;
  type?: "stdio" | "http";
  url?: string;
  command?: string;
  args?: string[];
  running: boolean;
  tools_count: number;
  tools: MCPTool[];
  error?: string;
};

export type ActivityEntry = { step: number; kind: string; title: string; detail: string };

export type RootApproval = { id: string; command: string; reason: string; state: "pending" | "approved" | "denied" };

export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  activity?: ActivityEntry[];
  failed?: boolean;
  scheduled?: boolean;
  /** Sent or written by the user's own AI agent, over MCP. */
  agent?: boolean;
  root?: RootApproval;
  handoff?: boolean;
};

export type Bot = {
  id: string;
  name: string;
  prompt: string;
  look: number;
  pinned: boolean;
  messages: Message[];
  updatedAt: number;
};

export type Schedule = {
  id: string;
  bot_id: string;
  task: string;
  every_minutes: number | null;
  daily_at: string | null;
  enabled: number;
  next_run: number;
};

/** Only `rev` is sent when nothing changed since the last one. */
export type ServerState = {
  rev: number;
  bots: Bot[];
  running: { bot_id: string; activity: ActivityEntry[] } | null;
  queued: string[];
  schedules: Schedule[];
  screen: { rev: number; url: string };
  laptop_tools: number;
};

/** FastAPI errors arrive as {"detail": ...}; show the message, not the JSON. */
async function errorText(r: Response): Promise<string> {
  const body = await r.text();
  try {
    const { detail } = JSON.parse(body);
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) return detail.map((item) => item.msg).join("; ");
  } catch {
    /* not JSON */
  }
  return body || r.statusText;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}

/** The server that runs the bots. */
export const api = <T = unknown>(method: string, path: string, body?: unknown) =>
  call<T>(method, `/api/server/${path}`, body);

export const decideRoot = ({ id, command }: RootApproval, allow: boolean) =>
  call("POST", "/api/root/decide", { id, command, allow });

/** Settings of the app on this machine. */
export type LocalSettings = {
  computer: string;
  laptop_tools: boolean;
  install: { state: "idle" | "running" | "done" | "failed"; log: string[] };
};

export const fetchSettings = () => call<LocalSettings>("GET", "/api/settings");
export const saveSettings = (body: { computer?: string; laptop_tools?: boolean }) =>
  call<LocalSettings>("PUT", "/api/settings", body);
export const installServer = () => call<LocalSettings["install"]>("POST", "/api/computer/install");

export async function fetchPlugins(): Promise<PluginInfo[]> {
  const r = await fetch("/api/plugins");
  if (!r.ok) return [];
  return r.json();
}

export async function reloadPlugins(): Promise<PluginInfo[]> {
  const r = await fetch("/api/plugins/reload", { method: "POST" });
  if (!r.ok) return [];
  return r.json();
}

export async function fetchMCPServers(): Promise<MCPServerInfo[]> {
  const r = await fetch("/api/mcp");
  if (!r.ok) return [];
  return r.json();
}

export async function refreshMCPServers(): Promise<MCPServerInfo[]> {
  const r = await fetch("/api/mcp/refresh", { method: "POST" });
  if (!r.ok) return [];
  return r.json();
}

export async function addMCPServer(
  name: string,
  config: Record<string, unknown>,
): Promise<MCPServerInfo[]> {
  const r = await fetch("/api/mcp/server", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, config }),
  });
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}

export async function deleteMCPServer(name: string): Promise<MCPServerInfo[]> {
  const r = await fetch(`/api/mcp/server/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (!r.ok) throw new Error(await errorText(r));
  return r.json();
}
