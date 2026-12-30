# memory-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, command, tool, guard

`.agent/memory.md` (project) + `~/.pi/agent/memory.md` (shared preferences) loaded into a frozen `<memory>` section as flat dated lines; budget 4,000 chars (~1,000 tokens) per file (over it: oldest lines omitted, user notice, nothing deleted) + `<today>` date. `save_memory({scope,text,why?})` appends and `update_memory({scope,old,text,why?})` replaces one exact existing line; both reject secrets, duplicates, over-long lines and over-budget writes. Model `edit`/`write` to the memory files are blocked; `/remember [-g] <fact>` uses the same save path; sets `PI_SESSION_ID` for recall. `/dream` runs the `memory-dream` side card and writes `.proposed` files (never AGENTS.md); `/dream --apply` backs up and applies them. `/dream --deep [days]` (manual only) mines recent session excerpts via `recall.py recent` (user messages + summaries only, subagent sessions skipped, capped ~10K chars / 5 sessions) through the `memory-mine` side card into `.proposed`; `lastDeepDreamAt` in the dream state file limits later runs. After a dirty save, an idle `agent_settled` timer (3 min, cooldown 24 h, GPU-busy/pending-proposal skips) makes a proposal-only pass and notifies.

**Off:** `MEMORY_DISABLE`

**Tests:** `test/unit/memory-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
