// read-harness: what reads put in context (was context-guard + edit-hint's missing-file hint, merged 2026-11-09).
// - guard.ts: read limit 200, unchanged re-read stub, generated/lock files need an offset, limit cue, `rg | head`
//   (local copy of pi-mono-context-guard, MIT: LICENCE.md).
// - missing.ts: a read of a missing file lists same-name files in the project.
// Env: READ_DISABLE=1 (all), READ_GUARD_DISABLE (alias CONTEXT_GUARD_DISABLE), READ_MISSING_DISABLE (alias
// EDIT_HINT_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { disabled } from "../_lib/harness.ts";
import guard from "./guard.ts";
import missing from "./missing.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("READ")) return;
  guard(pi);
  missing(pi);
}
