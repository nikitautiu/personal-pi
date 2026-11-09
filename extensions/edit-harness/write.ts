// edit-harness / write (was write-guard): `write` over an EXISTING file that was not read (or written/edited) in this session is blocked once
// per path, like Claude Code's "File must be read first". Edits don't need it: pi's edit only applies when oldText
// matches the file exactly. Writing new files is never blocked.
// Also blocked once: a write over an existing file of more than BIG lines, read or not (rules: never rewrite a file
// > 200 lines; edit keeps the rest intact). One block per path, whatever the reasons; the repeat passes.
// Env: WRITE_GUARD_BIG (200), EDIT_WRITE_DISABLE=1 (alias WRITE_GUARD_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { CONTEXT_LOST, HT, LOG, normPath, disabled } from "../_lib/harness.ts";

const abs = normPath;   // pi's path rules (@, ~)
const BIG = Number(process.env.WRITE_GUARD_BIG ?? 200);

export default function (pi: ExtensionAPI) {
  if (disabled("EDIT_WRITE", "WRITE_GUARD")) return;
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
    if (warned.has(a)) return;
    let isFile = false; try { isFile = existsSync(a) && statSync(a).isFile(); } catch {}
    if (!isFile) return;
    let lines = 0; try { lines = readFileSync(a, "utf8").split("\n").length; } catch {}
    const unread = !known.has(a), big = lines > BIG;
    if (!unread && !big) return;
    warned.add(a);
    LOG(pi, "edit-harness", "write-block", { path: p, unread, lines });
    const why = unread && big ? `already exists (${lines} lines) and you haven't read it this session`
      : unread ? "already exists and you haven't read it this session" : `has ${lines} lines`;
    const fix = unread && !big ? "Read it first (a short range is enough), or use edit for a partial change."
      : "Use edit for the parts that change; it keeps the rest intact.";
    return { block: true, reason: `${HT(ctx)} ${p} ${why}; write would replace all of it. ${fix} If replacing the ` +
      `whole file is intended, repeat the same call.` };
  });
}
