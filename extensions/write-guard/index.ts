// write-guard: `write` over an EXISTING file that was not read (or written/edited) in this session is blocked once
// per path, like Claude Code's "File must be read first". Edits don't need it: pi's edit only applies when oldText
// matches the file exactly. Writing new files is never blocked. Env: WRITE_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { CONTEXT_LOST, HT, LOG, normPath } from "../_lib/harness.ts";

const abs = normPath;   // pi's path rules (@, ~)

export default function (pi: ExtensionAPI) {
  if (process.env.WRITE_GUARD_DISABLE === "1") return;
  const known = new Set<string>(), warned = new Set<string>();
  pi.on("session_start", async () => { known.clear(); warned.clear(); });
  // the model no longer has these files' contents (stubbed read output / compaction): check full writes again
  pi.events.on(CONTEXT_LOST, (d: any) => {
    if (d?.paths === "all") known.clear();
    else for (const p of d?.paths ?? []) known.delete(abs(d.cwd ?? "", p));
  });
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
