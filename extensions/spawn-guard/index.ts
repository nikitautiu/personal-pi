// spawn-guard: mechanical limits for interactive_shell spawns of pi children.
// - at most MAX children running at once (counts pi processes using provider local-child)
// - fork only when the parent context is small (a 64K child of a big parent compacts immediately)
// - spawned agents are pi only (user 2026-11-08): structured spawns of other agents (claude, codex, cursor: built-in
//   keys of pi-interactive-shell, unchecked by pi-guard because they carry no command) are blocked, and a raw pi
//   command must go through pi-child (its provider is what the limit counts; it also sets PI_GUARD_NO_ASK)
// Env: SPAWN_MAX (2), SPAWN_FORK_MAX_TOKENS (40000), SPAWN_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { HT, LOG } from "../_lib/harness.ts";

const MAX = Number(process.env.SPAWN_MAX ?? 2);
const FORK_MAX = Number(process.env.SPAWN_FORK_MAX_TOKENS ?? 40000);

function runningChildren(): Promise<number> {
  return new Promise((res) => execFile("pgrep", ["-fc", "[p]i .*--provider local-child"], (_e, out) => res(Number(String(out).trim()) || 0)));
}

export default function (pi: ExtensionAPI) {
  if (process.env.SPAWN_GUARD_DISABLE === "1") return;
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "interactive_shell") return;
    const sp = event.input?.spawn;
    if (event.input?.attach) return;
    if (sp && (sp.agent ?? "pi") !== "pi") {
      LOG(pi, "spawn-guard", "agent-blocked", { agent: sp.agent });
      return { block: true, reason: `${HT(ctx)} only pi agents can be spawned here (not ${sp.agent}). Use spawn: {agent: "pi"} with a short brief, or do it yourself.` };
    }
    const cmd = String(event.input?.command ?? "");
    const isPi = sp ? true : /(^|[\s;&|/(])pi(-child|-local)?(\s|$)/.test(cmd);
    if (!isPi) return;
    if (!sp && !/(^|[\s;&|/(])pi-child(\s|$)/.test(cmd)) {
      LOG(pi, "spawn-guard", "raw-pi-blocked", { command: cmd.slice(0, 120) });
      return { block: true, reason: `${HT(ctx)} start pi helpers with spawn: {agent: "pi", prompt: "<brief>"} (or the pi-child command), not a raw pi command: only those run as spawned helpers with the child limits.` };
    }
    if (sp?.mode === "fork") {
      const tok = ctx.getContextUsage?.()?.tokens ?? 0;
      if (tok > FORK_MAX) return (LOG(pi, "spawn-guard", "fork-blocked", { tokens: tok }), { block: true, reason: `${HT(ctx)} fork would copy your ${Math.round(tok / 1000)}K-token context into a 64K child (it would compact at once). Use a fresh spawn with a short brief: goal, what's ruled out, files.` });
    }
    const n = await runningChildren();
    if (n >= MAX) return (LOG(pi, "spawn-guard", "max-blocked", { running: n }), { block: true, reason: `${HT(ctx)} ${n} spawned pi sessions are already running (max ${MAX}); they share one GPU. Wait for one to finish or do this yourself.` });
  });
}
