# memory-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, command

`.agent/memory.md` (project) + `~/.pi/agent/memory.md` (shared preferences) loaded into a frozen `<memory>` section (~400-token budget, over it: user notice, nothing deleted) + `<today>` date; `/remember [-g] <fact>`; sets `PI_SESSION_ID` for recall. Loads BEFORE pi-plan (pi-plan forces the prompt rendered at its turn)

**Off:** `MEMORY_DISABLE`

**Tests:** `test/unit/memory-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
