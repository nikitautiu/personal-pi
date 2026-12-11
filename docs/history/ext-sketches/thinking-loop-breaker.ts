// SKETCH, not installed, untested (2026-11-05). pi 1.5.0 message_update hook + ctx.abort().
// Aborts a streaming reply when the same >= 80-char chunk of thinking/text appears 3 times (Qwen "second-guessing"
// loops). Notifies the user; does not resend anything automatically. Alternative: pi-loop-police@1.14.1 (1,220 lines).
// Field names of assistantMessageEvent (thinking_delta / text_delta) must be checked against pi's ai types.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const WIN = 80, REPEATS = 3, MIN_CHARS = 2000;

export default function (pi: ExtensionAPI) {
  let buf = "", counts = new Map<string, number>(), fired = false;
  pi.on("message_start", async () => { buf = ""; counts = new Map(); fired = false; });
  pi.on("message_update", async (event, ctx) => {
    const e = event.assistantMessageEvent as { type?: string; delta?: string };
    if (fired || !e?.delta || !(e.type === "thinking_delta" || e.type === "text_delta")) return;
    buf += e.delta;
    if (buf.length < MIN_CHARS) return;
    // hash sentence-aligned chunks of the new tail only
    for (const s of buf.slice(-e.delta.length - WIN).split(/(?<=[.!?\n])\s+/)) {
      if (s.length < WIN) continue;
      const k = s.trim().toLowerCase().replace(/\s+/g, " ");
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      if (n >= REPEATS) {
        fired = true;
        ctx.ui.notify(`loop breaker: same passage repeated ${n}x, stopped the reply. Steer it or start fresh.`, "warning");
        ctx.abort();
        return;
      }
    }
  });
}
