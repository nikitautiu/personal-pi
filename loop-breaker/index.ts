// loop-breaker: abort a streaming reply when the same >= 80-char passage repeats 3x in THINKING.
// Text output is not watched: repetitive output can be legitimate (tables, test cases, code) - tested 2026-11-05.
// Qwen Code ships this kind of detector OFF by default (false positives) - here it's on for testing; set
// LOOP_BREAKER_DISABLE=1 to turn off. Notifies; never resends anything. Env: LOOP_BREAKER_REPEATS (3).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const WIN = 80, REPEATS = Number(process.env.LOOP_BREAKER_REPEATS ?? 3), MIN_CHARS = 1500;

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.LOOP_BREAKER_DISABLE === "1") return;
  let buf = "", counts = new Map<string, number>(), fired = false, scanned = 0;
  pi.on("message_start", async () => { buf = ""; counts = new Map(); fired = false; scanned = 0; });
  pi.on("message_update", async (event: any, ctx: any) => {
    const e = event.assistantMessageEvent;
    if (fired || !e || e.type !== "thinking_delta" || !e.delta) return;
    buf += e.delta;
    if (buf.length < MIN_CHARS) return;
    // only complete sentences/lines that ended since the last scan
    const end = Math.max(buf.lastIndexOf("\n"), buf.lastIndexOf(". "));
    if (end <= scanned) return;
    const chunk = buf.slice(scanned, end + 1); scanned = end + 1;
    for (const s of chunk.split(/(?<=[.!?])\s+|\n+/)) {
      const k = s.trim().toLowerCase().replace(/\s+/g, " ");
      if (k.length < WIN) continue;
      const n = (counts.get(k) ?? 0) + 1; counts.set(k, n);
      if (n >= REPEATS) {
        fired = true;
        try { ctx.ui?.notify?.(`loop-breaker: a passage repeated ${n}x; reply stopped. Steer it or start fresh.`, "warning"); } catch {}
        console.error(`[loop-breaker] aborted: repeated ${n}x: ${k.slice(0, 100)}`);
        LOG(pi, "loop-breaker", "abort", { repeats: n });
        ctx.abort();
        return;
      }
    }
  });
}
