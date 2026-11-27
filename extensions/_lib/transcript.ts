// The session as a check may see it when it must not be talked into anything: the user's messages and the tool
// calls the assistant made, oldest first. No assistant prose and no tool results, so neither the assistant's own
// reasoning nor text from a fetched page or a file reaches the reader (Claude Code's auto-mode classifier reads the
// same two things). Used by pi-guard's auto mode (the guard-check card).
//   U: <user message>
//   T: <tool> <arguments, shortened>
// The text only grows at the end, so a side call that starts with it keeps its prompt cache. When it gets too long,
// tool lines are dropped from the front in whole blocks (the cut moves only when it has to); user lines stay.

const one = (s: unknown, max: number): string => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
const textOf = (m: any): string => typeof m?.content === "string" ? m.content
  : Array.isArray(m?.content) ? m.content.filter((p: any) => p?.type === "text").map((p: any) => p.text ?? "").join("\n") : "";

const USER_MAX = 500, ARG_MAX = 160, WRITE_MAX = 300, BLOCK = 20;

/** One line for a tool call: the command for shells, path + start of the text for write/edit, JSON otherwise. */
export function callLine(name: string, args: any): string {
  const a = args && typeof args === "object" ? args : {};
  if (typeof a.command === "string" && a.command.trim()) return `T: ${name} ${one(a.command, ARG_MAX)}`;
  if (name === "write" || name === "edit") {
    const body = a.content ?? a.newText ?? a.new_string ?? (Array.isArray(a.edits) ? a.edits.map((e: any) => e?.newText ?? e?.new_string ?? "").join(" ") : "");
    return `T: ${name} ${one(a.path, ARG_MAX)}${body ? `: ${one(body, WRITE_MAX)}` : ""}`;
  }
  let json = "";
  try { json = JSON.stringify(a); } catch {}
  return `T: ${name} ${one(json, ARG_MAX)}`;
}

/** All lines of the current branch, oldest first. */
export function transcriptLines(ctx: any): string[] {
  let entries: any[] = [];
  try { entries = ctx?.sessionManager?.getBranch?.() ?? []; } catch {}
  const out: string[] = [];
  for (const e of entries) {
    const m = e?.type === "message" ? e.message : undefined;
    if (!m) continue;
    if (m.role === "user") {
      const t = one(textOf(m), USER_MAX);
      if (t) out.push(`U: ${t}`);
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const p of m.content) if (p?.type === "toolCall" && p.name) out.push(callLine(String(p.name), p.arguments));
    }
  }
  return out;
}

/** The transcript as one text of at most about `budgetChars`. */
export function sessionTranscript(ctx: any, opts: { budgetChars?: number } = {}): string {
  const budget = opts.budgetChars ?? 6000;
  const lines = transcriptLines(ctx);
  const size = (ls: string[]) => ls.reduce((n, l) => n + l.length + 1, 0);
  if (size(lines) <= budget) return lines.join("\n");
  const tools = lines.map((l, i) => (l.startsWith("T: ") ? i : -1)).filter((i) => i >= 0);
  let drop = 0, kept = lines;
  while (drop < tools.length) {
    drop = Math.min(tools.length, drop + BLOCK);
    const gone = new Set(tools.slice(0, drop));
    kept = lines.filter((_l, i) => !gone.has(i));
    if (size(kept) <= budget) break;
  }
  return [`(${drop} earlier tool calls left out)`, ...kept].join("\n");
}
