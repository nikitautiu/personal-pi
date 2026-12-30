// attention-harness: terminal bell when pi opens an extension UI prompt (pi-guard, ask_user, ...).
// One BEL per ui_prompt_start in the interactive TUI only; silent in print/JSON/RPC. No prompt content is logged.
// Env: ATTENTION_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { LOG, disabled } from "../_lib/harness.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("ATTENTION")) return;
  pi.on("ui_prompt_start", async (event: any, ctx: any) => {
    if (ctx?.mode !== "tui" || ctx?.hasUI !== true) return;
    try { process.stdout.write("\x07"); } catch {}
    LOG(pi, "attention-harness", "bell", { event: "ui_prompt_start", uiKind: event?.kind });
  });
}
