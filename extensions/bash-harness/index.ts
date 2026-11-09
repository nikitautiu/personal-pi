// bash-harness: bash output and failures (was bash-cap + bash-hints, merged 2026-11-09).
// - cap.ts: output over ~12 KB cut to start + end, full output saved to a file (bash-cap).
// - hints.ts: fix cards for failed commands, HTTP error pages, default timeout (bash-hints).
// Parts register in this order (tool_result handlers chain: cap runs before hints, as before).
// Env: BASH_DISABLE=1 (all), BASH_CAP_DISABLE, BASH_HINT_DISABLE (alias BASH_HINTS_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { disabled } from "../_lib/harness.ts";
import cap from "./cap.ts";
import hints from "./hints.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("BASH")) return;
  cap(pi);
  hints(pi);
}
