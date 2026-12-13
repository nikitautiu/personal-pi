# recap-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** UI

"while you were away" line (Claude Code's away summary, its 3 min default): 3 min after the last run ended, with pi idle, a parent-mode side call (card `config/agents/recap.md`; the cached prefix + one question, ~60 output tokens, JSON schema) writes 1-2 sentences (goal, where things stand, next step); a dim widget above the editor, never sent to the model, gone when the next run starts. Skipped: < 3 user messages, < 2 since the last recap, a draft in the editor, spawned helpers running, a cancelled run, not local; never in children. No focus check, no how-to-disable note (user choice)

**Off:** `RECAP_DISABLE`, `RECAP_IDLE_MS`

**Tests:** `test/unit/recap-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
