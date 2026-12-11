// SKETCH, not installed, untested (2026-11-05). One-time notice when the session passes ~100K tokens
// (looping reported more at high context). Notify only; no automatic compaction/handoff. Pairs with /handoff
// (pi-handoff@1.1.9) or the rules' ".agent/handoff.md" line.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const AT = Number(process.env.HANDOFF_NUDGE_TOKENS ?? 100_000);

export default function (pi: ExtensionAPI) {
  let shown = false;
  pi.on("session_start", async () => { shown = false; });
  pi.on("turn_end", async (_event, ctx) => {
    const u = ctx.getContextUsage();
    if (shown || u?.tokens == null || u.tokens < AT) return;
    shown = true;
    ctx.ui.notify(`context ${Math.round(u.tokens / 1000)}K: consider a handoff + fresh session`, "info");
  });
}
