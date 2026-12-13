# perf-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** observer

(was cache-harness) **cache**: logs every prefix-cache break (expected = stub/compaction, else UNEXPECTED). **turns**: one `turn` log per model turn (input, cached, output and thinking tokens, duration, time to the first token = queue + prompt processing, tool calls and their run time, biggest tool-call argument, stop reason) for `sessionstats.py --perf`; not counted under "what fired"

**Off:** `PERF_DISABLE`; parts `PERF_CACHE_` (old: `CACHE_`, `PREFIX_AUDIT_DISABLE`) / `PERF_TURNS_DISABLE`

**Tests:** `test/unit/perf-harness.*.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
