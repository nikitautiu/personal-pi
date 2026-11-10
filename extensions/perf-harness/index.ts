// perf-harness: observers only, nothing here changes a request or a result (cache-harness until 2026-11-10).
// - cache.ts: logs every prefix-cache break (was cache-harness).
// - turns.ts: one timing/size log per model turn, for `tools/sessionstats.py --perf`.
// Loaded late (manifest) so both see the final payload.
// Env: PERF_DISABLE=1 (all), PERF_CACHE_DISABLE (aliases CACHE_DISABLE, PREFIX_AUDIT_DISABLE), PERF_TURNS_DISABLE.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { disabled } from "../_lib/harness.ts";
import cache from "./cache.ts";
import turns from "./turns.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("PERF")) return;
  cache(pi);
  turns(pi);
}
