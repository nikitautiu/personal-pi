# edit-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** guard, data note

**path** (was path-guard): first write/edit outside the project blocked with a hint (catches mangled paths), repeat passes. **write** (was write-guard): full write over an existing file the model hasn't read (or whose read was compacted away), or of more than 200 lines: blocked once per path (use edit), the repeat passes. **hint** (was edit-hint): failed edit: closest lines with numbers (no close match: copy 1-3 unique lines from a fresh read). **syntax** (was syntax-check): after edit/write: Python/JS/sh/JSON parse errors (not JSONC), max 3x

**Off:** `EDIT_DISABLE`; parts `EDIT_PATH_` / `EDIT_WRITE_` / `EDIT_HINT_` / `EDIT_SYNTAX_DISABLE` (old: `PATH_GUARD_`, `WRITE_GUARD_`, `SYNTAX_CHECK_DISABLE`)

**Tests:** `test/unit/edit-harness.*.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
