# attention-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** UI

writes one terminal BEL (`\x07`) to stdout when pi emits `ui_prompt_start` for an extension UI prompt (pi-guard, `ask_user`, ...), so a prompt that waits for you is audible; interactive TUI only (`ctx.mode === "tui"` and `ctx.hasUI`), silent in print/JSON/RPC and non-TUI; one bell per prompt start, no dedup; no filtering by guard and no prompt content (title/text) in logs, only the event kind

**Off:** `ATTENTION_DISABLE`

**Tests:** `test/unit/attention-harness.test.mjs` (unit).
