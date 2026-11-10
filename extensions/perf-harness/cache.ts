// perf-harness/cache (was cache-harness): logs every request whose prompt prefix is NOT the previous request plus appended messages, i.e. a
// prefix-cache break (the server re-processes everything from the first changed message). Loaded late (manifest),
// so it sees the final payload. Never modifies anything. harness-log kind "cache-break":
//   {index: first changed message index, of: previous message count, system: system prompt changed, tools: tool list
//    changed, expected: a stub batch or compaction announced it (harness:context-lost) since the last request}
// sessionstats.py reports expected vs unexpected breaks. Env: PERF_CACHE_DISABLE=1 (aliases CACHE_DISABLE, PREFIX_AUDIT_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHash } from "node:crypto";
import { CONTEXT_LOST, LOG, disabled } from "../_lib/harness.ts";

const hash = (v: unknown) => createHash("sha1").update(JSON.stringify(v ?? null)).digest("hex").slice(0, 12);

export default function (pi: ExtensionAPI) {
  if (disabled("PERF_CACHE", "CACHE", "PREFIX_AUDIT")) return;
  const last = new Map<string, { msgs: string[]; tools: string }>();   // per session id
  let expected = false;
  pi.events.on(CONTEXT_LOST, () => { expected = true; });
  pi.on("session_compact", async () => { expected = true; });
  pi.on("before_provider_request", (event: any, ctx: any) => {
    const p = event.payload;
    if (!p || !Array.isArray(p.messages)) return;
    const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x");
    const msgs = p.messages.map(hash), tools = hash(p.tools);
    const prev = last.get(id);
    last.set(id, { msgs, tools });
    const exp = expected; expected = false;
    if (!prev) return;
    let at = 0;
    while (at < prev.msgs.length && at < msgs.length && prev.msgs[at] === msgs[at]) at++;
    const toolsChanged = prev.tools !== tools;
    if (at === prev.msgs.length && !toolsChanged) return;          // append-only: cache-friendly
    LOG(pi, "perf-harness", "cache-break", {
      index: at, of: prev.msgs.length, system: prev.msgs[0] !== msgs[0], tools: toolsChanged, expected: exp,
      provider: ctx?.model?.provider,
    });
  });
}
