// path-guard: the first write/edit to a path outside the project (cwd) is blocked with a hint; repeating the
// identical call goes through (so intentional edits elsewhere still work). Seen 2026-11-05: the model mangled an
// absolute path (prefixed ~/.pi/agent) and wrote a file into pi's own directory. /tmp is always allowed.
// Env: PATH_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolve, relative, isAbsolute } from "node:path";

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
  if (process.env.PATH_GUARD_DISABLE === "1") return;
  const confirmed = new Set<string>();
  pi.on("session_start", async () => confirmed.clear());
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const p = String(event.input?.path ?? ""); if (!p) return;
    const abs = resolve(ctx.cwd, p), rel = relative(ctx.cwd, abs);
    const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
    if (inside || abs.startsWith("/tmp/")) return;
    const key = `${event.toolName}|${abs}`;
    if (confirmed.has(key)) return;
    confirmed.add(key);
    LOG(pi, "path-guard", "block", { path: abs });
    return { block: true, reason: `${HT(ctx)} ${abs} is outside the project (${ctx.cwd}). If that path is intended, repeat the same call; otherwise use a path inside the project.` };
  });
}
