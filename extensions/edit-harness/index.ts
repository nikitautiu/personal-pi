// edit-harness: file edits and writes (was path-guard + write-guard + edit-hint + syntax-check, merged 2026-11-09).
// - path.ts: first write/edit outside the project blocked once (path-guard).
// - write.ts: full write over an unread or big existing file blocked once (write-guard).
// - hint.ts: a failed edit gets the closest lines (edit-hint).
// - syntax.ts: parse check after edit/write (syntax-check).
// Guards first (path before write; both before pi-guard in the manifest), then the result notes.
// Env: EDIT_DISABLE=1 (all), EDIT_PATH_DISABLE (alias PATH_GUARD_DISABLE), EDIT_WRITE_DISABLE (alias
// WRITE_GUARD_DISABLE), EDIT_HINT_DISABLE, EDIT_SYNTAX_DISABLE (alias SYNTAX_CHECK_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { disabled } from "../_lib/harness.ts";
import path from "./path.ts";
import write from "./write.ts";
import hint from "./hint.ts";
import syntax from "./syntax.ts";

export default function (pi: ExtensionAPI) {
  if (disabled("EDIT")) return;
  path(pi);
  write(pi);
  hint(pi);
  syntax(pi);
}
