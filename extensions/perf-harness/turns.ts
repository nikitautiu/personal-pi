// perf-harness/turns: one harness-log entry per model turn, so "where does the time go" needs no ad-hoc scripts.
// kind "turn": {in, cached, out, think: thinking tokens (usage.reasoning, else chars / 3.3), ms: the reply's
//   durationMs, first: ms from sending the request to the first streamed token (queue + prompt processing; absent
//   when nothing streamed), calls, toolMs: summed tool run time, maxArg: chars of the biggest tool-call argument
//   set (big writes), stop: stopReason, outcome when not "completed"}.
// Never modifies anything. Env: PERF_TURNS_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";

const EST = 3.3;   // chars per token, as in sessionstats.py
/** True for a stream chunk that carries generated text (thinking, answer or tool-call arguments). */
const hasToken = (data: any): boolean => {
  const d = data?.choices?.[0]?.delta;
  if (!d) return false;
  return !!(d.content || d.reasoning_content || d.reasoning || (Array.isArray(d.tool_calls) && d.tool_calls.length));
};

export default function (pi: ExtensionAPI) {
  if (disabled("PERF_TURNS")) return;
  let sent = 0, first: number | undefined, toolMs = 0;
  pi.on("turn_start", async () => { toolMs = 0; });
  pi.on("before_provider_request", () => { sent = Date.now(); first = undefined; });
  pi.on("provider_stream_event", (event: any) => {
    if (first === undefined && sent && hasToken(event.data)) first = Date.now() - sent;
  });
  pi.on("tool_execution_end", async (event: any) => { toolMs += Number(event.durationMs ?? 0); });
  pi.on("turn_end", async (event: any) => {
    const m = event.message;
    if (!m || m.role !== "assistant") return;
    const parts = Array.isArray(m.content) ? m.content : [];
    const calls = parts.filter((c: any) => c.type === "toolCall");
    const u = m.usage ?? {};
    const thinkChars = parts.reduce((n: number, c: any) => n + (c.type === "thinking" ? String(c.thinking ?? "").length : 0), 0);
    LOG(pi, "perf-harness", "turn", {
      in: u.input ?? 0, cached: u.cacheRead ?? 0, out: u.output ?? 0, think: u.reasoning || Math.round(thinkChars / EST),   // TabbyAPI reports reasoning: 0
      ms: m.durationMs, first, calls: calls.length, toolMs: Math.round(toolMs),
      maxArg: calls.reduce((n: number, c: any) => Math.max(n, JSON.stringify(c.arguments ?? {}).length), 0),
      stop: m.stopReason, ...(event.outcome && event.outcome !== "completed" ? { outcome: event.outcome } : {}),
    });
    sent = 0;
  });
}
