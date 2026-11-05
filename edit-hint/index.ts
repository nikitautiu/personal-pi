// edit-hint: when an edit fails with "Could not find ...", append the closest matching lines (with numbers)
// so the model can fix oldText without re-reading the file. Env: EDIT_HINT_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
// character-bigram Dice similarity (0..1), for "almost the same line" matches
function dice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bg = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const A = bg(a), B = bg(b); let inter = 0;
  for (const [k, n] of A) inter += Math.min(n, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.EDIT_HINT_DISABLE === "1") return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "edit" || !event.isError) return;
    const text = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
    if (!/Could not find/.test(text)) return;
    let file: string[];
    try { file = (await readFile(resolve(ctx.cwd, event.input.path), "utf8")).split("\n"); } catch { return; }
    const hints: string[] = [];
    for (const e of (event.input.edits ?? []).slice(0, 3)) {
      const want = String(e.oldText ?? "").split("\n").map(norm).filter((l: string) => l.length > 3);
      if (!want.length) continue;
      // score each start line by how many of the wanted lines match (normalized) in order
      // score each start line: sum of per-line similarity of the wanted block placed there
      let best = -1, bestScore = 0;
      for (let i = 0; i < file.length; i++) {
        let s = 0;
        for (let j = 0; j < want.length && i + j < file.length; j++) s += dice(norm(file[i + j]), want[j]);
        if (s > bestScore) { bestScore = s; best = i; }
      }
      if (best < 0 || bestScore / want.length < 0.5) continue;
      const a = Math.max(0, best - 1), b = Math.min(file.length, best + want.length + 1);
      hints.push(file.slice(a, b).map((l, k) => `${a + k + 1}: ${l}`).join("\n"));
    }
    if (!hints.length) return;
    const note = `${HT(ctx)} closest lines in ${event.input.path} (copy oldText from these exactly):\n` + hints.join("\n---\n");
    LOG(pi, "edit-hint", "hint", { path: event.input?.path });
    return { content: [...(event.content ?? []), { type: "text", text: note }] };
  });
}
