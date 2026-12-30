// tabby-harness: the `tabby` model's context window follows the running server (docs/spec.md, "Models live in pi").
// install.sh writes one `tabby` provider (URL + key command from its inputs, default window 131,072). At session start,
// when a Tabby model is selected, and before a run while the window is still unknown (at most every 30 s), this asks
// the server for its model card (`<baseUrl>/model`, 1.5 s timeout) and re-registers the model with the server's
// max_seq_len (maxTokens 32K from 192K windows up, 16K below, as the old local-<N>k providers had). Compaction
// (settings compaction.reserveTokens) and compaction-harness read the window, so they follow too.
// Unreachable: a status line "Tabby not reachable at <URL>" while a Tabby model is selected; nothing waits.
// Per-model cap: if the `local` preset in config/agents/models.json carries `contextWindow`, the effective window is
// min(server max_seq_len, that cap) (the server stays the hard limit).
// Logs harness-log kind "window" {window, from} and "unreachable" {url}. Env: TABBY_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";
import { agentModels, endpointOf, isTabby } from "../_lib/agents.ts";

const RETRY_MS = 30_000;
const TIMEOUT_MS = 1_500;
export const maxTokensFor = (window: number): number => (window >= 196_608 ? 32_768 : 16_384);

/** The server's context length from Tabby's model card (`/v1/model`); undefined when unknown. */
export function windowOf(card: any): number | undefined {
  const n = Number(card?.parameters?.max_seq_len ?? card?.data?.[0]?.parameters?.max_seq_len);
  return Number.isFinite(n) && n >= 4096 ? n : undefined;
}

export default function (pi: ExtensionAPI) {
  if (disabled("TABBY")) return;
  let known = 0, lastTry = 0;

  async function refresh(ctx: any, why: string) {
    const model = ctx?.model;
    if (!isTabby(model)) { try { ctx?.ui?.setStatus?.("tabby", undefined); } catch {} return; }
    lastTry = Date.now();
    const e = await endpointOf(ctx, model);
    const url = e?.base ?? String(model.baseUrl ?? "");
    let window: number | undefined;
    if (e) {
      try {
        const r = await globalThis.fetch(`${e.base}/model`, { headers: e.headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (r.ok) window = windowOf(await r.json());
      } catch {}
    }
    if (!window) {
      LOG(pi, "tabby-harness", "unreachable", { url, why });
      try { ctx?.ui?.setStatus?.("tabby", `Tabby not reachable at ${url}`); } catch {}
      return;
    }
    const cap = Number(agentModels().models?.local?.contextWindow);
    if (Number.isFinite(cap) && cap >= 4096) window = Math.min(window, cap);
    try { ctx?.ui?.setStatus?.("tabby", undefined); } catch {}
    known = window;
    if (window === model.contextWindow) return;
    LOG(pi, "tabby-harness", "window", { window, from: model.contextWindow, why });
    const all = ctx.modelRegistry?.getAvailable?.()?.filter?.((m: any) => m.provider === model.provider);
    const models = all?.length ? all : [model];
    pi.registerProvider(model.provider, {
      models: models.map((m: any) => ({ ...m, contextWindow: window, maxTokens: maxTokensFor(window!) })),
    } as any);
  }

  pi.on("session_start", async (_e: any, ctx: any) => { known = 0; await refresh(ctx, "session"); });
  pi.on("model_select", async (e: any, ctx: any) => { await refresh({ ...ctx, model: e?.model ?? ctx?.model }, "model"); });
  pi.on("before_agent_start", async (_e: any, ctx: any) => {
    if (!known && isTabby(ctx?.model) && Date.now() - lastTry >= RETRY_MS) await refresh(ctx, "retry");
  });
}
