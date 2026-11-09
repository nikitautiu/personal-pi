// thinking-harness: the model's thinking (was thinking-budget + loop-breaker, merged 2026-11-09).
// - budget.ts: per-request thinking cap sent to TabbyAPI (thinking-budget). Its before_provider_request runs before
//   compaction-harness's (manifest order).
// - loop.ts: abort a reply whose thinking repeats a passage (loop-breaker).
// Env: THINKING_DISABLE=1 (all), THINKING_BUDGET_DISABLE (alias THINK_BUDGET_DISABLE), THINKING_LOOP_DISABLE (alias
// LOOP_BREAKER_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { disabled } from "../_lib/harness.ts";
import budget from "./budget.ts";
import loop from "./loop.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("THINKING")) return;
  budget(pi);
  loop(pi);
}
