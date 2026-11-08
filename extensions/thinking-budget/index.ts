// thinking-budget: per-request thinking cap sent to TabbyAPI (reasoning_budget_tokens + message).
// First request after a user message: FIRST; tool follow-ups: FOLLOW (FIRST again after a failing tool result);
// Spawned agent types (config/agents/*.md, via tools/pi-agent) set PI_THINK_BUDGET="<first>/<follow>" for their own
// pair from their model preset (config/agents/models.json: local-medium 6144/3072, local-small 3072/2048), fresh
// or forked (a request parameter, so a fork keeps the parent prefix); the same first/follow/failure logic applies.
// Only for local-* providers. Env: THINK_FIRST (8192), THINK_FOLLOW (4096), THINK_BUDGET_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { HT, LOG } from "../_lib/harness.ts";

const TYPE = /^(\d+)\/(\d+)$/.exec(process.env.PI_THINK_BUDGET ?? "");
const FIRST = TYPE ? Number(TYPE[1]) : Number(process.env.THINK_FIRST ?? 8192);
const FOLLOW = TYPE ? Number(TYPE[2]) : Number(process.env.THINK_FOLLOW ?? 4096);
const MSG = "Thinking budget reached. Act on what you have now: make the next tool call or answer.";
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:|Could not find)\b/;

export default function (pi: ExtensionAPI) {
  if (process.env.THINK_BUDGET_DISABLE === "1") return;
  let lastBudget = 0;
  pi.on("message_end", async (event: any) => {      // budget hit = Tabby inserted MSG into the thinking
    const m = event.message; if (m?.role !== "assistant" || !Array.isArray(m.content)) return;
    if (m.content.some((c: any) => c.type === "thinking" && String(c.thinking ?? "").includes(MSG))) LOG(pi, "thinking-budget", "hit", { budget: lastBudget });
  });
  pi.on("before_provider_request", (event: any, ctx: any) => {
    const prov = String(ctx?.model?.provider ?? "");
    if (!prov.startsWith("local-")) return;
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
