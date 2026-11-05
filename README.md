# Local pi extensions (2026-11-05 overnight), source of truth
Installed by symlinking each dir into ~/.pi/agent/extensions/ (see install.sh). All: no network except
compaction-manager's localhost calls to Tabby, no deps beyond pi + typebox + node builtins + /usr/bin/magick.
Harness notes start with "[harness" (rule line in local-agent-rules.md). Env vars to tune/disable are listed per file.

## pi-guard (2026-11-05): permission prompts
`pi-guard/` holds the vendored npm package pi-guard@1.6.0 with 7 local patches. See `pi-guard/local/README.md` for
the patch list, `rebuild.sh` and `test/test.sh`.
- **Rules:** live in `~/.pi/agent/settings.json` under `guard`; the template is `pi-guard/local/guard-config.json`.
- **Approval dialog:** Allow once / for this session / always in this project / always everywhere / Reject.
  - "This project" approvals go to `guard.projects[<root>]` in the global settings file.
  - A repo's own `.pi/settings.json` rules count only if pi trusts the project.
  - Global denies always win.
- **Spawned children** (`pi-child`) have `PI_GUARD_NO_ASK=1`: "ask" becomes a block with a reason.
- **Model-facing text:** harness-guard rewrites block messages into `[harness:xxxx]` notes ("don't retry or work
  around it"). Decisions and blocks are logged (sessionstats.py `pi-guard:*`).
- **Interplay:** path-guard still runs first (soft block, so the model can fix a mangled path). Only a deliberate
  repeat reaches pi-guard's prompt.
- **Off:** `/guard disable` (persists), or remove the symlink `~/.pi/agent/extensions/pi-guard`.
