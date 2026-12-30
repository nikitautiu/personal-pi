// hooks-harness: one engine for everything the harness tells the model in reaction to what happens in a run.
// A hook (hooks.ts) is a predicate on a trigger plus the text for the model; a call (calls.ts) is a side call a hook
// can use. A run = one user prompt; everything counts per run, and starts over when the context was summarized.
// Triggers and how a note reaches the model:
//   submit        -> before the run starts, a submit call (submit-check) judges the user's message once; the hooks
//                    that read its answer (`from`) each add a line to one tagged message after the prompt
//   tool result   -> every result goes into a short history (history.ts); the note is appended to the NEWEST tool
//                    result (keeps the prefix cache)
//   run end       -> agent_before_settle: one tagged message and one continuation
//   before a delegate call -> the call is blocked once with the note as the reason; the repeat passes
// config/hooks.json holds one thing per hook: its mode. note = the model gets the text, shadow = log only, off.
// retract (run-end hooks that need no call, e.g. lookup-skipped) = note, plus: the answer the model just finished is
// withdrawn before it counts. At message_end its text is turned into a thinking block (pi shows it collapsed like
// reasoning; the model keeps it as a draft it thought, not something it said), and the note starts with "Previous
// message retracted:" for the user and the model alike. Where retract does not apply, it behaves as note.
// The cap of notes per run (then log only, the model's choice stands: OpenDev's capped reminders), the texts, which
// call verifies a hook and whether that call gates the note are code (hooks.ts, calls.ts). A verifying call
// (_lib/judge.ts) looks at the hook's evidence: gate = the note goes out only when the call flags it, and its
// structured answer fills the text; without a verdict (timeout, busy GPU) a gated note is skipped. Calls run only
// after a mechanical trigger or at a pause, never every turn.
// What a hook is made of lives with the hook (hooks.ts), not in the config: its predicate, its text, its cap, the
// call that verifies it, and any deterministic check of its own. The grounding hooks bring one, the verbatim
// pre-check: their values carry `missing` (the answer's numbers and names found nowhere in what the session saw;
// named to the call as its first suspects, logged as `missing: n` / `verbatim: "ok"`) and `shown` (a claim the call
// tags "unsupported" whose own names and numbers were all shown is dropped, logged `dropped: n`; seen: "nothing
// supports Rowan Atkinson voices Zazu" with the search result naming him; a flag left with no claims counts as ok;
// "contradicted" claims always stay). The engine applies both to any hook that returns them.
// Which calls run follows from the modes alone: a call runs when a hook that names it fired and is in note or
// shadow (shadow = the verdict is logged, nothing is sent). A hook at its cap is logged without a call. Judging the
// answer that follows a grounding note is therefore a hook of its own, `grounding-recheck` (shadow).
// Logged as `hooks-harness:<hook id>` {mode: note | shadow | capped | judged-ok | no-verdict | yielded | quiet, ...};
// submit hooks also log `said`, and at the run's end `did {hook, said, did}` (what the model then did).
// No exit cues in the texts ("report now" only where it really means stop).
// Env: HOOKS_DISABLE=1 (old: NUDGES_DISABLE), HOOKS_CONFIG (path), HOOKS_MODE="id=mode,id=mode" (overrides the
// config, for benchmark arms), NUDGE_EXPLORE_TURNS, NUDGE_GIT. Older switches still read: SKILL_JUDGE_MODE
// (hint|shadow|off -> suggest-skill), ROUTER_DELEGATE_MODE (hint|shadow -> suggest-delegate).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CONTEXT_LOST, HT, LOG, disabled } from "../_lib/harness.ts";
import { agentsByName, presetOf, toolAllowed } from "../_lib/agents.ts";
import { judge } from "../_lib/judge.ts";
import { sideCall } from "../_lib/side-call.ts";
import { CALLS } from "./calls.ts";
import { toCall, type Call } from "./history.ts";
import { makeHooks, type Hook, type Run, type Values } from "./hooks.ts";

const KEEP = 30;   // calls of history the hooks can look back on
const CAP = 2;     // notes per hook and run, unless the hook sets its own
const SKILL_PATH = /([\w.-]+)\/SKILL\.md/g;
const OLD: Record<string, string> = { hint: "note", shadow: "shadow", off: "off" };

function config(): any {
  const file = process.env.HOOKS_CONFIG ?? process.env.NUDGES_CONFIG ?? fileURLToPath(new URL("../../config/hooks.json", import.meta.url));
  let cfg: any = {};
  try { cfg = JSON.parse(readFileSync(file, "utf8")); } catch {}
  const hooks: Record<string, string> = {};   // per-run overrides from the environment: win over the file
  const env = process.env;
  if (env.SKILL_JUDGE_MODE && OLD[env.SKILL_JUDGE_MODE.toLowerCase()]) hooks["suggest-skill"] = OLD[env.SKILL_JUDGE_MODE.toLowerCase()];
  if (env.ROUTER_DELEGATE_MODE && OLD[env.ROUTER_DELEGATE_MODE.toLowerCase()]) hooks["suggest-delegate"] = OLD[env.ROUTER_DELEGATE_MODE.toLowerCase()];
  for (const kv of (env.HOOKS_MODE ?? "").split(",")) { const [k, v] = kv.split("="); if (k?.trim() && v?.trim()) hooks[k.trim()] = v.trim(); }
  return { hooks: { ...(cfg.hooks ?? {}) }, models: cfg.models ?? {}, env: hooks };
}
const textOf = (m: any): string =>
  typeof m?.content === "string" ? m.content
    : Array.isArray(m?.content) ? m.content.filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("\n") : "";
/** Plan mode on, from pi-plan's last mode-on/mode-off log in this session (pi-plan runs before us). */
export function planModeOn(ctx: any): boolean {
  let on = false;
  for (const e of ctx?.sessionManager?.getEntries?.() ?? []) {
    const d = e?.type === "custom" && e?.customType === "harness-log" ? e.data : undefined;
    if (d?.ext === "pi-plan" && (d.kind === "mode-on" || d.kind === "mode-off")) on = d.kind === "mode-on";
  }
  return on;
}

export default function (pi: ExtensionAPI) {
  if (disabled("HOOKS", "NUDGES")) return;
  const cfg = config();
  // a hook's mode: HOOKS_MODE (and the old env switches) > hooks.json models[<session preset>] > hooks.json hooks
  let preset = "";
  const modeOf = (id: string): string => cfg.env[id] ?? cfg.models[preset]?.[id] ?? cfg.hooks[id] ?? "off";
  const usePreset = (model: any) => {
    const p = presetOf(model);
    if (p === preset) return;
    preset = p;
    LOG(pi, "hooks-harness", "profile", { preset: p || "global", model: String(model?.id ?? ""), overrides: Object.keys(cfg.models[p] ?? {}).length });
  };
  const me = process.env.PI_SPAWNED === "1" ? agentsByName().get(String(process.env.PI_AGENT_TYPE ?? "")) : undefined;
  const run: Run = { main: process.env.PI_SPAWNED !== "1" && process.env.PI_SUBAGENT_CHILD !== "1", canWrite: !me || toolAllowed(me, "write") || toolAllowed(me, "edit"), planMode: false, skills: [], loaded: new Set(), spawns: new Set(), cwd: "", since: Date.now(), said: {}, noted: new Set() };
  let hooks = makeHooks(run), hist: Call[] = [], turn = 0, lastTurn = -1, user = "";
  let fired = new Map<string, number>(), noted = new Map<string, number>();   // per hook: times it fired / notes delivered
  let outs: string[] = [];                                                    // this run's result texts (pre-check)
  let retracted = new Map<string, Values>();                                  // hook -> its values, for an answer withdrawn at message_end
  const reset = () => { run.said = {}; run.noted = new Set(); run.spawns = new Set(); hooks = makeHooks(run); hist = []; fired = new Map(); noted = new Map(); outs = []; retracted = new Map(); };

  /** A hook fired: apply mode, cap and its verifying call, log it; returns the note's text when the model should see it. */
  async function decide(hook: Hook, values: Values | null | undefined, ctx: any, extra: Values = {}, atEnd = false): Promise<string | null> {
    const mode = modeOf(hook.id);                       // retract is note here; the withdrawal happened at message_end
    if (!values || mode === "off") return null;
    const n = (fired.get(hook.id) ?? 0) + 1;
    fired.set(hook.id, n);
    let how = mode === "shadow" ? "shadow" : (noted.get(hook.id) ?? 0) >= (hook.cap ?? CAP) ? "capped"
      : hook.after && run.noted.has(hook.after) ? "yielded" : "note";
    const log: Values = { n, ...extra };
    const call = hook.verify ? CALLS[hook.verify.call] : undefined;
    // a hook's own deterministic check (hooks that return `missing`): the items of the answer found nowhere in what
    // the session saw go to the call as its first suspects
    const pre = Array.isArray(values.missing) ? (values.missing as string[]) : null;
    if (pre) log[pre.length ? "missing" : "verbatim"] = pre.length || "ok";
    // the hook's call: only for a firing that is note or shadow (not at the cap, not yielded to another hook's note)
    if (call && how !== "capped" && how !== "yielded" && typeof values.evidence === "string") {
      const evidence = pre?.length ? `${values.evidence}\nNot found verbatim in any tool result: ${pre.slice(0, 8).join("; ")}` : values.evidence;
      const v = await judge(pi, ctx, call.card, evidence, { timeoutMs: call.timeoutMs, widget: atEnd, label: call.label, schema: call.schema(run) });
      if (v && !v.ok && typeof values.shown === "function" && Array.isArray(v.json?.claims)) {
        const keep = v.json.claims.filter((c: any) => c?.kind !== "unsupported" || !(values.shown as (t: string) => boolean)(String(c?.text ?? "")));
        if (keep.length < v.json.claims.length) {
          log.dropped = v.json.claims.length - keep.length;
          v.json = { ...v.json, claims: keep };
          v.reason = keep.map((c: any) => String(c?.text ?? "")).join("; ");
          if (!keep.length) v.ok = true;
        }
      }
      log.judge = v ? (v.ok ? "ok" : "flag") : "none";
      if (v) { log.ms = v.ms; if (!v.ok) log.reason = v.reason; }
      if (hook.verify!.gate && how === "note") {
        if (v?.ok || !v) how = v ? "judged-ok" : "no-verdict";
        else values = { ...values, ...v.json, reason: v.reason };
      }
    }
    LOG(pi, "hooks-harness", hook.id, { mode: how === "note" && values.retracted ? "retract" : how, ...log });
    if (how !== "note") return null;
    noted.set(hook.id, (noted.get(hook.id) ?? 0) + 1);
    run.noted.add(hook.id);
    return `${HT(ctx)} ${values.retracted ? "Previous message retracted: " : ""}${hook.text(values, run)}`;
  }

  pi.on("session_start", async (_e: any, ctx: any) => { run.loaded = new Set(); run.since = Date.now(); reset(); preset = ""; usePreset(ctx?.model); });
  pi.on("model_select", async (event: any) => usePreset(event?.model));
  pi.on("input", async (event: any) => {
    const m = /^\/skill:([\w.-]+)/.exec(String(event?.text ?? ""));
    if (m) run.loaded.add(m[1]);
  });

  // submit: one call per submit-time call definition, its answer read by every hook that names it in `from`
  pi.on("before_agent_start", async (event: any, ctx: any) => {
    if (event?.messageType !== "user") return;
    reset();
    user = String(event.prompt ?? "");
    run.skills = (event.systemPromptOptions?.skills ?? []).filter((s: any) => !s.disableModelInvocation)
      .map((s: any) => ({ name: s.name, description: s.description, filePath: s.filePath }));
    run.planMode = planModeOn(ctx);
    const notes: string[] = [];
    for (const [id, call] of Object.entries(CALLS)) {
      const readers = hooks.filter((h) => h.from === id && h.submit && modeOf(h.id) !== "off");
      if (!readers.length || !call.when || !call.when(user, run)) continue;
      const r = await sideCall(pi, ctx, call.card, call.input!(user, run),
        { timeoutMs: call.timeoutMs, label: call.label, preview: user, fallbackLean: true, schema: call.schema(run) });
      for (const h of readers) {
        if (!r.ok) { LOG(pi, "hooks-harness", h.id, { mode: "error", said: "error", ms: r.ms }); run.said[h.id] = "error"; continue; }
        const { said, values } = h.submit!(r.json, run);
        run.said[h.id] = said;
        if (!values) { LOG(pi, "hooks-harness", h.id, { mode: "quiet", said, ms: r.ms }); continue; }
        const note = await decide(h, values, ctx, { said, ms: r.ms });
        if (note) notes.push(note);
      }
    }
    if (!notes.length) return;
    return { message: { customType: "hook", display: true, content: notes.join("\n") } };
  });
  pi.on("turn_start", async () => { turn++; });
  pi.events.on(CONTEXT_LOST, (d: any) => { if (d?.paths === "all") { const said = run.said; reset(); run.said = said; } });

  pi.on("tool_result", async (event: any, ctx: any) => {
    if (ctx?.cwd) run.cwd = String(ctx.cwd);
    const call = toCall(event, turn, turn !== lastTurn);
    lastTurn = turn;
    hist.push(call);
    if (!call.isError) outs.push(call.out);
    if (hist.length > KEEP) hist.shift();
    const notes: string[] = [];
    for (const hook of hooks) {
      const note = await decide(hook, hook.on?.(call, hist), ctx, { tool: call.tool });
      if (note) notes.push(note);
    }
    if (!notes.length) return;
    return { content: [...(event.content ?? []), { type: "text", text: notes.join("\n") }] };
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    // what the run loads and starts, for the hooks that predicted it (a skill read, a helper)
    const src = event.toolName === "read" ? String(event.input?.path ?? "") : event.toolName === "bash" ? String(event.input?.command ?? "") : "";
    for (const m of src.matchAll(SKILL_PATH)) run.loaded.add(m[1]);
    const sp = event.toolName === "subagent" && event.input?.agent && event.input?.task && !event.input?.action ? event.input : undefined;
    if (sp && typeof sp === "object") run.spawns.add(`${(sp.options?.context ?? sp.context) === "fork" ? "fork:" : ""}${String(sp.agent ?? "worker")}`);
    if (event.toolName !== "subagent" || event.parentToolCallId) return;
    for (const hook of hooks) {
      if (!hook.brief || !sp) continue;
      const note = await decide(hook, hook.brief({ agent: String(event.input?.agent ?? ""), brief: String(event.input?.task ?? ""), user }), ctx);
      if (note) return { block: true, reason: note };
    }
  });

  // retract: a finished answer (no tool call) that a retract-mode hook objects to becomes a thinking block before it
  // is stored and shown as the answer; the hook's note follows at agent_before_settle, with one continuation
  pi.on("message_end", async (event: any) => {
    const m = event?.message;
    if (m?.role !== "assistant" || !Array.isArray(m.content) || m.stopReason !== "stop") return;
    if (m.content.some((c: any) => c?.type === "toolCall")) return;
    const answer = textOf(m);
    if (!answer.trim()) return;
    for (const hook of hooks) {
      if (modeOf(hook.id) !== "retract" || !hook.end || hook.verify || (noted.get(hook.id) ?? 0) >= (hook.cap ?? CAP)) continue;
      const values = hook.end({ answer, user });
      if (!values) continue;
      retracted.set(hook.id, { ...values, retracted: true });
      return { message: { ...m, content: [...m.content.filter((c: any) => c?.type !== "text"),
        { type: "thinking", thinking: `[draft answer, withdrawn by the harness before it was given]\n${answer}` }] } };
    }
  });

  pi.on("agent_before_settle", async (event: any, ctx: any) => {
    const branch: any[] = ctx?.sessionManager?.getBranch?.() ?? [];
    const last = [...branch].reverse().map((e) => (e?.type === "message" ? e.message : null)).find((m) => m?.role === "assistant");
    if (!last || last.stopReason === "aborted" || last.stopReason === "error") return;
    // everything the session was shown: user messages, tool results (the session keeps stubbed ones in full),
    // helper reports and other harness messages, plus this run's results as the hooks saw them
    const seen = [...branch.map((e) => (e?.type === "message" && e.message?.role !== "assistant" ? textOf(e.message)
      : e?.type === "custom_message" ? textOf(e) : "")), ...outs, user].join("\n");
    const notes: string[] = [];
    for (const hook of hooks) {
      if (!hook.end) continue;
      const values = retracted.get(hook.id) ?? hook.end({ answer: textOf(last), user, seen });
      retracted.delete(hook.id);
      const note = await decide(hook, values, ctx, {}, true);
      if (note) notes.push(note);
    }
    if (!notes.length) return;
    return { entries: [...(event.entries ?? []), { type: "custom_message", customType: "hook", display: true, content: notes.join("\n") }], continue: true };
  });

  // what the model did with a submit hook's prediction (said -> did)
  pi.on("agent_end", async () => {
    for (const h of hooks) {
      if (!h.did || !(h.id in run.said)) continue;
      LOG(pi, "hooks-harness", "did", { hook: h.id, said: run.said[h.id], did: h.did(run), noted: run.noted.has(h.id) });
    }
    run.said = {};
  });
}
