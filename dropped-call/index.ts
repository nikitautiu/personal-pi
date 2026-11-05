// dropped-call: TabbyAPI drops a tool call that was cut off before </function> (or malformed); the client then gets
// finish_reason tool_calls with no calls and pi ends the turn silently (research 2026-11-05, tools report T2/T3).
// Also catches a call written as plain text (<tool_call> / <function= in the answer). On such a turn end: one
// tagged user-role note + one continuation, at most MAX times per user prompt. Env: DROPPED_CALL_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

const MAX = 2;
// a call written as text: the answer ENDS with </tool_call> or </function>, has a <function=...> in its last 1,500
// chars, and is not inside a ``` fence (explanations of the format usually are)
const leakedCall = (t: string): boolean => {
  const s = t.trimEnd();
  if (!/<\/(tool_call|function)>$/.test(s) || !/<function=[\w.-]+>/.test(s.slice(-1500))) return false;
  return (s.match(/```/g)?.length ?? 0) % 2 === 0 && !/```\s*$/.test(s);
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.DROPPED_CALL_DISABLE === "1") return;
  let retries = 0;
  pi.on("agent_start", async () => { retries = 0; });
  pi.on("turn_end", async (event: any, ctx: any) => {
    const m = event.message;
    if (!m || m.role !== "assistant" || event.outcome !== "completed" || (event.toolResults?.length ?? 0) > 0) return;
    const parts = Array.isArray(m.content) ? m.content : [];
    if (parts.some((c: any) => c.type === "toolCall")) return;
    const text = parts.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    const dropped = m.stopReason === "toolUse";
    const leaked = !dropped && leakedCall(text);
    if (!dropped && !leaked) return;
    if (retries >= MAX) LOG(pi, "dropped-call", "gave-up", {});
    if (retries >= MAX) { try { ctx.ui?.notify?.("dropped-call: tool call lost again; stopped retrying.", "warning"); } catch {} return; }
    retries++;
    const why = dropped ? "Your last tool call was cut off or malformed and did not run."
                        : "Your last message contains a tool call written as text; it did not run.";
    try { ctx.ui?.notify?.(`dropped-call: ${dropped ? "empty tool call" : "tool call in text"}; asking the model to resend (${retries}/${MAX}).`, "info"); } catch {}
    LOG(pi, "dropped-call", "resend", { cause: dropped ? "empty-call" : "text-call", retry: retries });
    return {
      entries: [...(event.entries ?? []), { type: "custom_message", customType: "dropped-call", display: true,
        content: `${HT(ctx)} ${why} Send it again as a complete tool call (keep large file contents short; split big writes into edits), or give your answer if you are done.` }],
      continue: true,
    };
  });
}
