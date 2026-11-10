// Judges: a side call that answers one yes/no question about the session, for rules that need meaning, not a
// pattern (nudges-harness). One answer shape for all of them, Claude Code's prompt-hook shape:
//   {"ok": true}                       nothing to flag
//   {"ok": false, "reason": "..."}     flagged; the reason can go into the rule's note
// The question lives in a card (config/agents/judge-*.md, `modes: side`, `systemPrompt: append`: the session's last
// request + the card's question + the rule's evidence, so the conversation's tool results are in view and the prefix
// is warm). A judge compares what is in front of it; it is never asked whether something is true from its own
// knowledge (same weights, same belief as the model it judges).
// null = no verdict (timeout, busy GPU, no parent request yet, malformed reply): the caller falls back.
import { sideCall } from "./side-call.ts";

export const JUDGE_SCHEMA = { type: "object", required: ["ok", "reason"],
  properties: { ok: { type: "boolean" }, reason: { type: "string", maxLength: 240 } } };

export interface Verdict { ok: boolean; reason: string; ms: number }

export async function judge(pi: any, ctx: any, card: string, evidence: string,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch; widget?: boolean; label?: string } = {}): Promise<Verdict | null> {
  const r = await sideCall(pi, ctx, card, evidence,
    { timeoutMs: opts.timeoutMs ?? 5000, label: opts.label || "Checking…", schema: JUDGE_SCHEMA, fetchImpl: opts.fetchImpl, widget: opts.widget });
  if (!r.ok || typeof r.json?.ok !== "boolean") return null;
  return { ok: r.json.ok, reason: String(r.json.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 240), ms: r.ms };
}
