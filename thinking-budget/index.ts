// thinking-budget: per-request thinking cap sent to TabbyAPI (reasoning_budget_tokens + message).
// First request after a user message: FIRST; tool follow-ups: FOLLOW (FIRST again after a failing tool result);
// spawned children (provider local-child): CHILD always ("lower effort" without changing the template's
// reasoning_effort text, so children still share the parent's cached system prompt).
// Only for local-* providers. Env: THINK_FIRST (8192), THINK_FOLLOW (4096), THINK_CHILD (3072), THINK_BUDGET_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const FIRST = Number(process.env.THINK_FIRST ?? 8192);
const FOLLOW = Number(process.env.THINK_FOLLOW ?? 4096);
const CHILD = Number(process.env.THINK_CHILD ?? 3072);
const MSG = "Thinking budget reached. Act on what you have now: make the next tool call or answer.";
const FAILED = /\b(FAIL|FAILED|Error|Traceback|AssertionError|error:|Could not find)\b/;

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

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
    if (prov === "local-child") budget = CHILD;
    else if (!last || last.role === "user") budget = FIRST;
    else {
      const txt = typeof last.content === "string" ? last.content : JSON.stringify(last.content ?? "");
      budget = FAILED.test(txt) ? FIRST : FOLLOW;
    }
    if (!(budget > 0)) return;
    lastBudget = budget;
    return { ...p, reasoning_budget_tokens: budget, reasoning_budget_message: `${HT(ctx)} ${MSG}` };
  });
}
