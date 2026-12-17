// agents-harness/delegate: the model's one call for helpers, `delegate({agent, brief, mode?, model?})`.
// Prior art: Claude Code's Agent tool, the task tools of OpenCode / Qwen Code. Before, a helper was started with
// interactive_shell's nested spawn fields; the model got that call wrong, and its hints to delegate were declined
// 12 times out of 17 (sessionstats, 2026-11-10).
//
// With a UI: the tool calls interactive_shell itself (ctx.executeTool: spawn + dispatch + background), so the helper
// is an ordinary interactive-shell session: /attach, the background list, input from the main session, the shell
// archive. The nested call passes every tool_call guard (index.ts, pi-guard's spawn:<type> rules). The main session
// stays usable while the helper runs.
// Without a UI (pi -p: the benchmark, scheduled runs) interactive shell kills background sessions when the run
// settles, so the tool runs the same launcher as a plain child (`pi-agent <type> --spawned -p --mode json`, the
// pattern of pi's own subagent example) and returns the helper's final answer as its result.
//
// The report: a finished helper prints "REPORT (n lines): <path>" (index.ts). interactive shell's completion
// notice shows only the last 5 output lines, so the model used to need a turn to read that file. Now the report
// itself is delivered: on the package's `interactive-shell:transfer` event the report text is sent as one tagged
// message. While a run is going it is steered in next to the notice; when the session is idle it joins the run the
// notice starts (before_agent_start); if no run starts within FALLBACK_MS (a lost notice), it starts one itself.
// Any pi helper gets this, however it was started. Logs: started, finished, report-sent {via}.
// The `wait` tool (main session only) pauses when the model has no other work and returns a matching report
// inline; consumed reports skip the normal message so they are not delivered twice. Capped by WAIT_MAX_MS (270s).
//
// `model` (Claude Code's Agent tool has the same override) names a remote preset of config/agents/models.json: the
// type then starts under the key `<type>.<preset>` (generated into interactive-shell.json and the pi-guard rules,
// always "ask"), so tools/pi-agent runs the same card on that OpenRouter model. Without a UI nobody can approve: refused.
// Env: DELEGATE_DISABLE=1 (no tool, no report delivery), PI_AGENT_BIN (launcher, tests), DELEGATE_FALLBACK_MS,
// WAIT_MAX_MS (270000).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawn as spawnProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HT, LOG, disabled } from "../_lib/harness.ts";
import { agentsByName, remotePresets, sessionPreset, spawnable } from "../_lib/agents.ts";

// the helper's last output line; its PTY wraps at 120 columns, so the path may continue on the next line(s)
const REPORT_RE = /REPORT \((\d+) lines\): ((?:\S|\n(?=\S))+?\.md)/;
const reportPath = (output: string): string => (REPORT_RE.exec(output)?.[2] ?? "").replace(/\n/g, "");
// a scout's report is <= 25 lines by its card, but the lines are long: two real ones were 2.6K and 3.4K chars and
// got cut at the old 2.4K, so the model read the report file after all (2026-11-10)
const MAX_LINES = 60, MAX_CHARS = 6000;
const FALLBACK_MS = Number(process.env.DELEGATE_FALLBACK_MS ?? 3000);
const WAIT_MAX_MS = (() => { const n = Number(process.env.WAIT_MAX_MS ?? 270000); return Number.isFinite(n) && n >= 0 ? n : 270000; })();
const textOf = (r: any): string => (r?.content ?? []).map((c: any) => c?.text ?? "").join("\n");

/** A report cut to what a message should carry: {text, lines, cut}. */
export function clip(report: string): { text: string; lines: number; cut: boolean } {
  const all = report.trim().split("\n");
  let text = all.slice(0, MAX_LINES).join("\n");
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS).replace(/\n[^\n]*$/, "");
  return { text, lines: all.length, cut: text.length < report.trim().length };
}

interface Opts { spawned: boolean; forked: boolean; checkSpawn: (ctx: any, name: string, fork: boolean, worktree: boolean, isSpawnCall?: boolean) => Promise<{ block: true; reason: string } | undefined> }

export default function (pi: ExtensionAPI, { spawned, forked, checkSpawn }: Opts) {
  if (disabled("DELEGATE")) return;
  // a fresh helper never delegates; a fork keeps the parent's tool list (its prefix), the guard stops the call
  if (spawned && !forked) return;

  const launcher = process.env.PI_AGENT_BIN ?? fileURLToPath(new URL("../../tools/pi-agent", import.meta.url));
  const agents = new Map<string, string>();        // shell id -> agent type
  const active = new Map<string, { agent: string; startedAt: number }>();
  const waiters: { id: string; resolve: (result: any) => void }[] = [];
  const track = (id: string, agent: string) => {
    agents.set(id, agent);
    if (!active.has(id)) active.set(id, { agent, startedAt: Date.now() });
  };
  const runningList = (only = "") => [...active.entries()].filter(([id]) => !only || id === only)
    .map(([id, a]) => ({ id, agent: a.agent, ms: Date.now() - a.startedAt }));
  const settleWaiters = (id: string, result: any): boolean => {
    let hit = false;
    for (const w of [...waiters]) {
      if (w.id && w.id !== id) continue;
      w.resolve(result);
      hit = true;
    }
    return hit;
  };
  const cancelWaiters = (text: string) => {
    for (const w of [...waiters]) w.resolve({ content: [{ type: "text", text }], details: { waited: false, cancelled: true } });
  };

  // ---- the plain child (no UI) -----------------------------------------------------------------------------------
  function runChild(agent: string, fork: boolean, brief: string, ctx: any, signal: AbortSignal | undefined,
    onUpdate: ((r: any) => void) | undefined): Promise<{ text: string; turns: number; out: number; peak: number; code: number | null; path: string }> {
    return new Promise((resolve) => {
      const args = [agent, "--spawned", "-p", "--mode", "json"];
      if (fork) args.push("--fork", String(ctx?.sessionManager?.getSessionFile?.() ?? ""));
      args.push(brief);
      const child = spawnProcess(launcher, args, { cwd: ctx?.cwd, stdio: ["ignore", "pipe", "pipe"] });
      let buf = "", text = "", turns = 0, out = 0, peak = 0, path = "", err = "";
      const line = (l: string) => {
        path = reportPath(l) || path;
        if (!l.startsWith("{")) return;
        let e: any; try { e = JSON.parse(l); } catch { return; }
        const m = e?.message;
        if (e?.type !== "message_end" || m?.role !== "assistant") return;
        turns++;
        out += Number(m.usage?.output ?? 0);
        peak = Math.max(peak, Number(m.usage?.input ?? 0) + Number(m.usage?.cacheRead ?? 0));
        const parts = Array.isArray(m.content) ? m.content : [];
        const t = parts.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n").trim();
        if (t) text = t;
        const call = parts.find((c: any) => c.type === "toolCall");
        try { onUpdate?.({ content: [{ type: "text", text: `${agent}: turn ${turns}${call ? `, ${call.name}` : ""}` }], details: { turns } }); } catch {}
      };
      child.stdout.on("data", (d: Buffer) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } });
      child.stderr.on("data", (d: Buffer) => { err = (err + d).slice(-400); });
      const stop = () => { try { child.kill("SIGTERM"); } catch {} };
      signal?.addEventListener?.("abort", stop, { once: true });
      child.on("error", (e: any) => resolve({ text: `could not start the helper: ${e?.message ?? e}`, turns, out, peak, code: -1, path }));
      child.on("close", (code: number | null) => {
        if (buf) line(buf);
        signal?.removeEventListener?.("abort", stop);
        resolve({ text: text || (code ? `the helper ended without an answer (exit ${code}). ${err.trim()}` : "(no final answer)"), turns, out, peak, code, path });
      });
    });
  }

  // ---- the tool ----------------------------------------------------------------------------------------------------
  const names = [...spawnable(agentsByName()).keys()];
  const remotes = remotePresets();
  pi.registerTool({
    name: "delegate",
    label: "Delegate",
    description: "Hand a task to a helper agent with its own context. It knows only your brief and runs in the " +
      "background: keep working on non-overlapping tasks, or call `wait` / end your turn; its report arrives as a " +
      "message or from `wait`. Don't poll it or duplicate its work.",
    promptSnippet: "delegate: hand a task to a helper agent (its own context); the report comes back as a message or from wait",
    parameters: Type.Object({
      agent: Type.String({ enum: names, description: "Agent type" }),
      brief: Type.String({ minLength: 20, description: "Goal, what is ruled out, unverified guesses marked, where to look, done-when" }),
      mode: Type.Optional(Type.String({ enum: ["fresh", "fork"], description: "fork = continue this whole conversation in the helper" })),
      worktree: Type.Optional(Type.Boolean()),
      ...(remotes.length ? { model: Type.Optional(Type.String({ enum: remotes, description: "Run the helper on this remote model instead of the type's own (billed; from a local session the user is asked)" })) } : {}),
    }),
    async execute(_id: string, p: any, signal: any, onUpdate: any, ctx: any) {
      const fork = p.mode === "fork", brief = String(p.brief ?? "");
      const agent = p.model ? `${p.agent}.${p.model}` : String(p.agent);      // the start key: <type> or <type>.<preset>
      const fail = (text: string, details = {}) => ({ content: [{ type: "text", text }], details: { agent, started: false, ...details }, isError: true });
      const tools: any[] = Array.isArray(ctx?.tools) ? ctx.tools : [];
      const viaShell = ctx?.hasUI !== false && typeof ctx?.executeTool === "function" &&
        (!tools.length || tools.some((t) => (t?.name ?? t) === "interactive_shell"));
      if (viaShell) {
        const r = await ctx.executeTool("interactive_shell", {
          spawn: { agent, prompt: brief, ...(fork ? { mode: "fork" } : {}), ...(p.worktree ? { worktree: true } : {}) },
          mode: "dispatch", background: true }, { signal });
        const res = r?.result ?? r;                  // the nested call's result (pi wraps it with the call)
        const text = textOf(res);
        if (r?.isError || res?.isError) return fail(text);
        const id = String(res?.details?.sessionId ?? /\(id: ([\w-]+)\)/.exec(text)?.[1] ?? "");
        if (id) track(id, agent);
        LOG(pi, "agents-harness", "delegate-started", { agent, mode: fork ? "fork" : "fresh", id, lane: "shell", brief: brief.length });
        return { content: [{ type: "text", text: `Started ${agent}${id ? ` "${id}"` : ""} in the background. Continue with non-overlapping work, ` +
          `or call \`wait\` / end your turn. Don't poll it or do its work yourself; its report arrives as a message or from \`wait\`.` }], details: { agent, id, started: true } };
      }
      // no UI: check what the interactive_shell guards would have checked, then run it here and wait
      const remoteSession = !!sessionPreset();   // OpenRouter -> OpenRouter needs no approval
      if ((p.model && !remoteSession) || spawnable(agentsByName()).get(agent)?.spawn === "ask") return fail(`${HT(ctx)} "${agent}" needs the user's approval, which is not available in this run. Use a type that does not, or do it yourself.`);
      const blocked = await checkSpawn(ctx, agent, fork, !!p.worktree, false);
      if (blocked) return fail(blocked.reason);
      LOG(pi, "agents-harness", "delegate-started", { agent, mode: fork ? "fork" : "fresh", lane: "child", brief: brief.length });
      const t0 = Date.now();
      const r = await runChild(agent, fork, brief, ctx, signal, onUpdate);
      const c = clip(r.text);
      LOG(pi, "agents-harness", "delegate-finished", { agent, lane: "child", ms: Date.now() - t0, turns: r.turns, out: r.out, peak: r.peak, lines: c.lines, exit: r.code });
      const more = c.cut && r.path ? `\n[first part of ${c.lines} lines; the rest: ${r.path}]` : "";
      return { content: [{ type: "text", text: `Report of ${agent} (${r.turns} turns):\n${c.text}${more}` }],
        details: { agent, started: true, turns: r.turns, exit: r.code }, ...(r.code ? { isError: true } : {}) };
    },
  });

  if (spawned) return;

  // ---- the report of a helper that ran through interactive shell ----------------------------------------------------
  let pending: { id: string; content: string }[] = [];
  let running = false, timer: any = null, lastCtx: any = null;
  const sent = (via: string, n: number) => LOG(pi, "agents-harness", "delegate-report-sent", { via, reports: n });
  const message = (items: typeof pending) => ({ customType: "delegate-report", display: true, content: items.map((x) => x.content).join("\n\n") });

  pi.on("session_start", async (_e: any, ctx: any) => {
    agents.clear(); active.clear(); cancelWaiters("Wait cancelled: session restarted.");
    pending = []; running = false; lastCtx = ctx;
  });
  pi.on("agent_start", async (_e: any, ctx: any) => { running = true; lastCtx = ctx; });
  pi.on("agent_settled", async (_e: any, ctx: any) => { running = false; lastCtx = ctx; });
  pi.on("tool_result", async (event: any) => {
    if (event.toolName !== "interactive_shell" || !event.input?.spawn || event.isError) return;
    const id = event.details?.sessionId ?? /\(id: ([\w-]+)\)/.exec(textOf(event))?.[1];
    if (id) track(String(id), String(event.input.spawn.agent ?? "worker"));
  });

  pi.events.on("interactive-shell:transfer", (d: any) => {
    const id = String(d?.sessionId ?? "");
    active.delete(id);
    const file = reportPath((d?.completionOutput?.lines ?? []).join("\n"));
    const agent = agents.get(id) ?? "helper";
    if (!file) {
      if (agents.has(id)) LOG(pi, "agents-harness", "delegate-finished", { agent, id, lane: "shell", report: false, reason: d?.completionReason });
      settleWaiters(id, { content: [{ type: "text", text: `${HT(lastCtx)} helper "${id}" finished without a report (${d?.completionReason ?? "unknown"}).` }],
        details: { waited: true, reports: 0, id, running: active.size }, isError: true });
      return;
    }
    let report = "";
    try { report = readFileSync(file, "utf8"); } catch {
      LOG(pi, "agents-harness", "delegate-finished", { agent, id, lane: "shell", report: false, reason: "report file unreadable" });
      settleWaiters(id, { content: [{ type: "text", text: `${HT(lastCtx)} helper "${id}" finished, but its report file could not be read: ${file}` }],
        details: { waited: true, reports: 0, id, running: active.size }, isError: true });
      return;
    }
    const c = clip(report);
    LOG(pi, "agents-harness", "delegate-finished", { agent, id, lane: "shell", report: true, lines: c.lines });
    const head = c.cut ? `first part of its ${c.lines}-line report (the rest: ${file})` : "its full report (no need to read the report file or the shell log)";
    const item = { id, content: `${HT(lastCtx)} ${agent} "${id}" finished; ${head}:\n${c.text}` };
    if (settleWaiters(id, { content: [{ type: "text", text: item.content }], details: { waited: true, reports: 1, id, running: active.size } })) {
      sent("wait", 1);
      return;
    }
    if (running) { try { pi.sendMessage(message([item])); sent("steer", 1); } catch {} return; }   // steered in next to the notice
    pending.push(item);
    clearTimeout(timer);
    timer = setTimeout(() => {                       // no run started: the notice was lost
      if (!pending.length) return;
      const items = pending; pending = [];
      try { pi.sendMessage(message(items), { triggerTurn: true }); sent("fallback", items.length); } catch {}
    }, FALLBACK_MS);
    timer.unref?.();
  });

  pi.on("before_agent_start", async () => {
    if (!pending.length) return;
    const items = pending; pending = [];
    clearTimeout(timer);
    sent("run", items.length);
    return { message: message(items) };
  });

  pi.registerTool({
    name: "wait",
    label: "Wait",
    description: "Pause until a background helper started by delegate finishes. Call only when you have no other " +
      "work; returns the report inline, or lists helpers still running after ~4.5 min. Don't poll or duplicate its work.",
    promptSnippet: "wait: pause until a background helper finishes; returns its report inline (only when nothing else to do)",
    parameters: Type.Object({
      sessionId: Type.Optional(Type.String({ description: "Helper session id to wait for (omit to wait for any running helper)" })),
    }),
    async execute(_id: string, p: any, signal: any, _onUpdate: any, _ctx: any) {
      const wanted = String(p?.sessionId ?? "").trim();
      const now = runningList(wanted);
      if (!now.length) {
        const text = wanted ? `No running helper with session id "${wanted}".` : "No background helpers are running.";
        LOG(pi, "agents-harness", "wait-returned", { id: wanted || null, ms: 0, remaining: active.size, reports: 0, reason: "none" });
        return { content: [{ type: "text", text }], details: { waited: false, reports: 0, running: 0 } };
      }
      const maxMs = WAIT_MAX_MS;
      const t0 = Date.now();
      LOG(pi, "agents-harness", "wait-started", { id: wanted || null, running: active.size, maxMs });
      return await new Promise((resolve) => {
        let done = false, timer: any = null;
        const finish = (result: any, kind: string, extra: Record<string, unknown> = {}) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener?.("abort", onAbort);
          const i = waiters.indexOf(waiter);
          if (i >= 0) waiters.splice(i, 1);
          LOG(pi, "agents-harness", kind, { id: wanted || null, ms: Date.now() - t0, remaining: active.size, ...extra });
          resolve(result);
        };
        const waiter = { id: wanted, resolve: (result: any) => finish(result, "wait-returned", { reports: result?.details?.reports ?? (result?.isError ? 0 : 1) }) };
        const onAbort = () => finish({ content: [{ type: "text", text: "Wait cancelled." }], details: { waited: false, cancelled: true } }, "wait-cancelled");
        if (signal?.aborted) return onAbort();
        timer = setTimeout(() => {
          const rs = runningList(wanted);
          const text = rs.length
            ? `Still running after ${Math.round(maxMs / 1000)}s: ${rs.map((x) => `${x.agent} "${x.id}" (${Math.round(x.ms / 1000)}s)`).join(", ")}. Call \`wait\` again when you have nothing else to do.`
            : "No background helpers are running.";
          finish({ content: [{ type: "text", text }], details: { waited: false, timedOut: true, running: rs } }, "wait-timeout", { running: rs.length });
        }, maxMs);
        waiters.push(waiter);
        signal?.addEventListener?.("abort", onAbort, { once: true });
      });
    },
  });

  pi.on("session_shutdown", async () => { clearTimeout(timer); cancelWaiters("Wait cancelled: session closed."); });
}
