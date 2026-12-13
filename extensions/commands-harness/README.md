# commands-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** command, message inject

user commands, 0 always-on tokens: `/review [focus]` (uncommitted diff + untracked files pre-loaded, findings as `file:line - what breaks + trigger` or `(none)`, read-only; `/review --fresh [focus]`: the same review by a `scout` that has not seen the session: the model is told to `delegate` a self-contained brief (the scout runs `git diff HEAD` itself, so the diff is not loaded twice), then checks each finding against the code and lists it as confirmed or not a defect; opt-in, a helper run costs ~5.6K prompt tokens), `/commit [hint]` (status/diff/log + recipe: named files, Conventional Commit, never push/--no-verify), `/done-when <cmd>\|off` (check runs before the agent stops; failure sends it back with the output tail, max 3 rounds per prompt; Claude Code's Stop-hook idea), `/memory-init` (<= 10 checked facts into `.agent/memory.md`), `/harness` (what the harness did in this session, from its log: turns and thinking share, notes sent, rules that only logged, judge verdicts with the flagged reasons, helpers and how their reports arrived, stub batches, resent tool calls; like Claude Code's `/context` and `/cost`, for the harness)

**Off:** `COMMANDS_DISABLE` (old: `CODING_DISABLE`)

**Tests:** `test/unit/commands-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
