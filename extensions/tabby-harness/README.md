# tabby-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** provider refresh, UI

the `tabby` model's context window follows the running server: at session start, on `/model` to a Tabby model and before a run while unknown (every 30 s at most) it reads `<baseUrl>/model` (max_seq_len, 1.5 s timeout) and re-registers the model (maxTokens 32K from 192K up); unreachable = status line "Tabby not reachable at <URL>", nothing waits. Replaces the 13 `local-<N>k` providers and pi-local's tier detection

**Off:** `TABBY_DISABLE`

**Tests:** `test/unit/tabby-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
