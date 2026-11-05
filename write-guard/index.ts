// write-guard: `write` over an EXISTING file that was not read (or written/edited) in this session is blocked once
// per path, like Claude Code's "File must be read first". Edits don't need it: pi's edit only applies when oldText
// matches the file exactly. Writing new files is never blocked. Env: WRITE_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

const abs = (cwd: string, p: string) => resolve(cwd, p.replace(/^~(?=\/|$)/, homedir()));

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.WRITE_GUARD_DISABLE === "1") return;
  const known = new Set<string>(), warned = new Set<string>();
  pi.on("session_start", async () => { known.clear(); warned.clear(); });
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.isError || !["read", "write", "edit"].includes(event.toolName)) return;
    const p = String(event.input?.path ?? ""); if (p) known.add(abs(ctx.cwd, p));
  });
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "write") return;
    const p = String(event.input?.path ?? ""); if (!p) return;
    const a = abs(ctx.cwd, p);
    if (known.has(a) || warned.has(a)) return;
    let isFile = false; try { isFile = existsSync(a) && statSync(a).isFile(); } catch {}
    if (!isFile) return;
    warned.add(a);
    LOG(pi, "write-guard", "block", { path: p });
    return { block: true, reason: `${HT(ctx)} ${p} already exists and you haven't read it this session; write would replace all of it. Read it first (a short range is enough), or use edit for a partial change. If replacing it unread is intended, repeat the same call.` };
  });
}
