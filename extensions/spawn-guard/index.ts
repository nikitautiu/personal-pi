// spawn-guard: rules for interactive_shell spawns of pi helpers (agent types: config/agents/*.md, tools/pi-agent).
// In the parent:
// - only the agent type keys from config/agents/ (pi-interactive-shell's built-in claude/codex/cursor keys and any
//   other agent are blocked); a raw pi command must be pi-child (= the worker type, spawned)
// - per-location limits (config/agents/limits.json) counted from the pid files tools/pi-agent writes
// - nudge (soft block, repeat to pass) before the first spawn of a `nudge: true` type per session
// - strong fork nudge before the first fork per session: a fork copies the whole conversation and may re-read it cold
// pi-guard then asks for `spawn:<key>` rules that say ask (patch 0010).
// In a spawned child (PI_SPAWNED=1, set by tools/pi-agent --spawned):
// - no spawning at all (monitors and command dispatch still work, so wait-and-watch does)
// - when its first run settles, the final answer is written to .agent/reports/<session>.md and the child exits;
//   its first lines and then the path (last: the notice shows only the last few lines) are printed at exit.
//   Not after the user typed into it (an attached takeover keeps running).
// - its first request is logged (first-request: input, cacheRead, forked) to see warm vs cold forks.
// Env: SPAWN_GUARD_DISABLE=1, PI_AGENTS_DIR (tests).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HT, LOG, ensureAgentDir } from "../_lib/harness.ts";
import { agentLimits, agentsByKey, liveChildren, spawnedDir } from "../_lib/agents.ts";

const DEFAULT_TYPE = "worker";
const PI_CMD = /(^|[\s;&|/(])pi(-child|-local|-agent)?(\s|$)/;
const PI_CHILD = /(^|[\s;&|/(])pi-child(\s|$)/;
const textOf = (m: any): string =>
  typeof m?.content === "string" ? m.content
    : Array.isArray(m?.content) ? m.content.filter((c: any) => c?.type === "text").map((c: any) => c.text ?? "").join("\n") : "";

export default function (pi: ExtensionAPI) {
  if (process.env.SPAWN_GUARD_DISABLE === "1") return;
  const spawned = process.env.PI_SPAWNED === "1";
  const nudged = new Set<string>();

  pi.on("session_start", async () => { nudged.clear(); });

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "interactive_shell" || event.input?.attach) return;
    const sp = event.input?.spawn;
    const cmd = String(event.input?.command ?? "");
    if (!sp && !PI_CMD.test(cmd)) return;
    const block = (kind: string, data: Record<string, unknown>, text: string) =>
      (LOG(pi, "spawn-guard", kind, data), { block: true, reason: `${HT(ctx)} ${text}` });

    // both fields: pi-interactive-shell rejects it anyway, and pi-guard would first ask the user about the "command"
    if (sp && cmd.trim()) return block("command-and-spawn", {}, `use spawn alone: put the brief in spawn.prompt and leave out "command".`);
    if (spawned) return block("child-spawn-blocked", {}, "you are a spawned helper: don't spawn agents. Do it yourself, or say in your report what needs another agent.");

    const types = agentsByKey();
    const worker = [...types.values()].find((a) => a.name === DEFAULT_TYPE);
    let key: string;
    if (sp) {
      key = String(sp.agent ?? worker?.key ?? DEFAULT_TYPE);
      if (!types.has(key)) {
        return block("agent-blocked", { agent: key }, `unknown agent type "${key}". Only these keys: ${[...types.keys()].join(", ")} (see your instructions).`);
      }
    } else {
      if (!PI_CHILD.test(cmd)) {
        return block("raw-pi-blocked", { command: cmd.slice(0, 120) }, `start pi helpers with spawn: {agent: "<type key>", prompt: "<brief>"}, not a raw pi command: only those run as spawned helpers with the type's settings and limits.`);
      }
      key = worker?.key ?? DEFAULT_TYPE;
    }
    const type = types.get(key);
    const location = String(type?.location ?? "local");

    if (sp?.mode === "fork" && !nudged.has("fork")) {
      nudged.add("fork"); nudged.add(key);   // one warning per call is enough
      const tok = Number(ctx.getContextUsage?.()?.tokens ?? 0);
      const k = Math.round(tok / 1000), secs = Math.round(tok / 600);
      return block("fork-nudge", { tokens: tok }, `STOP: a fork copies your whole ~${k}K-token conversation into the child and may re-read all of it cold (~${secs} s; it happens when your thinking level, memory, date or working directory differ from the child's). Spawn a fresh agent with a brief instead (goal, what's ruled out, files). Fork only if the child truly needs this conversation; then call again.`);
    }
    if (type?.nudge === true && !nudged.has(key)) {
      nudged.add(key);
      return block("nudge", { agent: key }, `"${key}" is the full model (${type.description}). Do you really need it? Lookups: scout; scoped edits and checks: worker. If you do, call again (the user will be asked to approve).`);
    }

    const max = Number(agentLimits()[location] ?? 2);
    const n = liveChildren(location, unlinkSync);
    if (n >= max) return block("max-blocked", { running: n, location }, `${n} spawned ${location} agents are already running (max ${max}). Wait for one to finish (you'll be notified) or do this yourself.`);
  });

  if (!spawned) return;

  // ---- in a spawned child -----------------------------------------------------------------------------------
  let runs = 0, report = "", logged = false;
  pi.on("before_agent_start", async (event: any) => { if (event?.messageType === "user") runs++; });
  pi.on("message_end", async (event: any) => {
    const u = event?.message?.role === "assistant" ? event.message.usage : null;
    if (logged || !u) return;
    logged = true;
    LOG(pi, "spawn-guard", "first-request", { input: u.input ?? 0, cacheRead: u.cacheRead ?? 0, forked: process.env.PI_FORKED === "1", type: process.env.PI_AGENT_TYPE });
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    if (report || event?.aborted || runs !== 1) return;   // only the brief's run; a user takeover keeps the session
    const branch: any[] = ctx.sessionManager?.getBranch?.() ?? [];
    const last = [...branch].reverse().map((e) => (e?.type === "message" ? e.message : null))
      .find((m) => m?.role === "assistant" && textOf(m).trim());
    const text = textOf(last).trim() || "(no final answer)";
    try {
      const dir = join(ensureAgentDir(ctx.cwd), "reports");
      mkdirSync(dir, { recursive: true });
      report = join(dir, `${ctx.sessionManager?.getSessionId?.() ?? Date.now()}.md`);
      writeFileSync(report, text + "\n");
      LOG(pi, "spawn-guard", "report", { path: report, lines: text.split("\n").length });
    } catch (e) {
      LOG(pi, "spawn-guard", "report-failed", { error: String(e).slice(0, 200) });
      return;
    }
    // The completion notice shows the model only the last few output lines: the path goes LAST.
    const lines = text.split("\n");
    const head = lines.slice(0, 40).join("\n");
    process.once("exit", () => {
      try { process.stdout.write(`\n\n${head}\n\nREPORT (${lines.length} lines): ${report}\nRead that file for the report, not the shell log.\n`); } catch {}
    });
    ctx.shutdown?.();
  });
  process.once("exit", () => {
    try { unlinkSync(join(spawnedDir(), process.env.PI_AGENT_LOCATION ?? "local", String(process.pid))); } catch {}
  });
}
