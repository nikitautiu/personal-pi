// agents-harness: spawned pi helpers (agent types: config/agents/*.md + models.json, launched by tools/pi-agent).
// The model starts one with the `delegate` tool (delegate.ts), which calls interactive_shell underneath; the rules
// below apply to that nested call and to a direct interactive_shell spawn alike. All texts come from
// config/agents/models.json ("spawn", "fork").
// In the parent:
// - only the agent type names (pi-interactive-shell's built-in claude/codex/cursor keys and any other agent are
//   blocked); a raw pi command must be pi-child (= worker, spawned)
// - the start mode must be in the card's `modes` (fresh = "spawn"); a fork can't use a worktree; a card with
//   `isolation: worktree` must be spawned with worktree: true
// - a start key `<type>.<preset>` (delegate's `model` option) runs the card on that remote preset: counted and
//   noted as remote; unknown presets and `remote: false` cards are blocked
// - per-location limits (models.json "limits") counted from the pid files tools/pi-agent writes
// - strong fork nudge before the first fork per session (fork.nudge; fork.nudge_remote for a remote model)
// - nudge (soft block, repeat to pass) before the first spawn of a `nudge: true` type per session
// pi-guard then asks for `spawn:<name>` rules that say ask (patch 0010; remote types are always ask).
// In a spawned child (PI_SPAWNED=1, set by tools/pi-agent --spawned):
// - no spawning at all (monitors and command dispatch still work, so wait-and-watch does)
// - in a fork (PI_FORKED=1): tools outside the card's tools/disallowedTools are blocked (a fork keeps the
//   parent's prefix, so its tool list is the parent's; the fork message names the allowed ones)
// - when its first run settles, the final answer is written to .agent/reports/<session>.md and the child exits;
//   its first lines and then the path (last: the notice shows only the last few lines) are printed at exit;
//   the parent's delegate.ts picks the path up and delivers the report text as a message.
//   Not after the user typed into it (an attached takeover keeps running).
// - its first request is logged (first-request: input, cacheRead, forked) to see warm vs cold forks.
// - turn cap (card maxTurns, else models.json turns.default; a turn = one model response + its tool calls), brief's
//   run only: a warn note at max - min(warn_before, max/3), every tool call blocked from max on, aborted after `grace` more
//   turns; the last answer is still written as the report, with a note on top. Logged: max-turns-warn/-stop/-abort.
// Env: AGENTS_DISABLE=1 (alias SPAWN_GUARD_DISABLE), PI_AGENTS_DIR (tests).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HT, LOG, ensureAgentDir, disabled } from "../_lib/harness.ts";
import { agentModels, agentsByName, spawnable, fill, liveChildren, maxTurnsOf, remotePresets, spawnedDir, splitAgent, toolAllowed } from "../_lib/agents.ts";
import delegate from "./delegate.ts";

const DEFAULT_TYPE = "worker";
const PI_CMD = /(^|[\s;&|/(])pi(-child|-local|-agent)?(\s|$)/;
const PI_CHILD = /(^|[\s;&|/(])pi-child(\s|$)/;
const textOf = (m: any): string =>
  typeof m?.content === "string" ? m.content
    : Array.isArray(m?.content) ? m.content.filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("\n") : "";

export default function (pi: ExtensionAPI) {
  if (disabled("AGENTS", "SPAWN_GUARD")) return;
  const spawned = process.env.PI_SPAWNED === "1";
  const forked = spawned && process.env.PI_FORKED === "1";
  const nudged = new Set<string>();
  const TT = agentModels().turns ?? {};
  const maxTurns = spawned ? maxTurnsOf(agentsByName().get(process.env.PI_AGENT_TYPE || DEFAULT_TYPE)) : 0;
  let turns = 0, runs = 0, capped = false;

  // The session's model -> env for children (interactive-shell spawns inherit process.env): a `model: inherit` type
  // started from a remote session runs on the same remote preset and window (tools/pi-agent, tools/pi-remote).
  const syncPreset = (model: any) => {
    const prov = String(model?.provider ?? "");
    const preset = prov.startsWith("remote-") &&
      Object.entries(agentModels().models ?? {}).find(([, p]: any) => p?.location === "remote" && p?.model === model?.id)?.[0];
    if (preset) { process.env.PI_SESSION_PRESET = preset; process.env.PI_REMOTE_CTX = prov === "remote-1m" ? "1m" : "256k"; }
    else { delete process.env.PI_SESSION_PRESET; delete process.env.PI_REMOTE_CTX; }
  };
  pi.on("session_start", async (_e: any, ctx: any) => { nudged.clear(); if (!spawned) syncPreset(ctx?.model); });
  pi.on("model_select", async (event: any) => { if (!spawned) syncPreset(event?.model); });

  type Block = { block: true; reason: string };
  const blocker = (ctx: any) => (kind: string, data: Record<string, unknown>, text: string): Block =>
    (LOG(pi, "agents-harness", kind, data), { block: true, reason: `${HT(ctx)} ${text}` });

  /** May this type be started this way now? The card's modes and isolation, the fork and full-model notes (once per
   *  session, the repeat passes) and the per-location limits (over the limit a UI session asks once per call). Used
   *  for interactive_shell spawns and by delegate's own child lane (no UI: the limit blocks). `key` is a type name
   *  or `<type>.<preset>` (the type on a remote model). */
  async function checkSpawn(ctx: any, key: string, forkMode: boolean, worktree: boolean, isSpawnCall = true): Promise<Block | undefined> {
    const block = blocker(ctx);
    if (spawned) return block("child-spawn-blocked", {}, "you are a spawned helper: don't spawn agents. Do it yourself, or say in your report what needs another agent.");
    const cfg = agentModels();
    const T = { ...(cfg.spawn ?? {}) }, F = { ...(cfg.fork ?? {}) };
    const types = spawnable(agentsByName());
    const { name, preset } = splitAgent(key);
    if (!types.has(name)) return block("agent-blocked", { agent: key }, fill(T.unknown, { name: key, names: [...types.keys()].join(", ") }));
    const type = types.get(name)!;
    const remotes = remotePresets(cfg);
    if (preset && (!remotes.includes(preset) || type.remote === false)) {
      return block("model-blocked", { agent: name, model: preset },
        fill(T.model_blocked ?? `"{name}" can't run on model "{model}".`, { name, model: preset, models: remotes.join(", "),
          names: [...types.values()].filter((a) => a.remote !== false).map((a) => a.name).join(", ") }));
    }
    const parentPreset = process.env.PI_SESSION_PRESET ?? "";
    const inherited = type.model === "inherit" && remotes.includes(parentPreset) ? parentPreset : "";
    const remotePreset = preset || inherited;
    const location = remotePreset ? "remote" : (type?.location ?? "local");
    const mode = forkMode ? "fork" : "spawn";
    const v = { name, mode: mode === "spawn" ? "fresh" : "fork", modes: type.modes.join(", "), description: type.description, model: remotePreset || type.model };

    if (!type.modes.includes(mode)) return block("mode-blocked", { agent: name, mode }, fill(T.mode_blocked, v));
    if (mode === "fork" && worktree) return block("fork-worktree", { agent: name }, fill(T.fork_worktree, v));
    if (mode === "spawn" && type.isolation === "worktree" && isSpawnCall && !worktree) return block("isolation", { agent: name }, fill(T.isolation, v));

    if (mode === "fork") {
      const remote = location !== "local";
      const once = remote ? "fork-remote" : "fork";
      if (!nudged.has(once)) {
        nudged.add(once); nudged.add(name);   // one warning per call is enough
        const tok = Number(ctx.getContextUsage?.()?.tokens ?? 0);
        return block(remote ? "fork-nudge-remote" : "fork-nudge", { tokens: tok, agent: name },
          fill(remote ? F.nudge_remote : F.nudge, { ...v, k: Math.round(tok / 1000) }));
      }
    }
    if (type.nudge === true && !nudged.has(name)) {
      nudged.add(name);
      return block("nudge", { agent: name }, fill(T.nudge, v));
    }

    const max = Number(cfg.limits?.[location] ?? 3);
    const n = liveChildren(location, unlinkSync);
    if (n < max) return;
    // over the cap is the user's call, not a hard stop: ask (one question per call), stay blocked when they say no
    let yes = false;
    if (ctx?.hasUI !== false && typeof ctx?.ui?.confirm === "function") {
      try { yes = await ctx.ui.confirm("Spawn over the limit", fill(T.max_ask ?? `{n} {location} helpers are already running (max {max}). Start "{name}" anyway?`,
        { ...v, n, location, max })); } catch {}
    }
    if (!yes) return block("max-blocked", { running: n, location }, fill(T.max, { n, location, max }));
    LOG(pi, "agents-harness", "max-approved", { running: n, location, agent: name });
  }

  delegate(pi, { spawned, forked, checkSpawn });

  pi.on("tool_call", async (event: any, ctx: any) => {
    const block = blocker(ctx);

    if (spawned && maxTurns && turns >= maxTurns && runs === 1) {
      return block("max-turns-stop", { turns, max: maxTurns, tool: event.toolName }, fill(TT.stop ?? "Turn limit reached ({max}).", { max: maxTurns }));
    }
    if (forked && event.toolName !== "interactive_shell") {
      const me = agentsByName().get(String(process.env.PI_AGENT_TYPE ?? ""));
      if (me && !toolAllowed(me, event.toolName)) {
        return block("fork-tool-blocked", { tool: event.toolName, agent: me.name },
          fill(agentModels().fork?.blocked_tool ?? "{tool} is not available to you as {name}.", { tool: event.toolName, name: me.name }));
      }
      return;
    }
    if (event.toolName !== "interactive_shell" || event.input?.attach) return;
    const sp = event.input?.spawn;
    const cmd = String(event.input?.command ?? "");
    if (!sp && !PI_CMD.test(cmd)) return;

    // both fields: pi-interactive-shell rejects it anyway, and pi-guard would first ask the user about the "command"
    if (sp && cmd.trim()) return block("command-and-spawn", {}, `use spawn alone: put the brief in spawn.prompt and leave out "command".`);
    if (spawned) return checkSpawn(ctx, "", false, false);

    const types = spawnable(agentsByName());
    let name: string;
    if (sp) {
      name = String(sp.agent ?? DEFAULT_TYPE);
    } else {
      if (!PI_CHILD.test(cmd)) {
        return block("raw-pi-blocked", { command: cmd.slice(0, 120) }, `start pi helpers with delegate({agent: "<type>", brief: "..."}), not a raw pi command: only those run as spawned helpers with the type's settings and limits.`);
      }
      name = DEFAULT_TYPE;
    }
    if (sp && !event.parentToolCallId && types.has(splitAgent(name).name)) LOG(pi, "agents-harness", "direct-spawn", { agent: name });   // the old form, not through delegate
    return checkSpawn(ctx, name, sp?.mode === "fork", !!sp?.worktree, !!sp);
  });

  if (!spawned) return;

  // ---- in a spawned child -----------------------------------------------------------------------------------
  let report = "", logged = false;
  pi.on("before_agent_start", async (event: any) => { if (event?.messageType === "user") runs++; });
  pi.on("turn_end", async (event: any, ctx: any) => {
    if (!maxTurns || runs !== 1) return;
    turns++;
    const warnAt = maxTurns - Math.min(Number(TT.warn_before ?? 5), Math.floor(maxTurns / 3));   // small caps: warn late, not at turn 3
    if (turns === warnAt && warnAt > 0) {
      LOG(pi, "agents-harness", "max-turns-warn", { turns, max: maxTurns });
      return { entries: [...(event.entries ?? []), { type: "custom_message", customType: "spawn-guard", display: true,
        content: `${HT(ctx)} ${fill(TT.warn ?? "{left} turns left.", { left: maxTurns - turns, max: maxTurns })}` }] };
    }
    if (turns >= maxTurns + Number(TT.grace ?? 2) && (event.toolResults?.length ?? 0) > 0 && !capped) {
      capped = true;
      LOG(pi, "agents-harness", "max-turns-abort", { turns, max: maxTurns });
      ctx.abort?.();
    }
  });
  pi.on("message_end", async (event: any) => {
    const u = event?.message?.role === "assistant" ? event.message.usage : null;
    if (logged || !u) return;
    logged = true;
    LOG(pi, "agents-harness", "first-request", { input: u.input ?? 0, cacheRead: u.cacheRead ?? 0, forked, type: process.env.PI_AGENT_TYPE });
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    if (report || (event?.aborted && !capped) || runs !== 1) return;   // only the brief's run; a user takeover keeps the session
    const branch: any[] = ctx.sessionManager?.getBranch?.() ?? [];
    const last = [...branch].reverse().map((e) => (e?.type === "message" ? e.message : null))
      .find((m) => m?.role === "assistant" && textOf(m).trim());
    let text = textOf(last).trim() || "(no final answer)";
    if (maxTurns && turns >= maxTurns) text = `${fill(TT.report_note ?? "(stopped at the turn limit of {max})", { max: maxTurns })}\n\n${text}`;
    try {
      const dir = join(ensureAgentDir(ctx.cwd), "reports");
      mkdirSync(dir, { recursive: true });
      report = join(dir, `${ctx.sessionManager?.getSessionId?.() ?? Date.now()}.md`);
      writeFileSync(report, text + "\n");
      LOG(pi, "agents-harness", "report", { path: report, lines: text.split("\n").length });
    } catch (e) {
      LOG(pi, "agents-harness", "report-failed", { error: String(e).slice(0, 200) });
      return;
    }
    // The completion notice shows the model only the last few output lines: the path goes LAST.
    const lines = text.split("\n");
    const head = lines.slice(0, 40).join("\n");
    process.once("exit", () => {
      try { process.stdout.write(`\n\n${head}\n\nREPORT (${lines.length} lines): ${report}\nThe report text follows as a message; the shell log is not the report.\n`); } catch {}
    });
    ctx.shutdown?.();
  });
  process.once("exit", () => {
    try { unlinkSync(join(spawnedDir(), process.env.PI_AGENT_LOCATION ?? "local", String(process.pid))); } catch {}
  });
}
