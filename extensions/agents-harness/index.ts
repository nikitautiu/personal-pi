// agents-harness: guards pi-subagents launches (the `subagent` tool) against the cards in config/agents/*.md
// (generated into subagents/<name>.md) and config/agents/models.json ("spawn", "fork").
// In the parent, on a launch call (subagent with agent + task):
// - only card names (pi-subagents builtins are disabled in settings.json)
// - the start mode must be in the card's `modes` (fresh = spawn; fork via options.context: "fork");
//   a fork can't use a worktree; a card with `isolation: worktree` must be started with worktree: true
// - a `model` option naming a remote preset runs the card on that model: unknown presets and `remote: false`
//   cards are blocked; from a local session it needs the user's approval (a UI confirm)
// - strong fork nudge before the first fork per session (fork.nudge; fork.nudge_remote for a remote model)
// - nudge (soft block, repeat to pass) before the first spawn of a `nudge: true` type per session
// In a child (PI_SUBAGENT_CHILD=1, set by pi-subagents): no launching helpers.
// Env: AGENTS_DISABLE=1 (alias SPAWN_GUARD_DISABLE), PI_AGENTS_DIR (tests).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG } from "../_lib/harness.ts";
import { agentModels, agentsByName, fill, remotePresets, spawnable, splitAgent } from "../_lib/agents.ts";
import { HT, disabled } from "../_lib/harness.ts";

const isChild = () => process.env.PI_SPAWNED === "1" || process.env.PI_SUBAGENT_CHILD === "1";

/** Remote preset named by a pi-subagents `model` option ("preset", "preset/model", "provider/model"), if any. */
function remotePresetOf(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const cfg = agentModels();
  const presets = remotePresets(cfg);
  if (presets.includes(model)) return model;
  for (const p of presets) {
    const m = cfg.models?.[p] ?? {};
    if (model === `${m.provider}/${m.model}` || model === `${p}/${m.model}` || model.startsWith(`${p}/`)) return p;
    // OpenRouter ids carry their own namespace; OpenCode Go ids do not ("opencode-go/kimi-k3.1-pro" is required).
    if (m.provider !== "opencode-go" && model === m.model) return p;
  }
  return undefined;
}

export default function (pi: ExtensionAPI) {
  if (disabled("AGENTS", "SPAWN_GUARD")) return;
  const child = isChild();
  const nudged = new Set<string>();

  pi.on("session_start", async () => { nudged.clear(); });

  type Block = { block: true; reason: string };
  const blocker = (ctx: any) => (kind: string, data: Record<string, unknown>, text: string): Block =>
    (LOG(pi, "agents-harness", kind, data), { block: true, reason: `${HT(ctx)} ${text}` });

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "subagent") return;
    const input = event.input ?? {};
    if (!input.agent || !input.task || input.action) return;   // only launches; wait/status/stop pass
    const block = blocker(ctx);
    if (child) return block("child-spawn-blocked", {}, "you are a spawned helper: don't spawn agents. Do it yourself, or say in your report what needs another agent.");

    const cfg = agentModels();
    const T = { ...(cfg.spawn ?? {}) }, F = { ...(cfg.fork ?? {}) };
    const types = spawnable(agentsByName());
    const name = splitAgent(String(input.agent)).name;
    if (!types.has(name)) return block("agent-blocked", { agent: input.agent }, fill(T.unknown, { name: input.agent, names: [...types.keys()].join(", ") }));
    const type = types.get(name)!;

    const opts = input.options ?? {};
    const forkMode = (opts.context ?? input.context) === "fork";
    const worktree = !!(opts.worktree ?? input.worktree);
    const mode = forkMode ? "fork" : "spawn";
    const v = { name, mode: mode === "spawn" ? "fresh" : "fork", modes: type.modes.join(", "), description: type.description, model: type.model };

    if (!type.modes.includes(mode)) return block("mode-blocked", { agent: name, mode }, fill(T.mode_blocked, v));
    if (mode === "fork" && worktree) return block("fork-worktree", { agent: name }, fill(T.fork_worktree, v));
    if (mode === "spawn" && type.isolation === "worktree" && !worktree) return block("isolation", { agent: name }, fill(T.isolation, v));

    const requested = input.model ?? opts.model;
    const requestedStr = typeof requested === "string" ? requested : undefined;
    const preset = remotePresetOf(requestedStr);
    const remoteIds = [...new Set(remotePresets(cfg).map((p) => {
      const m = cfg.models?.[p] ?? {};
      return m.model ? (m.provider === "opencode-go" ? `${m.provider}/${m.model}` : m.model) : "";
    }).filter(Boolean))].join(", ");
    if (requested && !preset && !["inherit", "tabby"].includes(String(requested).split("/")[0])) {
      return block("model-blocked", { agent: name, model: requested },
        fill(T.model_blocked ?? `"{name}" can't run on model "{model}".`, { name, model: requested, models: remoteIds,
          names: [...types.values()].filter((a) => a.remote !== false).map((a) => a.name).join(", ") }));
    }
    if (preset && type.remote === false) {
      return block("model-blocked", { agent: name, model: preset },
        fill(T.model_blocked ?? `"{name}" can't run on model "{model}".`, { name, model: preset, models: remoteIds,
          names: [...types.values()].filter((a) => a.remote !== false).map((a) => a.name).join(", ") }));
    }
    if (requestedStr && remotePresets(cfg).includes(requestedStr)) {
      const m = cfg.models?.[requestedStr] ?? {};
      return block("model-preset", { agent: name, model: requestedStr },
        `"${requestedStr}" is a preset name; the subagent tool needs the model id (e.g. "${m.model ?? ""}") or no model — on a remote session helpers default to DeepSeek.`);
    }
    const location = preset ? String(cfg.models?.[preset]?.location ?? "remote") : (type.location ?? "local");

    if (mode === "fork") {
      const remote = location !== "local";
      const once = remote ? "fork-remote" : "fork";
      if (!nudged.has(once)) {
        nudged.add(once); nudged.add(name);
        const tok = Number(ctx.getContextUsage?.()?.tokens ?? 0);
        return block(remote ? "fork-nudge-remote" : "fork-nudge", { tokens: tok, agent: name },
          fill(remote ? F.nudge_remote : F.nudge, { ...v, k: Math.round(tok / 1000) }));
      }
    }
    if (type.nudge === true && !nudged.has(name)) {
      nudged.add(name);
      return block("nudge", { agent: name }, fill(T.nudge, v));
    }

    // Approvals (general spawn, remote-model switches) are pi-guard actions with session/project/global scopes
    // (patch 0019: spawn:<agent>[.<preset>]); the guard here only enforces the hard constraints above.
  });
}
