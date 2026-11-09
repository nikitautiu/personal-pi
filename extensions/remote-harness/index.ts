// remote-harness: privacy floor + per-call log for remote models (OpenRouter).
// - Every request bound for openrouter.ai (any provider: remote-*, the built-in "openrouter", a hand-made one) gets
//   the routing block from config/agents/models.json "routing" as payload.provider, with zdr: true and
//   data_collection: "deny" always on top: a request can't reach a non-ZDR endpoint even if a provider config lacks
//   compat.openRouterRouting. (pi swallows errors thrown here and sends anyway, so the guard rewrites, it can't throw.)
//   Loaded late (after every payload rewriter, before cache-harness) so nothing changes it afterwards.
// - A provider other than remote-* talking to openrouter.ai: logged once per session + a UI notice to the user.
// - Every remote reply: harness-log kind "call" {provider, model, input, cacheRead, output, cost, fromProvider}
//   (cost = what OpenRouter billed when pi got it from the response); tools/sessionstats.py sums them.
// Second layer: the OpenRouter workspace guardrail (ZDR, model allowlist, budget). Env: REMOTE_DISABLE=1 (alias REMOTE_GUARD_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";
import { agentModels } from "../_lib/agents.ts";

const FLOOR = { zdr: true, data_collection: "deny" };
const isOpenRouter = (m: any) => String(m?.provider ?? "") === "openrouter" || String(m?.baseUrl ?? "").includes("openrouter.ai");

export function routing(): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(agentModels().routing ?? {})) if (!k.startsWith("_")) r[k] = v;
  return { ...r, ...FLOOR };
}

export default function (pi: ExtensionAPI) {
  if (disabled("REMOTE", "REMOTE_GUARD")) return;
  let warned = false;
  pi.on("session_start", async () => { warned = false; });

  pi.on("before_provider_request", (event: any, ctx: any) => {
    if (!isOpenRouter(ctx?.model) || !event.payload || typeof event.payload !== "object") return;
    const prov = String(ctx.model.provider ?? "");
    if (!prov.startsWith("remote-") && !warned) {
      warned = true;
      LOG(pi, "remote-harness", "foreign-provider", { provider: prov, model: ctx.model.id });
      try { ctx.ui?.notify?.(`remote-harness: ${prov}/${ctx.model.id} is not a remote-* provider; ZDR routing forced anyway`, "warning"); } catch {}
    }
    return { ...event.payload, provider: { ...(event.payload.provider ?? {}), ...routing() } };
  });

  pi.on("message_end", async (event: any, ctx: any) => {
    const m = event?.message;
    if (m?.role !== "assistant" || !m.usage || !isOpenRouter(ctx?.model)) return;
    const u = m.usage;
    LOG(pi, "remote-harness", "call", {
      provider: ctx.model.provider, model: ctx.model.id, input: u.input ?? 0, cacheRead: u.cacheRead ?? 0,
      output: u.output ?? 0, cost: Number(u.cost?.total ?? 0), fromProvider: u.cost?.totalFromProvider === true,
    });
  });
}
