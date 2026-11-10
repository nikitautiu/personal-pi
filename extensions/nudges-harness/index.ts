// nudges-harness: pattern-triggered notes. One engine: rules (rules.ts) look at events of the run, and what fires
// is delivered the same way and logged under the rule's id. A run = one user prompt; everything counts per run, and
// starts over when the context was summarized (re-reading is expected then).
// Events and how a note reaches the model:
//   tool result   -> every result goes into a short history (history.ts); the note is appended to the NEWEST tool
//                    result (keeps the prefix cache)
//   run end       -> agent_before_settle: one tagged message and one continuation
//   before a delegate call -> the call is blocked once with the note as the reason; the repeat passes
// config/nudges.json decides per rule: note / shadow (log only) / off, the cap per run (then log only, the model's
// choice stands: OpenDev's capped reminders), the text, and optionally a judge (_lib/judge.ts): a side call that
// looks at the rule's evidence and answers {ok, reason}. judge.mode shadow = the verdict is only logged next to the
// mechanical decision; gate = the note goes out only when the judge flags it ({reason} fills the text); without a
// verdict (timeout, busy GPU) a gated note is skipped unless judge.on_fail is "note". judge.label is the line shown
// while it runs ("Checking…" by default). Judges run only after a
// mechanical trigger or at a pause, never every turn.
// judge.precheck (grounding rules): shadow = the answer's numbers and names are looked up as plain strings in what
// the session saw; the missing ones are named to the judge and logged (`missing: n` / `verbatim: "ok"`), the judge
// runs as before. skip = with none missing there is no judge call (logged as mode "verbatim-ok"). off = no lookup.
// No exit cues in the texts ("report now" only where it really means stop).
// Env: NUDGES_DISABLE=1, NUDGES_CONFIG (path), NUDGE_EXPLORE_TURNS, NUDGE_GIT.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fill } from "../_lib/agents.ts";
import { CONTEXT_LOST, HT, LOG, disabled } from "../_lib/harness.ts";
import { judge } from "../_lib/judge.ts";
import { toCall, type Call } from "./history.ts";
import { makeRules, type Values } from "./rules.ts";

const KEEP = 30;   // calls of history the rules can look back on

function config(): any {
  const file = process.env.NUDGES_CONFIG ?? fileURLToPath(new URL("../../config/nudges.json", import.meta.url));
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return { rules: {} }; }
}
const textOf = (m: any): string =>
  typeof m?.content === "string" ? m.content
    : Array.isArray(m?.content) ? m.content.filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("\n") : "";

export default function (pi: ExtensionAPI) {
  if (disabled("NUDGES")) return;
  const SPAWNED = process.env.PI_SPAWNED === "1";
  const cfg = config();
  let rules = makeRules(), hist: Call[] = [], turn = 0, lastTurn = -1, user = "";
  let fired = new Map<string, number>(), noted = new Map<string, number>();   // per rule: times it fired / notes delivered
  let outs: string[] = [];                                                    // this run's result texts (pre-check)
  const reset = () => { rules = makeRules(); hist = []; fired = new Map(); noted = new Map(); outs = []; };

  /** A rule fired: apply mode, cap and judge, log it; returns the note's text when the model should see it. */
  async function decide(id: string, values: Values | null | undefined, ctx: any, tool?: string, atEnd = false): Promise<string | null> {
    const c = cfg.rules?.[id];
    if (!values || !c || c.mode === "off") return null;
    const n = (fired.get(id) ?? 0) + 1;
    fired.set(id, n);
    let how = c.mode === "shadow" ? "shadow" : (noted.get(id) ?? 0) >= (c.cap ?? cfg.cap ?? 2) ? "capped" : "note";
    const log: Values = { n, ...(tool ? { tool } : {}) };
    const j = c.judge;
    // verbatim pre-check (rules that return `missing`): the items of the answer found nowhere in what the session saw
    // go to the judge as its first suspects; with none missing, precheck "skip" settles it without a judge call
    const pre = j?.precheck && j.precheck !== "off" && Array.isArray(values.missing) ? (values.missing as string[]) : null;
    if (pre) log[pre.length ? "missing" : "verbatim"] = pre.length || "ok";
    if (pre && !pre.length && j.precheck === "skip" && how !== "capped") how = how === "shadow" ? "shadow" : "verbatim-ok";
    else if (j?.card && j.mode !== "off" && how !== "capped" && typeof values.evidence === "string") {
      const evidence = pre?.length ? `${values.evidence}\nNot found verbatim in any tool result: ${pre.slice(0, 8).join("; ")}` : values.evidence;
      const v = await judge(pi, ctx, j.card, evidence, { timeoutMs: j.timeoutMs, widget: atEnd, label: j.label });
      log.judge = v ? (v.ok ? "ok" : "flag") : "none";
      if (v) { log.ms = v.ms; if (!v.ok) log.reason = v.reason; }
      if (j.mode === "gate" && how === "note") {
        if (v?.ok || (!v && j.on_fail !== "note")) how = v ? "judged-ok" : "no-verdict";
        else values = { ...values, reason: v?.reason ?? "" };
      }
    }
    LOG(pi, "nudges-harness", id, { mode: how, ...log });
    if (how === "note") noted.set(id, (noted.get(id) ?? 0) + 1);
    return how === "note" ? `${HT(ctx)} ${fill(c.text + (SPAWNED ? "" : c.text_main ?? ""), values)}` : null;
  }

  pi.on("session_start", async () => { reset(); });
  pi.on("before_agent_start", async (event: any) => {
    if (event?.messageType !== "user") return;
    reset();
    user = String(event.prompt ?? "");
  });
  pi.on("turn_start", async () => { turn++; });
  pi.events.on(CONTEXT_LOST, (d: any) => { if (d?.paths === "all") reset(); });

  pi.on("tool_result", async (event: any, ctx: any) => {
    const call = toCall(event, turn, turn !== lastTurn);
    lastTurn = turn;
    hist.push(call);
    if (!call.isError) outs.push(call.out);
    if (hist.length > KEEP) hist.shift();
    const notes: string[] = [];
    for (const rule of rules) {
      const note = await decide(rule.id, rule.on?.(call, hist), ctx, call.tool);
      if (note) notes.push(note);
    }
    if (!notes.length) return;
    return { content: [...(event.content ?? []), { type: "text", text: notes.join("\n") }] };
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "delegate" || event.parentToolCallId) return;
    for (const rule of rules) {
      if (!rule.brief) continue;
      const note = await decide(rule.id, rule.brief({ agent: String(event.input?.agent ?? ""), brief: String(event.input?.brief ?? ""), user }), ctx);
      if (note) return { block: true, reason: note };
    }
  });

  pi.on("agent_before_settle", async (event: any, ctx: any) => {
    const branch: any[] = ctx?.sessionManager?.getBranch?.() ?? [];
    const last = [...branch].reverse().map((e) => (e?.type === "message" ? e.message : null)).find((m) => m?.role === "assistant");
    if (!last || last.stopReason === "aborted" || last.stopReason === "error") return;
    // everything the session was shown: user messages, tool results (the session keeps stubbed ones in full),
    // helper reports and other harness messages, plus this run's results as the rules saw them
    const seen = [...branch.map((e) => (e?.type === "message" && e.message?.role !== "assistant" ? textOf(e.message)
      : e?.type === "custom_message" ? textOf(e) : "")), ...outs, user].join("\n");
    const notes: string[] = [];
    for (const rule of rules) {
      if (!rule.end) continue;
      const note = await decide(rule.id, rule.end({ answer: textOf(last), user, seen }), ctx, undefined, true);
      if (note) notes.push(note);
    }
    if (!notes.length) return;
    return { entries: [...(event.entries ?? []), { type: "custom_message", customType: "nudge", display: true, content: notes.join("\n") }], continue: true };
  });
}
