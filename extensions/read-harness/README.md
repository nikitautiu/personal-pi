# read-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** guard, arg rewrite, advice note, data note

**guard** (was context-guard; local copy of pi-mono-context-guard, MIT): read limit 200, no re-read of unchanged ranges (short stub; 2nd try passes), a read cut by its limit gets one cue to rg instead of paging, lock/generated files need an offset, `\| head -60` on a plain rg. **missing** (was part of edit-hint): read of a missing file: same-name files in the project

**Off:** `READ_DISABLE`; parts `READ_GUARD_` / `READ_MISSING_DISABLE` (old: `CONTEXT_GUARD_`, `EDIT_HINT_DISABLE`)

**Tests:** `test/unit/read-harness.*.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
