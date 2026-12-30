# agents-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** guard, advice note

**`subagent` guard** (pi-subagents; agent cards `config/agents/*.md` are generated into `subagents/<name>.md` by `tools/gen-agents.py`): on a launch call (`subagent` with `agent` + `task`, not a wait/status action) the guard applies `config/agents/models.json` ("spawn", "fork"):
- only card names (`subagents.disableBuiltins: true` in `config/settings.json`), unknown agents are blocked
- the start mode must be in the card's `modes` (`options.context: "fork"` = fork, otherwise fresh/spawn); a fork can't use a worktree; a card with `isolation: worktree` must be started with `worktree: true`
- a `model` option naming a remote preset (or `provider/model`) is mapped to its preset: unknown models and `remote: false` cards are blocked. Approvals for `spawn: ask` cards (general) and remote-model switches are pi-guard actions (`spawn:<agent>[.<preset>]`, patch 0019) with Allow / this session / project / everywhere scopes, not agents-harness dialogs
- a strong fork nudge before the first fork per session (remote: its own note); a nudge (soft block, repeat to pass) before the first spawn of a `nudge: true` type per session
- in a child (`PI_SUBAGENT_CHILD=1`) launching is blocked

**Off:** `AGENTS_DISABLE` (old: `SPAWN_GUARD_DISABLE`)

**Tests:** `test/unit/agents-harness.test.mjs`, `test/unit/agents.test.mjs`, and the `spawn_guard` case in `test/integration/exttest.py`.
