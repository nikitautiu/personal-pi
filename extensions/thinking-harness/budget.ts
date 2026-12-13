// thinking-harness: per-request thinking cap sent to TabbyAPI (reasoning_budget_tokens + message).
// First request after a user message: FIRST; tool follow-ups: FOLLOW (FIRST again after a failing tool result);
// Global: spawned agent types use the same cap (their behaviour differs by effort, config/agents/*.md).
// Only for Tabby models (provider `tabby`). `/think-cap off|on` for this session. Env: THINK_FIRST (8192), THINK_FOLLOW (4096), THINKING_BUDGET_DISABLE=1 (alias THINK_BUDGET_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HT, LOG, disabled } from "../_lib/harness.ts";
import { isTabby } from "../_lib/agents.ts";

const FIRST = Number(process.env.THINK_FIRST ?? 8192);
const FOLLOW = Number(process.env.THINK_FOLLOW ?? 4096);
const MSG = "Thinking budget reached. Act on what you have now: make the next tool call or answer.";
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:|Could not find)\b/;

export default function (pi: ExtensionAPI) {
  if (disabled("THINKING_BUDGET", "THINK_BUDGET")) return;
  let lastBudget = 0, off = false;
  pi.registerCommand("think-cap", {
    description: "Thinking cap for Tabby models in this session: /think-cap off | on (default on: 8K first, 4K follow-ups)",
    handler: async (args: string, ctx: any) => {
      const a = args.trim().toLowerCase();
      if (a === "off" || a === "on") { off = a === "off"; LOG(pi, "thinking-harness", "cap", { on: !off }); }
      try { ctx?.ui?.notify?.(`think-cap: ${off ? "off (no cap)" : `on (${FIRST} first, ${FOLLOW} follow-ups)`}`, "info"); } catch {}
    },
  });
  pi.on("message_end", async (event: any) => {      // budget hit = Tabby inserted MSG into the thinking
    const m = event.message; if (m?.role !== "assistant" || !Array.isArray(m.content)) return;
    if (m.content.some((c: any) => c.type === "thinking" && String(c.thinking ?? "").includes(MSG))) LOG(pi, "thinking-harness", "hit", { budget: lastBudget });
  });
  pi.on("before_provider_request", (event: any, ctx: any) => {
    if (off || !isTabby(ctx?.model)) return;
    const p = event.payload;
    if (!p || !Array.isArray(p.messages)) return;
    const last = p.messages[p.messages.length - 1];
    let budget: number;
    if (!last || last.role === "user") budget = FIRST;
    else {
      const txt = typeof last.content === "string" ? last.content : JSON.stringify(last.content ?? "");
      budget = FAILED.test(txt) ? FIRST : FOLLOW;
    }
    if (!(budget > 0)) return;
    lastBudget = budget;
    return { ...p, reasoning_budget_tokens: budget, reasoning_budget_message: `${HT(ctx)} ${MSG}` };
  });
}
