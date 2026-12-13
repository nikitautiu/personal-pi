# thinking-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, abort

**budget** (was thinking-budget): thinking cap per request: 8K first (and after a failed tool), 4K follow-ups; global, also for spawned agent types (they differ by `effort`); tagged budget message. **loop** (was loop-breaker): aborts a reply whose thinking repeats a passage 3x (tells you, not the model)  After its own abort the run gets one tagged continuation per user prompt ("your thinking repeated itself: say what you were weighing, then decide and act"), started when the aborted run has settled; before, the run just ended with nothing (2 of 6 benchmark runs of one task)

**Off:** `THINKING_DISABLE`; parts `THINKING_BUDGET_` / `THINKING_LOOP_DISABLE` (old: `THINK_BUDGET_`, `LOOP_BREAKER_DISABLE`)

**Tests:** `test/unit/thinking-harness.*.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
