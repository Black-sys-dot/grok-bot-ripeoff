import { COLORS, lookIndex } from "./characters";

export const EGG_ID = "dr-egg";

export const EGG_PROMPT =
  "I make bots from what you want, wire them together, and pass messages so they can work on this computer.";

const STRESS_NAMES = new Set(["Sys", "Research", "Files", "Forms", "Notes"]);

export type EggOp =
  | { op: "create"; name: string; prompt: string; look?: number }
  | { op: "message"; name?: string; id?: string; text: string }
  | { op: "delete"; name?: string; id?: string };

export function isEgg(id: string | undefined) {
  return id === EGG_ID;
}

export function eggDefaults() {
  return {
    id: EGG_ID,
    name: "Dr. Egg",
    prompt: EGG_PROMPT,
    color: COLORS[4],
    look: 4,
    pinned: true as const,
  };
}

export function dropStressBots<T extends { name: string }>(bots: T[]): T[] {
  const cleaned = bots.filter((bot) => !STRESS_NAMES.has(bot.name));
  return cleaned.length > 0 ? cleaned : bots;
}

export function ensureEgg<T extends { id: string; name: string; pinned?: boolean }>(
  bots: T[],
  create: () => T,
): T[] {
  const index = bots.findIndex((bot) => bot.id === EGG_ID || bot.name.trim().toLowerCase() === "dr. egg");
  if (index < 0) return [create(), ...bots];
  const current = bots[index];
  const egg = { ...current, id: EGG_ID, pinned: true };
  if (index === 0) return [egg, ...bots.slice(1)];
  return [egg, ...bots.slice(0, index), ...bots.slice(index + 1)];
}

export function eggPersona(bots: { id: string; name: string; prompt: string }[]): string {
  const others = bots.filter((bot) => bot.id !== EGG_ID);
  const build = (roster: string) =>
    `${EGG_PROMPT}

You are the bot-maker. Talk with Black normally too.

When he wants a new bot, create it. Write a short name and a tight prompt from his requirement. To change a bot, create it again with the same name. When he wants a bot removed, delete it. When he wants bots to work together or a bot to run now, message it with a clear task. Do not open the browser unless he asked for a web task.

Bots are managed only through bot-ops; never use notes or files as a bot registry. Put the ops in your final reply (the finish_task reply), as this XML. The app runs them and hides them:
<bot-ops>[{"op":"create","name":"Short name","prompt":"You ...","look":0},{"op":"message","name":"Short name","text":"Do ..."},{"op":"delete","name":"Short name"}]</bot-ops>
look is 0-5. Skip bot-ops when you are only chatting. Never say you created, deleted or messaged a bot unless you emit that op. Do not create or delete Dr. Egg.

Current bots:
${roster}`;
  const detailed =
    others.map((bot) => `- ${bot.name}: ${bot.prompt.replace(/\s+/g, " ").slice(0, 90)}`).join("\n") ||
    "(none yet)";
  let text = build(detailed);
  // Never silently drop bots from the roster: fall back to names only.
  if (text.length > 1900) text = build(others.map((bot) => `- ${bot.name}`).join("\n"));
  return text.length > 1900 ? text.slice(0, 1900) : text;
}

const OPS_BLOCK = /<bot-ops>([\s\S]*?)(?:<\/bot-ops>|$)/gi;
const LOOSE_OPS = /\[\s*\{\s*"op"\s*:\s*"(?:create|message|delete)"[\s\S]*?\}\s*\]/g;

/** Remove every bot-ops block from text, whether or not it parses. */
export function stripBotOps(text: string): string {
  return (text || "")
    .replace(OPS_BLOCK, "")
    .replace(/<\/?bot-ops>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseBotOps(reply: string): { clean: string; ops: EggOp[] } {
  const ops: EggOp[] = [];
  let clean = reply || "";

  // Tagged blocks are always hidden, even when malformed or unknown.
  for (const match of clean.matchAll(OPS_BLOCK)) ops.push(...readOps(match[1]));
  clean = stripBotOps(clean);

  // Fenced or bare JSON is only treated as ops when it actually parses as ops.
  for (const match of [...clean.matchAll(/```(?:bot-ops|json)?\s*([\s\S]*?)```/gi)]) {
    const parsed = readOps(match[1]);
    if (parsed.length) {
      ops.push(...parsed);
      clean = clean.replace(match[0], "");
    }
  }
  for (const match of [...clean.matchAll(LOOSE_OPS)]) {
    const parsed = readOps(match[0]);
    if (parsed.length) {
      ops.push(...parsed);
      clean = clean.replace(match[0], "");
    }
  }

  return { clean: clean.replace(/\n{3,}/g, "\n\n").trim(), ops: dedupeOps(ops) };
}

function dedupeOps(ops: EggOp[]): EggOp[] {
  const seen = new Set<string>();
  return ops.filter((op) => {
    const key = JSON.stringify(op).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readOps(raw: string): EggOp[] {
  try {
    const data = JSON.parse(raw.trim());
    const items = Array.isArray(data) ? data : [data];
    return items.flatMap((item): EggOp[] => {
      if (!item || typeof item !== "object") return [];
      const op = String(item.op || "").toLowerCase();
      const name = String(item.name || item.to || "").trim();
      const id = String(item.id || "").trim();
      if (op === "create") {
        const prompt = String(item.prompt || "").trim();
        if (!name || !prompt || name.toLowerCase() === "dr. egg") return [];
        const look = Number.isInteger(item.look) ? Number(item.look) : undefined;
        return [{ op: "create", name, prompt, look }];
      }
      if (op === "message") {
        const text = String(item.text || item.message || "").trim();
        if (!text || (!name && !id)) return [];
        return [{ op: "message", name: name || undefined, id: id || undefined, text }];
      }
      if (op === "delete" || op === "remove") {
        if (!name && !id) return [];
        return [{ op: "delete", name: name || undefined, id: id || undefined }];
      }
      return [];
    });
  } catch {
    return [];
  }
}

export function applyEggOps<
  T extends {
    id: string;
    name: string;
    prompt: string;
    color: string;
    look: number;
    pinned?: boolean;
    messages: unknown[];
    updatedAt: number;
  },
>(
  bots: T[],
  ops: EggOp[],
  uid: () => string,
): { bots: T[]; handoffs: { id: string; text: string }[]; deleted: string[] } {
  let list = [...bots];
  const handoffs: { id: string; text: string }[] = [];
  const deleted: string[] = [];
  const find = (op: { id?: string; name?: string }) =>
    list.find(
      (bot) =>
        bot.id !== EGG_ID &&
        ((op.id && bot.id === op.id) ||
          (op.name && bot.name.trim().toLowerCase() === op.name.trim().toLowerCase())),
    );

  for (const op of ops) {
    if (op.op === "create") {
      const look = lookIndex(op.look, list.length);
      const existing = list.find((bot) => bot.name.toLowerCase() === op.name.toLowerCase());
      if (existing) {
        list = list.map((bot) =>
          bot.id === existing.id
            ? { ...bot, prompt: op.prompt, look, color: COLORS[look], updatedAt: Date.now() }
            : bot,
        );
        continue;
      }
      const created = {
        id: uid(),
        name: op.name,
        prompt: op.prompt,
        color: COLORS[look],
        look,
        pinned: false,
        messages: [],
        updatedAt: Date.now(),
      } as unknown as T;
      const eggAt = list.findIndex((bot) => bot.id === EGG_ID);
      const at = eggAt < 0 ? 0 : eggAt + 1;
      list = [...list.slice(0, at), created, ...list.slice(at)];
    } else if (op.op === "delete") {
      const target = find(op);
      if (target) {
        list = list.filter((bot) => bot.id !== target.id);
        deleted.push(target.name);
      }
    } else {
      const target = find(op);
      if (target) handoffs.push({ id: target.id, text: op.text });
    }
  }

  // A bot deleted in this batch must not still receive queued messages.
  const alive = new Set(list.map((bot) => bot.id));
  return { bots: list, handoffs: handoffs.filter((h) => alive.has(h.id)), deleted };
}
