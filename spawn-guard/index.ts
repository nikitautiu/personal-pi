// spawn-guard: mechanical limits for interactive_shell spawns of pi children.
// - at most MAX children running at once (counts pi processes using provider local-child)
// - fork only when the parent context is small (a 64K child of a big parent compacts immediately)
// Env: SPAWN_MAX (2), SPAWN_FORK_MAX_TOKENS (40000), SPAWN_GUARD_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";

const MAX = Number(process.env.SPAWN_MAX ?? 2);
const FORK_MAX = Number(process.env.SPAWN_FORK_MAX_TOKENS ?? 40000);

function runningChildren(): Promise<number> {
  return new Promise((res) => execFile("pgrep", ["-fc", "[p]i .*--provider local-child"], (_e, out) => res(Number(String(out).trim()) || 0)));
}

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.SPAWN_GUARD_DISABLE === "1") return;
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "interactive_shell") return;
    const sp = event.input?.spawn;
    const isPi = sp ? (sp.agent ?? "pi") === "pi" || sp.mode === "fork" : /\bpi(-child|-local)?\b/.test(String(event.input?.command ?? ""));
    if (!isPi || event.input?.attach) return;
    if (sp?.mode === "fork") {
      const tok = ctx.getContextUsage?.()?.tokens ?? 0;
      if (tok > FORK_MAX) return (LOG(pi, "spawn-guard", "fork-blocked", { tokens: tok }), { block: true, reason: `${HT(ctx)} fork would copy your ${Math.round(tok / 1000)}K-token context into a 64K child (it would compact at once). Use a fresh spawn with a short brief: goal, what's ruled out, files.` });
    }
    const n = await runningChildren();
    if (n >= MAX) return (LOG(pi, "spawn-guard", "max-blocked", { running: n }), { block: true, reason: `${HT(ctx)} ${n} spawned pi sessions are already running (max ${MAX}); they share one GPU. Wait for one to finish or do this yourself.` });
  });
}
