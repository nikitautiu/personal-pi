// compaction-manager: staged, idle-first context management for local tiers (backlog F4/B1/B6/H6).
//
// One rule for all tiers (window W from the model):  summary point S = min(0.76 W, 160K)
//   stage 1 (stub old tool outputs + old images, one batch, only if >= MIN_FREE tokens are freed):
//       idle (>= IDLE_MS, Tabby queue empty) at >= 0.50 S   |  fallback while working at >= 0.70 S
//   stage 2 (pi summary via ctx.compact, short structured snapshot):
//       idle at >= 0.85 S                                   |  fallback = pi's own trigger (reserveTokens)
// Stubbing is done on the provider payload (before_provider_request) and as a listener of the shared
// harness:finalize step (_lib), which the idle pre-warm runs too: so the pre-warm gets the same stubs AND the later
// transforms (harness-guard's tags) as the live request, byte-identical. The set of stubbed messages is persisted with appendEntry,
// so every later request stubs exactly the same messages (prefix stays stable). The session file keeps the
// full outputs. Each stub batch emits harness:context-lost {paths, cwd} (the read paths whose output went),
// and a compaction emits {paths: "all"}: context-guard, write-guard and nudges reset their per-file state.
// One-time UI notice (to the user, never the model) at HANDOFF_AT x S: good moment for /handoff <next task>
// (pi-handoff). The model-facing version acted as an exit cue (mid-task wrap-up at 65K), so the model gets nothing:
// compaction handles length on its side.
// After any compaction: one tagged message (steer) with this session's plan file (.agent/plan-<name>.md, <= 40 lines;
// the last one it wrote/edited or pi-plan saved) and the files edited this session,
// "re-read only what the next step needs" (Claude Code re-attaches plan/files after compacting).
// Every action and skip is a harness-log entry (ext compaction-manager); the custom "compaction-manager" entries
// stay as the persisted stub set.
// Env: COMPACT_TEST_SCALE (1; e.g. 0.1 to test), COMPACT_IDLE_MS (300000), COMPACT_KEEP_TOOL (10),
//      COMPACT_KEEP_IMG (2), COMPACT_MIN_FREE (20000), COMPACT_HANDOFF_AT (0.6), COMPACT_MANAGER_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { CONTEXT_LOST, FINALIZE, finalizePayload, HT, LOG, normPath } from "../_lib/harness.ts";

const PLAN_FILE = /\/\.agent\/plan[^/]*\.md$/;

const SCALE = Number(process.env.COMPACT_TEST_SCALE ?? 1);
const IDLE_MS = Number(process.env.COMPACT_IDLE_MS ?? 300000);
const KEEP_TOOL = Number(process.env.COMPACT_KEEP_TOOL ?? 10);
const KEEP_IMG = Number(process.env.COMPACT_KEEP_IMG ?? 2);
const MIN_FREE = Number(process.env.COMPACT_MIN_FREE ?? 20000) * SCALE;
const HANDOFF_AT = Number(process.env.COMPACT_HANDOFF_AT ?? 0.6);
const TAG = "compaction-manager";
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
  if (process.env.COMPACT_MANAGER_DISABLE === "1") return;
  let stubbed = new Set<string>();
  let lastRaw: any = null, lastCtx: any = null, timer: any = null, handoffShown = false;

  const points = (ctx: any) => {
    const W = Number(ctx?.model?.contextWindow ?? 131072);
    const S = Math.min(0.76 * W, 160000) * SCALE;
    return { S, stub: 0.7 * S, idleStub: 0.5 * S, idleSummary: 0.85 * S, handoff: HANDOFF_AT * S };
  };
  const usage = (ctx: any) => Number(ctx?.getContextUsage?.()?.tokens ?? 0);
  const isLocal = (ctx: any) => String(ctx?.model?.provider ?? "").startsWith("local-");

  // ---- payload transform -------------------------------------------------------------------------------
  function keyOf(m: any): string | null {
    if (m.role === "tool" && m.tool_call_id) return `t:${m.tool_call_id}`;
    if (hasImage(m.content)) return `i:${h(JSON.stringify(m.content).slice(0, 4000))}`;
    return null;
  }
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
      return k && stubbed.has(k) ? { ...m, content: stubText(m, info, HT(ctx)) } : m;
    });
    return { ...p, messages };
  }
  // choose a new batch to stub; returns tokens freed (0 = nothing done)
  function choose(p: any, ctx: any): number {
    const msgs = p.messages;
    const tools = msgs.map((m: any, i: number) => [m, i]).filter(([m]: any) => m.role === "tool");
    const keepTool = new Set(tools.slice(-KEEP_TOOL).map(([, i]: any) => i));
    const imgs = msgs.map((m: any, i: number) => [m, i]).filter(([m]: any) => hasImage(m.content) && m.role !== "system");
    const keepImg = new Set(imgs.slice(-KEEP_IMG).map(([, i]: any) => i));
    const lastUser = msgs.map((m: any) => m.role).lastIndexOf("user");
    const add: string[] = []; let freed = 0;
    msgs.forEach((m: any, i: number) => {
      const k = keyOf(m); if (!k || stubbed.has(k) || i === lastUser) return;
      if (m.role === "tool" && !keepTool.has(i)) { const t = est(textOf(m.content)); if (t > 150) { add.push(k); freed += t - 40; } }
      else if (k.startsWith("i:") && !keepImg.has(i)) { add.push(k); freed += 1200; }
    });
    if (freed < MIN_FREE) return 0;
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
    LOG(pi, TAG, "stub", { count: add.length, freed, paths });
    return freed;
  }

  pi.events.on(FINALIZE, (d: any) => { if (isLocal(d.ctx)) d.payload = apply(d.payload, d.ctx); });

  pi.on("session_start", async (_e: any, ctx: any) => {
    stubbed = new Set(); handoffShown = false;
    for (const e of ctx.sessionManager?.getEntries?.() ?? []) {
      if (e.type === "custom" && e.customType === TAG) for (const k of e.data?.stubbed ?? []) stubbed.add(k);
      if (e.type === "custom" && e.customType === "harness-log" && e.data?.ext === TAG && /^handoff-(note|notify)$/.test(e.data?.kind)) handoffShown = true;
    }
  });

  pi.on("before_provider_request", (event: any, ctx: any) => {
    if (!isLocal(ctx) || !Array.isArray(event.payload?.messages)) return;
    lastRaw = event.payload; lastCtx = ctx;
    const pt = points(ctx);
    if (usage(ctx) >= pt.stub) choose(event.payload, ctx);
    const out = apply(event.payload, ctx);
    return out === event.payload ? undefined : out;
  });

  // ---- idle handling -----------------------------------------------------------------------------------
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  pi.on("agent_start", async () => clear());
  pi.on("session_compact", async (_e: any, ctx: any) => {
    try { (pi as any).events?.emit?.(CONTEXT_LOST, { paths: "all", cwd: ctx?.cwd }); } catch {}
    const note = resumePointers(ctx);
    if (!note) return;
    LOG(pi, TAG, "resume-pointers", { chars: note.length });
    // steer: delivered before the next model call of a running agent; when idle, stored for the next prompt
    try { pi.sendMessage({ customType: TAG, content: note, display: true }, { deliverAs: "steer" }); } catch {}
  });
  pi.on("session_shutdown", async () => clear());   // /new, /handoff, /resume: no idle work on a stale ctx
  pi.on("turn_start", async () => clear());
  // handoff notice: once per session, to the user only (the tool result is not touched)
  pi.on("tool_result", async (_event: any, ctx: any) => {
    if (handoffShown || !isLocal(ctx)) return;
    const u = usage(ctx), pt = points(ctx);
    if (u < pt.handoff) return;
    handoffShown = true;
    const k = (n: number) => `~${Math.round(n / 1000)}K`;
    LOG(pi, TAG, "handoff-notify", { tokens: u, summaryAt: Math.round(pt.S) });
    try { ctx.ui?.notify?.(`context ${k(u)} of ${k(pt.S)}: good moment for /handoff <next task> once this task is done`, "info"); } catch {}
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    clear();
    if (event?.aborted || !isLocal(ctx)) return;
    timer = setTimeout(() => onIdle(ctx).catch((e) => console.error(`[${TAG}] idle: ${e}`)), IDLE_MS);
    (timer as any).unref?.();
  });

  async function tabbyIdle(base: string, key?: string): Promise<boolean> {
    try {
      const r = await fetch(`${base.replace(/\/v1\/?$/, "")}/v1/status`, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
      const j: any = await r.json();
      return !(j.jobs ?? []).length;
    } catch { return false; }
  }

  async function onIdle(ctx: any) {
    timer = null;
    if (!ctx.isIdle?.()) { LOG(pi, TAG, "idle-skip", { reason: "not-idle" }); return; }
    const base = String(ctx.model?.baseUrl ?? "http://127.0.0.1:8183/v1"), key = apiKey();
    if (!(await tabbyIdle(base, key))) { console.error(`[${TAG}] idle: GPU busy, skipped`); LOG(pi, TAG, "idle-skip", { reason: "busy" }); return; }
    const u = usage(ctx), pt = points(ctx);
    if (u >= pt.idleSummary) {
      console.error(`[${TAG}] idle summary at ${Math.round(u / 1000)}K`);
      pi.appendEntry(TAG, { idleCompact: true, tokens: u, at: new Date().toISOString() });
      LOG(pi, TAG, "idle-summary", { tokens: u });
      ctx.compact({ customInstructions: SUMMARY, onError: (e: any) => {
        console.error(`[${TAG}] compact failed: ${e?.message}`);
        LOG(pi, TAG, "compact-failed", { error: String(e?.message ?? e).slice(0, 200) });
      } });
      return;
    }
    if (u >= pt.idleStub && lastRaw && choose(lastRaw, lastCtx) > 0) {
      // pre-warm: same payload as the next real request's prefix, 1 output token, while nobody is waiting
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
        LOG(pi, TAG, "prewarm-failed", { error: String(e?.message ?? e).slice(0, 200) });
      });
      console.error(`[${TAG}] idle stub + prewarm done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      pi.appendEntry(TAG, { prewarm: true, ms: Date.now() - t0 });
      if (ok) LOG(pi, TAG, "prewarm", { ms: Date.now() - t0 });
    }
  }
}
