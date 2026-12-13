# remote-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, observer

remote models (OpenRouter): every request bound for openrouter.ai gets the `routing` block from `config/agents/models.json` (ZDR endpoints only, no data collection, fp8 or better; `zdr`/`data_collection` always forced) whatever the provider config says; a non-`remote-*` provider on openrouter.ai is logged + shown to you; every remote reply logged (`call`: tokens + billed cost). Second layer: the OpenRouter workspace guardrail

**Off:** `REMOTE_DISABLE` (old: `REMOTE_GUARD_DISABLE`)

**Tests:** `test/unit/remote-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
