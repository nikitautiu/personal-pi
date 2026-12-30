// remote-harness: privacy floor + per-call log for remote models (OpenRouter).
// - Every request bound for openrouter.ai (any provider: remote-*, the built-in "openrouter", a hand-made one) gets
//   the routing block from config/agents/models.json "routing" (plus the model's preset `routing` override, if any)
//   as payload.provider, with zdr: true and data_collection: "deny" always on top: a request can't reach a non-ZDR endpoint even if a provider config lacks
//   compat.openRouterRouting. The block's `order` pins the upstream providers so a session keeps its prompt cache
//   (a request that names its own order keeps it). (pi swallows errors thrown here and sends anyway, so the guard rewrites, it can't throw.)
//   Loaded late (after every payload rewriter, before perf-harness) so nothing changes it afterwards.
// - A provider other than remote-* talking to openrouter.ai: logged once per session + a UI notice to the user.
// - Every remote reply: harness-log kind "call" {provider, model, input, cacheRead, output, cost, fromProvider}
//   (cost = what OpenRouter billed when pi got it from the response); tools/sessionstats.py sums them.
//   Side calls of a remote session (_lib/side-call.ts) never pass these hooks: they add the same routing block
//   themselves (`remoteRouting`, _lib/agents.ts) and log their own cost as `side-call:call`.
// Second layer: the OpenRouter workspace guardrail (ZDR, model allowlist, budget). Env: REMOTE_DISABLE=1 (alias REMOTE_GUARD_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";
import { isOpenCode, isOpenRouter, remoteRouting, withRouting } from "../_lib/agents.ts";

export const routing = (modelId = ""): Record<string, unknown> => remoteRouting(modelId);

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
    return { ...event.payload, provider: withRouting(event.payload.provider, String(ctx?.model?.id ?? "")) };
  });

  pi.on("message_end", async (event: any, ctx: any) => {
    const m = event?.message;
    if (m?.role !== "assistant" || !m.usage || !(isOpenRouter(ctx?.model) || isOpenCode(ctx?.model))) return;
    const u = m.usage;
    LOG(pi, "remote-harness", "call", {
      provider: ctx.model.provider, model: ctx.model.id, input: u.input ?? 0, cacheRead: u.cacheRead ?? 0,
      output: u.output ?? 0, cost: Number(u.cost?.total ?? 0), fromProvider: u.cost?.totalFromProvider === true,
    });
  });
}
