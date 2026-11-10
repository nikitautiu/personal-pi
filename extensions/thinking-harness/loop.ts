// thinking-harness: abort a streaming reply when the same >= 80-char passage repeats 3x in THINKING.
// Text output is not watched: repetitive output can be legitimate (tables, test cases, code) - tested 2026-11-05.
// Qwen Code ships this kind of detector OFF by default (false positives) - here it's on for testing; set
// THINKING_LOOP_DISABLE=1 (alias LOOP_BREAKER_DISABLE) to turn off. Env: LOOP_BREAKER_REPEATS (3).
// After its own abort the run would just end with nothing (seen 2026-11-10: 2 of 6 benchmark runs of one task died
// that way, and once in a session where a test contradicted its spec). So once per user prompt, when the aborted run
// has settled, one tagged message starts it again: say what the two sides are or decide, then act. A second abort
// in the same prompt stays an abort. (The run-end hooks can't do this: pi drops a continuation asked for by an
// aborted run.)
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HT, LOG, disabled } from "../_lib/harness.ts";

const WIN = 80, REPEATS = Number(process.env.LOOP_BREAKER_REPEATS ?? 3), MIN_CHARS = 1500;

export default function (pi: ExtensionAPI) {
  if (disabled("THINKING_LOOP", "LOOP_BREAKER")) return;
  let buf = "", counts = new Map<string, number>(), fired = false, scanned = 0;
  let aborted = false, continued = false;     // this run was stopped by us / the prompt already got its second try
  pi.on("before_agent_start", async (event: any) => { if (event?.messageType === "user") continued = false; });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    const mine = aborted;
    aborted = false;
    if (!mine || !event?.aborted || continued) return;
    continued = true;
    LOG(pi, "thinking-harness", "continue", {});
    try {
      pi.sendMessage({ customType: "thinking-loop", display: true, content: `${HT(ctx)} your thinking repeated the same passage and the reply was ` +
        `stopped. Don't think it through again. In two lines, say what you were weighing; then decide and act, or tell the user what blocks you.` },
        { triggerTurn: true });
    } catch {}
  });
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
        try { ctx.ui?.notify?.(`thinking-harness: a passage repeated ${n}x; reply stopped${continued ? ". Steer it or start fresh." : ", asking it to decide."}`, "warning"); } catch {}
        console.error(`[thinking-harness] aborted: repeated ${n}x: ${k.slice(0, 100)}`);
        LOG(pi, "thinking-harness", "abort", { repeats: n });
        aborted = true;
        ctx.abort();
        return;
      }
    }
  });
}
