# shell-archive-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** observer

pi-interactive-shell deletes its saved session output after 24 h: each new `session-*`/`snapshot-*` log is copied gzipped (mode 600) to `~/.pi/agent/shell-logs/<date>/` listed in `~/.pi/agent/shell-logs/index.jsonl` (shell id, pi session when known) and logged in the pi session that ran the shell; 30 days / 500 MB, oldest first

**Off:** `SHELL_ARCHIVE_DISABLE`

**Tests:** `test/unit/shell-archive-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
