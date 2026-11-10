// compaction-harness: staged, idle-first context management for local tiers (backlog F4/B1/B6/H6); remote-* providers
// get the same stubs, summary format, resume pointers and handoff notice (no idle pre-warm: that is Tabby-only).
//
// One rule for all tiers (window W from the model):  summary point S = W - HEADROOM (32K: the turn that crosses S
//   = tool results + a reply up to 16K incl. 8K thinking, plus the summary request; same reserve in pi's settings)
//   stage 1 (stub old tool outputs + old images, one batch, only if >= MIN_FREE tokens are freed):
//       idle (>= IDLE_MS, Tabby queue empty) at >= 0.50 S   |  fallback while working at >= 0.70 S
//   stage 2 (pi summary via ctx.compact, short structured snapshot):
//       idle at >= 0.85 S                                   |  fallback = pi's own trigger (reserveTokens)
// Breaker (Claude Code: 3 consecutive autocompact failures): every failed compaction is logged (compact-failed);
//   after BREAKER_AT failures in a row, automatic compaction (threshold, overflow, idle summary) is cancelled for the
//   rest of the session, with one notice to the user. /compact always runs; a success resets the count.
// Stubbing is done on the provider payload (before_provider_request) and as a listener of the shared
// harness:finalize step (_lib), which the idle pre-warm runs too: so the pre-warm gets the same stubs AND the later
// transforms (tags-harness's tags) as the live request, byte-identical. The set of stubbed messages is persisted with appendEntry,
// so every later request stubs exactly the same messages (prefix stays stable). The session file keeps the
// full outputs. Each stub batch emits harness:context-lost {paths, cwd} (the read paths whose output went),
// and a compaction emits {paths: "all"}: read-harness, edit-harness and nudges reset their per-file state.
// Thinking stubs (COMPACT_STUB_THINKING=1, off by default: it changes what the model sees of its own past, so A/B
// first): a stub batch also empties the thinking of assistant turns older than the newest output it stubs (their
// conclusions live on in the reply text, the tool calls and the plan file). Same batch, so no extra cache break;
// persisted in the same key set (a:<first tool call id>).
// Run stubs (COMPACT_RUN_STUB=1, off by default: A/B first): a run that wrote its findings down (a notes or plan
// file under .agent/) no longer needs the pages and outputs it read: its tool outputs are stubbed as one batch once
// they hold >= COMPACT_RUN_MIN_FREE tokens, whatever the context size (stage 1 otherwise waits for 0.5 S, 65K on the
// 160K tier; a web question grew the context by 23K next to a 1K notes file). When: COMPACT_RUN_STUB_MS after the
// run settled, with a pre-warm (GPU idle, nobody waiting); else at the next prompt's first request (print mode, a
// quick follow-up), which then re-reads the few K after the first stub. Which outputs: read from the session
// entries (the run = everything after the previous user prompt), so it survives a restart and `pi -p -c`.
// /compact-stub: stage 1 on demand (min 2K tokens freed instead of 20K), then the same pre-warm when Tabby is idle.
// One-time UI notice (to the user, never the model) at HANDOFF_AT x S: good moment for /handoff <next task>
// (pi-handoff). The model-facing version acted as an exit cue (mid-task wrap-up at 65K), so the model gets nothing:
// compaction handles length on its side.
// After any compaction: one tagged message (steer) with this session's plan file (.agent/plan-<name>.md, <= 40 lines;
// the last one it wrote/edited or pi-plan saved) and the files edited this session,
// "re-read only what the next step needs" (Claude Code re-attaches plan/files after compacting).
// Every action and skip is a harness-log entry (ext compaction-harness); the custom "compaction-manager" entries (old name kept)
// stay as the persisted stub set.
// Env: COMPACT_TEST_SCALE (1; e.g. 0.1 to test), COMPACT_IDLE_MS (300000), COMPACT_KEEP_TOOL (10),
//      COMPACT_KEEP_IMG (2), COMPACT_MIN_FREE (20000), COMPACT_HANDOFF_AT (0.6), COMPACT_HEADROOM (32768),
//      COMPACT_STUB_THINKING (0), COMPACT_RUN_STUB (0), COMPACT_RUN_STUB_MS (20000), COMPACT_RUN_MIN_FREE (8000),
//      COMPACTION_DISABLE=1 (alias COMPACT_MANAGER_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { CONTEXT_LOST, FINALIZE, finalizePayload, HT, LOG, normPath, disabled } from "../_lib/harness.ts";

const PLAN_FILE = /\/\.agent\/plan[^/]*\.md$/;

const SCALE = Number(process.env.COMPACT_TEST_SCALE ?? 1);
const IDLE_MS = Number(process.env.COMPACT_IDLE_MS ?? 300000);
const KEEP_TOOL = Number(process.env.COMPACT_KEEP_TOOL ?? 10);
const KEEP_IMG = Number(process.env.COMPACT_KEEP_IMG ?? 2);
const MIN_FREE = Number(process.env.COMPACT_MIN_FREE ?? 20000) * SCALE;
const MANUAL_MIN_FREE = 2000 * SCALE;   // /compact-stub: any batch worth a cache break
const HANDOFF_AT = Number(process.env.COMPACT_HANDOFF_AT ?? 0.6);
const HEADROOM = Number(process.env.COMPACT_HEADROOM ?? 32768);
const STUB_THINKING = process.env.COMPACT_STUB_THINKING === "1";
const RUN_STUB = process.env.COMPACT_RUN_STUB === "1";
const RUN_STUB_MS = Number(process.env.COMPACT_RUN_STUB_MS ?? 20000);
const RUN_MIN_FREE = Number(process.env.COMPACT_RUN_MIN_FREE ?? 8000) * SCALE;
const NOTES_FILE = /(^|\/)\.agent\/(tmp|notes)\/|(^|\/)\.agent\/plan[^/]*\.md$/;   // where a run writes what it found
const BREAKER_AT = 3;
const REASONING = ["reasoning_content", "reasoning", "reasoning_text"];   // where pi puts earlier thinking (pi-ai openai-completions)
// STATE: persisted session entries / message type (stub records are replayed on resume: keep the old name, or resumed
// sessions lose their stubs and the prefix cache). EXT: harness-log name (was compaction-manager until 2026-11-09).
const TAG = "compaction-manager", EXT = "compaction-harness";
// Additions to the summarizer's own format (pi / pi-prefix-cache-compaction: Goal, Constraints & Preferences,
// Progress, Key Decisions, Next Steps, Critical Context), so the idle path and pi's threshold path share one format.
const SUMMARY = "Keep the format above and keep it short: at most ~1500 tokens. Under Progress, add a \"Tried and " +
  "failed\" list (approach -> why it failed) so nothing is retried blindly. Copy the user's constraints and " +
  "preferences verbatim. Name the exact failing tests or errors. Leave out [harness:...] notes (one-off hints for " +
  "earlier turns, not instructions for later).";

const est = (s: string) => Math.ceil(s.length / 3.3);
const h = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);
const textOf = (c: any): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((x: any) => x.text ?? "").join("\n") : "");
const hasImage = (c: any) => Array.isArray(c) && c.some((x: any) => x.type === "image_url");

function apiKey(): string | undefined {
  try { return /^api_key:\s*(\S+)/m.exec(readFileSync(join(homedir(), ".config/llm-serve/api_tokens.yml"), "utf8"))?.[1]; } catch { return undefined; }
}

/** After a compaction: the plan file and the files edited this session, so the model resumes without re-discovery. */
export function resumePointers(ctx: any): string {
  const parts: string[] = [];
  const cwd = ctx?.cwd ?? ".";
  // The plan this session worked on: the last .agent/plan*.md it wrote or edited, or the one pi-plan saved on
  // approval. Plans of other sessions are never attached (one file per task: .agent/plan-<task-name>.md).
  let planPath = "";
  const edited: string[] = [];
  for (const e of ctx?.sessionManager?.getBranch?.() ?? []) {
    if (e?.type === "custom" && e.customType === "pi-plan" && e.data?.planFile) { planPath = normPath(cwd, e.data.planFile); continue; }
    const m = e?.type === "message" ? e.message : null;
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const c of m.content) {
      const p = c?.type === "toolCall" && (c.name === "edit" || c.name === "write") ? String(c.arguments?.path ?? "") : "";
      if (!p) continue;
      if (PLAN_FILE.test(normPath(cwd, p))) { planPath = normPath(cwd, p); continue; }
      const i = edited.indexOf(p); if (i >= 0) edited.splice(i, 1); edited.push(p);
    }
  }
  if (planPath) {
    try {
      const rel = relative(cwd, planPath) || planPath;
      const plan = readFileSync(planPath, "utf8").split("\n").filter((l) => l.trim());
      if (plan.length) parts.push(`Plan (${rel}):\n${plan.slice(0, 40).join("\n")}` +
        (plan.length > 40 ? `\n... ${plan.length - 40} more lines in ${rel}` : ""));
    } catch {}
  }
  if (edited.length) parts.push(`Files you edited this session: ${edited.slice(-15).join(", ")}`);
  if (!parts.length) return "";
  return `${HT(ctx)} the context was summarized. ${parts.join("\n")}\nRe-read only what the next step needs.`;
}

export default function (pi: ExtensionAPI) {
  if (disabled("COMPACTION", "COMPACT_MANAGER")) return;
  let stubbed = new Set<string>();
  let lastRaw: any = null, lastCtx: any = null, timer: any = null, handoffShown = false, lastCandidate = 0;
  let runTimer: any = null, newRun = false;
  let failures = 0, tripped = false;

  const points = (ctx: any) => {
    const W = Number(ctx?.model?.contextWindow ?? 131072);
    const S = Math.max(W - HEADROOM, W / 2) * SCALE;   // W / 2: guard for windows below 64K
    return { S, stub: 0.7 * S, idleStub: 0.5 * S, idleSummary: 0.85 * S, handoff: HANDOFF_AT * S };
  };
  const usage = (ctx: any) => Number(ctx?.getContextUsage?.()?.tokens ?? 0);
  // managed = stubs, summary format, resume pointers, handoff notice: local AND remote (same treatment);
  // isLocal = the Tabby-only parts: idle pre-warm, /v1/status idle check, idle-first stub/summary
  const isLocal = (ctx: any) => String(ctx?.model?.provider ?? "").startsWith("local-");
  const managed = (ctx: any) => isLocal(ctx) || String(ctx?.model?.provider ?? "").startsWith("remote-");

  // ---- payload transform -------------------------------------------------------------------------------
  function keyOf(m: any): string | null {
    if (m.role === "tool" && m.tool_call_id) return `t:${m.tool_call_id}`;
    if (hasImage(m.content)) return `i:${h(JSON.stringify(m.content).slice(0, 4000))}`;
    if (m.role === "assistant" && m.tool_calls?.[0]?.id && REASONING.some((f) => m[f])) return `a:${m.tool_calls[0].id}`;
    return null;
  }
  const noThinking = (m: any) => Object.fromEntries(Object.entries(m).map(([k, v]) => (REASONING.includes(k) ? [k, ""] : [k, v])));
  function callInfo(msgs: any[]): Map<string, string> {
    const info = new Map<string, string>();
    for (const m of msgs) for (const tc of m.tool_calls ?? []) {
      let args = ""; try { const a = JSON.parse(tc.function?.arguments ?? "{}"); args = String(a.path ?? a.command ?? a.query ?? a.url ?? "").slice(0, 80); } catch {}
      info.set(tc.id, `${tc.function?.name ?? "tool"}${args ? ` ${args}` : ""}`);
    }
    return info;
  }
  function stubText(m: any, info: Map<string, string>, tag: string): any {
    if (m.role === "tool") {
      const t = textOf(m.content);
      return `${tag} old output of ${info.get(m.tool_call_id) ?? "tool"} removed to save context (${t.split("\n").length} lines). If you need it again, re-read the file or re-run a read-only command.`;
    }
    // image-bearing message: keep text parts, replace images
    return m.content.map((x: any) => (x.type === "image_url" ? { type: "text", text: `${tag} old image removed to save context; read the file again if needed.` } : x));
  }
  function apply(p: any, ctx: any): any {
    if (!stubbed.size) return p;
    const info = callInfo(p.messages);
    const messages = p.messages.map((m: any) => {
      const k = keyOf(m);
      if (!k || !stubbed.has(k)) return m;
      return k.startsWith("a:") ? noThinking(m) : { ...m, content: stubText(m, info, HT(ctx)) };
    });
    return { ...p, messages };
  }
  // choose a new batch to stub; returns tokens freed (0 = nothing done)
  function choose(p: any, ctx: any, minFree = MIN_FREE, via = "auto"): number {
    const msgs = p.messages;
    const tools = msgs.map((m: any, i: number) => [m, i]).filter(([m]: any) => m.role === "tool");
    const keepTool = new Set(tools.slice(-KEEP_TOOL).map(([, i]: any) => i));
    const imgs = msgs.map((m: any, i: number) => [m, i]).filter(([m]: any) => hasImage(m.content) && m.role !== "system");
    const keepImg = new Set(imgs.slice(-KEEP_IMG).map(([, i]: any) => i));
    const lastUser = msgs.map((m: any) => m.role).lastIndexOf("user");
    const add: string[] = []; let freed = 0, newest = -1, thinkingFreed = 0;
    msgs.forEach((m: any, i: number) => {
      const k = keyOf(m); if (!k || stubbed.has(k) || i === lastUser || k.startsWith("a:")) return;
      if (m.role === "tool" && !keepTool.has(i)) { const t = est(textOf(m.content)); if (t > 150) { add.push(k); freed += t - 40; newest = i; } }
      else if (k.startsWith("i:") && !keepImg.has(i)) { add.push(k); freed += 1200; }
    });
    if (STUB_THINKING) msgs.slice(0, Math.max(newest, 0)).forEach((m: any) => {
      const k = keyOf(m); if (!k?.startsWith("a:") || stubbed.has(k)) return;
      add.push(k); thinkingFreed += est(REASONING.map((f) => String(m[f] ?? "")).join(""));
    });
    freed += thinkingFreed;
    if (freed < minFree) { lastCandidate = freed; return 0; }
    return commit(msgs, add, freed, ctx, { ...(STUB_THINKING ? { thinkingFreed } : {}), ...(via === "auto" ? {} : { via }) });
  }
  // record a batch: persist the keys, tell the other extensions which files' contents are gone, log it
  function commit(msgs: any[], add: string[], freed: number, ctx: any, log: Record<string, unknown>): number {
    for (const k of add) stubbed.add(k);
    pi.appendEntry(TAG, { stubbed: add, freed, at: new Date().toISOString() });
    // which files' contents the model no longer has (read calls whose output was stubbed)
    const readPaths = new Map<string, string>();
    for (const m of msgs) for (const tc of m.tool_calls ?? []) {
      if (tc.function?.name !== "read") continue;
      try { const a = JSON.parse(tc.function.arguments ?? "{}"); if (a.path) readPaths.set(tc.id, String(a.path)); } catch {}
    }
    const paths = [...new Set(add.filter((k) => k.startsWith("t:")).map((k) => readPaths.get(k.slice(2))).filter(Boolean))];
    try { (pi as any).events?.emit?.(CONTEXT_LOST, { paths, cwd: ctx?.cwd }); } catch {}
    console.error(`[${TAG}] stubbed ${add.length} old tool outputs/images, ~${Math.round(freed / 1000)}K tokens freed`);
    LOG(pi, EXT, "stub", { count: add.length, freed, paths, ...log });
    return freed;
  }
  /** Run stubs: the tool outputs of a finished run that wrote its findings to a notes or plan file. The run is read
   *  from the session entries: everything after the last user prompt (`ended`: the run just settled), or between
   *  the previous prompt and the new one (a new prompt is already on the branch). Returns tokens freed. */
  function chooseRun(p: any, ctx: any, ended: boolean): number {
    const branch: any[] = ctx?.sessionManager?.getBranch?.() ?? [];
    const prompts = branch.map((e, i) => (e?.type === "message" && e.message?.role === "user" ? i : -1)).filter((i) => i >= 0);
    const from = prompts.at(ended ? -1 : -2), to = ended ? branch.length : prompts.at(-1);
    if (from === undefined || to === undefined) return 0;
    const ids = new Set<string>(); let wrote = false;
    for (const e of branch.slice(from + 1, to)) {
      const m = e?.type === "message" ? e.message : null;
      if (m?.role === "toolResult" && m.toolCallId) ids.add(String(m.toolCallId));
      for (const c of m?.role === "assistant" && Array.isArray(m.content) ? m.content : []) {
        if (c?.type === "toolCall" && (c.name === "write" || c.name === "edit") && NOTES_FILE.test(String(c.arguments?.path ?? ""))) wrote = true;
      }
    }
    if (!wrote) return 0;
    const add: string[] = []; let freed = 0;
    for (const m of p.messages) {
      if (m.role !== "tool" || !ids.has(String(m.tool_call_id)) || stubbed.has(`t:${m.tool_call_id}`)) continue;
      const t = est(textOf(m.content));
      if (t > 150) { add.push(`t:${m.tool_call_id}`); freed += t - 40; }
    }
    if (freed < RUN_MIN_FREE) return 0;
    return commit(p.messages, add, freed, ctx, { via: "run" });
  }

  pi.events.on(FINALIZE, (d: any) => { if (managed(d.ctx)) d.payload = apply(d.payload, d.ctx); });

  pi.on("session_start", async (_e: any, ctx: any) => {
    stubbed = new Set(); handoffShown = false;
    for (const e of ctx.sessionManager?.getEntries?.() ?? []) {
      if (e.type === "custom" && e.customType === TAG) for (const k of e.data?.stubbed ?? []) stubbed.add(k);
      if (e.type === "custom" && e.customType === "harness-log" && (e.data?.ext === EXT || e.data?.ext === TAG) && /^handoff-(note|notify)$/.test(e.data?.kind)) handoffShown = true;
    }
  });

  pi.on("before_provider_request", (event: any, ctx: any) => {
    if (!managed(ctx) || !Array.isArray(event.payload?.messages)) return;
    lastRaw = event.payload; lastCtx = ctx;
    const pt = points(ctx);
    if (RUN_STUB && newRun) chooseRun(event.payload, ctx, false);   // the previous run's outputs, if the idle pass didn't get to them
    newRun = false;
    if (usage(ctx) >= pt.stub) choose(event.payload, ctx);
    const out = apply(event.payload, ctx);
    return out === event.payload ? undefined : out;
  });

  // ---- idle handling -----------------------------------------------------------------------------------
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } if (runTimer) { clearTimeout(runTimer); runTimer = null; } };
  pi.on("agent_start", async () => clear());
  pi.on("before_agent_start", async (event: any) => { if (event?.messageType === "user") newRun = true; });
  // Same summary format on every compaction path (idle, pi's threshold/overflow, manual /compact [focus]). pi passes ONE
  // event object through all session_before_compact handlers in load order (runner.emit), and pi-config loads before
  // the npm packages, so pi-prefix-cache-compaction reads the instructions set here (its patch 0001 appends them;
  // its incremental mode, which would skip them, is off). A /compact focus is kept after the format.
  pi.on("session_before_compact", (event: any, ctx: any) => {
    if (tripped && event.reason !== "manual") {
      LOG(pi, EXT, "breaker-cancel", { reason: event.reason });
      return { cancel: true };
    }
    if (!managed(ctx)) return;
    const cur = String(event.customInstructions ?? "").trim();
    if (cur.includes(SUMMARY)) return;   // the idle path passed it already
    event.customInstructions = cur ? `${SUMMARY}\nFocus: ${cur}` : SUMMARY;
    LOG(pi, EXT, "summary-format", { reason: event.reason, focus: Boolean(cur) });
  });
  pi.on("session_compact_failed", async (event: any, ctx: any) => {
    LOG(pi, EXT, "compact-failed", { reason: event?.reason, aborted: Boolean(event?.aborted),
      error: String(event?.errorMessage ?? "").slice(0, 200) });
    if (event?.aborted || tripped) return;   // a cancel (ours or Esc) is not a failure
    if (++failures < BREAKER_AT) return;
    tripped = true;
    LOG(pi, EXT, "breaker-tripped", { failures });
    try { ctx.ui?.notify?.(`compaction failed ${failures} times in a row: automatic compaction is paused for this session. /compact to retry, /handoff to start fresh.`, "warning"); } catch {}
  });
  pi.on("session_compact", async (_e: any, ctx: any) => {
    failures = 0; tripped = false;
    lastRaw = null;   // the old payload is gone: no idle stub or /compact-stub on it
    try { (pi as any).events?.emit?.(CONTEXT_LOST, { paths: "all", cwd: ctx?.cwd }); } catch {}
    const note = resumePointers(ctx);
    if (!note) return;
    LOG(pi, EXT, "resume-pointers", { chars: note.length });
    // steer: delivered before the next model call of a running agent; when idle, stored for the next prompt
    try { pi.sendMessage({ customType: TAG, content: note, display: true }, { deliverAs: "steer" }); } catch {}
  });
  pi.on("session_shutdown", async () => clear());   // /new, /handoff, /resume: no idle work on a stale ctx
  pi.on("turn_start", async () => clear());
  // handoff notice: once per session, to the user only (the tool result is not touched)
  pi.on("tool_result", async (_event: any, ctx: any) => {
    if (handoffShown || !managed(ctx)) return;
    const u = usage(ctx), pt = points(ctx);
    if (u < pt.handoff) return;
    handoffShown = true;
    const k = (n: number) => `~${Math.round(n / 1000)}K`;
    LOG(pi, EXT, "handoff-notify", { tokens: u, summaryAt: Math.round(pt.S) });
    try { ctx.ui?.notify?.(`context ${k(u)} of ${k(pt.S)}: good moment for /handoff <next task> once this task is done`, "info"); } catch {}
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    clear();
    if (event?.aborted || !isLocal(ctx)) return;
    timer = setTimeout(() => onIdle(ctx).catch((e) => console.error(`[${TAG}] idle: ${e}`)), IDLE_MS);
    (timer as any).unref?.();
    if (!RUN_STUB) return;
    runTimer = setTimeout(() => onRunIdle(ctx).catch((e) => console.error(`[${TAG}] run stub: ${e}`)), RUN_STUB_MS);
    (runTimer as any).unref?.();
  });
  async function onRunIdle(ctx: any) {
    runTimer = null;
    if (!ctx.isIdle?.() || !lastRaw) return;
    const base = String(ctx.model?.baseUrl ?? "http://127.0.0.1:8183/v1"), key = apiKey();
    if (!(await tabbyIdle(base, key))) return;          // busy: the next prompt's first request does it
    if (chooseRun(lastRaw, lastCtx, true) > 0) await prewarm(base, key);
  }

  async function tabbyIdle(base: string, key?: string): Promise<boolean> {
    try {
      const r = await fetch(`${base.replace(/\/v1\/?$/, "")}/v1/status`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
      const j: any = await r.json();
      return !(j.jobs ?? []).length;
    } catch { return false; }
  }

  /** Send the next request's prefix (stubs + later transforms, byte-identical) with 1 output token: the server caches
   *  it while nobody is waiting, so the next real request starts warm. Returns ms, or -1 on failure. */
  async function prewarm(base: string, key?: string): Promise<number> {
    const body = { ...finalizePayload(pi, lastRaw, lastCtx), max_tokens: 1, stream: false };
    delete (body as any).stream_options;
    const t0 = Date.now();
    let ok = true;
    await fetch(`${base.replace(/\/$/, "")}/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
    }).then((r) => r.text()).catch((e) => {
      ok = false;
      console.error(`[${TAG}] prewarm failed: ${e}`);
      LOG(pi, EXT, "prewarm-failed", { error: String(e?.message ?? e).slice(0, 200) });
    });
    const ms = Date.now() - t0;
    console.error(`[${TAG}] stub + prewarm done in ${(ms / 1000).toFixed(1)} s`);
    pi.appendEntry(TAG, { prewarm: true, ms });
    if (ok) LOG(pi, EXT, "prewarm", { ms });
    return ok ? ms : -1;
  }

  // ---- /compact-stub: stage 1 on demand (no summary) -----------------------------------------------------
  pi.registerCommand("compact-stub", {
    description: "Stage-1 compaction now: replace old tool outputs/images with short stubs (no summary), then pre-warm the cache",
    handler: async (_args: string, ctx: any) => {
      const say = (t: string, level = "info") => { try { ctx.ui?.notify?.(t, level); } catch {} };
      if (!managed(ctx)) return say("compact-stub: only for the local-* and remote-* providers");
      if (!ctx.isIdle?.()) return say("compact-stub: wait until the current reply is done", "warning");
      if (!lastRaw) return say("compact-stub: no request seen since pi started; send a message first", "warning");
      lastCandidate = 0;
      const freed = choose(lastRaw, ctx, MANUAL_MIN_FREE, "manual");
      if (!freed) {
        LOG(pi, EXT, "manual-skip", { candidate: lastCandidate });
        return say(`compact-stub: nothing worth stubbing (~${Math.round(lastCandidate / 1000)}K tokens in old outputs; the last ${KEEP_TOOL} are kept)`);
      }
      if (!isLocal(ctx)) return say(`compact-stub: ~${Math.round(freed / 1000)}K tokens freed (remote: no pre-warm; your next message re-reads the context)`);
      const base = String(ctx.model?.baseUrl ?? "http://127.0.0.1:8183/v1"), key = apiKey();
      if (!(await tabbyIdle(base, key))) {
        return say(`compact-stub: ~${Math.round(freed / 1000)}K tokens freed; GPU busy, no pre-warm (your next message re-reads the context)`);
      }
      say(`compact-stub: ~${Math.round(freed / 1000)}K tokens freed; pre-warming the cache...`);
      const ms = await prewarm(base, key);
      say(ms >= 0 ? `compact-stub: done, cache warm (${(ms / 1000).toFixed(1)} s)` : "compact-stub: pre-warm failed; your next message re-reads the context", ms >= 0 ? "info" : "warning");
    },
  });

  async function onIdle(ctx: any) {
    timer = null;
    if (!ctx.isIdle?.()) { LOG(pi, EXT, "idle-skip", { reason: "not-idle" }); return; }
    const base = String(ctx.model?.baseUrl ?? "http://127.0.0.1:8183/v1"), key = apiKey();
    if (!(await tabbyIdle(base, key))) { console.error(`[${TAG}] idle: GPU busy, skipped`); LOG(pi, EXT, "idle-skip", { reason: "busy" }); return; }
    const u = usage(ctx), pt = points(ctx);
    if (u >= pt.idleSummary && !tripped) {
      console.error(`[${TAG}] idle summary at ${Math.round(u / 1000)}K`);
      pi.appendEntry(TAG, { idleCompact: true, tokens: u, at: new Date().toISOString() });
      LOG(pi, EXT, "idle-summary", { tokens: u });
      ctx.compact({ customInstructions: SUMMARY, onError: (e: any) => {
        console.error(`[${TAG}] compact failed: ${e?.message}`);   // logged by the session_compact_failed handler
      } });
      return;
    }
    if (u >= pt.idleStub && lastRaw && choose(lastRaw, lastCtx) > 0) {
      await prewarm(base, key);
    }
  }
}
