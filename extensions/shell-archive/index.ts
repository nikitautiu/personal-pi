// shell-archive: keeps pi-interactive-shell's saved terminal output for later review (improvement loop).
// pi-interactive-shell writes a finished dispatch/monitor session's full output, and transfer snapshots, to
// <agent dir>/cache/interactive-shell/{session,snapshot}-*.log, and deletes logs older than 24 h on its next write
// (not configurable). This copies each new log, gzipped (mode 600), to <agent dir>/shell-logs/<YYYY-MM-DD>/ - next to
// the sessions - and writes a harness-log entry (file, bytes) in the pi session that was active, so sessionstats and
// reviews can find it. Sweeps on session start, after each interactive_shell result, when the agent settles and at
// shutdown. Retention: SHELL_ARCHIVE_DAYS (30) and SHELL_ARCHIVE_MAX_MB (500) total, oldest first.
// Env: SHELL_ARCHIVE_SRC, SHELL_ARCHIVE_DIR, SHELL_ARCHIVE_DAYS, SHELL_ARCHIVE_MAX_MB, SHELL_ARCHIVE_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { LOG } from "../_lib/harness.ts";

const agentDir = () => process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
const src = () => process.env.SHELL_ARCHIVE_SRC ?? join(agentDir(), "cache", "interactive-shell");
const dst = () => process.env.SHELL_ARCHIVE_DIR ?? join(agentDir(), "shell-logs");
const DAYS = Number(process.env.SHELL_ARCHIVE_DAYS ?? 30);
const MAX_BYTES = Number(process.env.SHELL_ARCHIVE_MAX_MB ?? 500) * 1024 * 1024;
const NAME = /^(session|snapshot)-.*\.log$/;

/** Copy new logs into the archive; returns [name, bytes] of each one archived now. */
export function sweep(): Array<[string, number]> {
  const done: Array<[string, number]> = [];
  let names: string[] = [];
  try { names = readdirSync(src()).filter((n) => NAME.test(n)); } catch { return done; }
  for (const n of names) {
    try {
      const f = join(src(), n), st = statSync(f);
      const day = new Date(st.mtimeMs).toLocaleDateString("sv-SE");
      const dir = join(dst(), day), out = join(dir, `${n}.gz`);
      if (existsSync(out)) continue;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(out, gzipSync(readFileSync(f)), { mode: 0o600 });
      done.push([n, st.size]);
    } catch {}
  }
  return done;
}

/** Delete archived days older than DAYS, then the oldest files until the total is under MAX_BYTES. */
export function prune(now = Date.now()): number {
  let removed = 0;
  let days: string[] = [];
  try { days = readdirSync(dst()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return 0; }
  const cutoff = new Date(now - DAYS * 86400000).toLocaleDateString("sv-SE");
  const files: Array<{ f: string; size: number; day: string }> = [];
  for (const d of days) {
    const dir = join(dst(), d);
    for (const n of readdirSync(dir)) {
      const f = join(dir, n);
      if (d < cutoff) { rmSync(f, { force: true }); removed++; continue; }
      try { files.push({ f, size: statSync(f).size, day: d }); } catch {}
    }
    try { if (!readdirSync(dir).length) rmdirSync(dir); } catch {}
  }
  let total = files.reduce((a, x) => a + x.size, 0);
  for (const x of files) {                         // oldest day first (days sorted)
    if (total <= MAX_BYTES) break;
    rmSync(x.f, { force: true }); total -= x.size; removed++;
  }
  return removed;
}

export default function (pi: ExtensionAPI) {
  if (process.env.SHELL_ARCHIVE_DISABLE === "1") return;
  const run = () => {
    for (const [file, bytes] of sweep()) LOG(pi, "shell-archive", "archived", { file, bytes, dir: dst() });
  };
  pi.on("session_start", async () => {
    const removed = prune();
    if (removed) LOG(pi, "shell-archive", "pruned", { files: removed });
    run();
  });
  pi.on("tool_result", async (event: any) => { if (event.toolName === "interactive_shell") run(); });
  pi.on("agent_settled", async () => run());
  pi.on("session_shutdown", async () => run());
}
