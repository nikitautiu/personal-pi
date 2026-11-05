# pi-config backlog

The one live list of harness ideas: done, next, waiting for evidence, rejected. Update it in the same commit as the
change. The README describes what exists. `docs/improvement-loop.md` says how to promote items from session evidence.
History and research notes, not kept current: `~/models/plans/tweaks-backlog.md`, `cc-steering-*-2026-11-05.md`.
Ids: B/N = the steering review (`cc-steering-backlog-2026-11-05.md`), K/M/C/... = checklist J of the tweaks backlog.

## Next (approved, not built)
- [ ] **YAML/TOML parse check** in syntax-check (PyYAML, tomllib). Reports only when the file parsed before the edit,
      so a file that was already broken never gives a note. No INI (too loose: systemd/.desktop files would misfire).
- [ ] **Planning bridge** (B16): an approved `/plan` is written to `.agent/plan.md` as `- [ ]` steps plus a
      "done when" line, so it comes back after a compaction like the rule-based plan. Local pi-plan patch.
- [ ] **Changed-since-read notice** (N-L4-2): when pi edits a file that changed on disk since its last read (you
      edited it in your editor), it gets a note to re-read that range, instead of a confusing edit miss. context-guard
      already tracks mtimes.
- [ ] **Keep interactive-shell output logs** (signal for the improvement loop). pi-interactive-shell saves a finished
      dispatch/monitor session's full output to `~/.pi/agent/cache/interactive-shell/`, but deletes logs older than
      24 h on the next write (not configurable). Small extension of ours: when a completion notice names a saved
      log, copy it gzipped to `~/.pi/agent/shell-logs/` (next to the sessions; user 2026-11-05), size cap per file,
      30 days / ~500 MB total by default (env-adjustable), plus a harness-log entry (path, session id, exit) so
      sessionstats and reviews can find it. Interactive overlays have no file; a spawned pi has its own session file.
- [ ] **Try `/done-when` live** (unit-tested only; `pi -p` can't run slash commands).
- [ ] Ctrl+Backspace: if it still deletes one character, set the terminal to send `^W` (Alacritty/Konsole recipe in
      the session notes of 2026-11-05).

## Waiting for evidence (promote when the trigger is met; counts from `tools/sessionstats.py`)
Coding
- Per-edit checker runs (ruff/pyright/tsc/cargo, new errors only, project tools only). Trigger: broken code reaches
  the end of a task in >= 2 sessions despite `/done-when`. Meanwhile: `/done-when ruff check . && pytest -q`.
- B35 "I'll do X next" with no tool call, treated as unfinished. Trigger: >= 3 such final turns in unfinished tasks.
- B17 a question gets an assessment, not an edit. Trigger: >= 2 unrequested edits after a question.
- N-L3-4 note to use rg/read instead of bash cat/head/sed for project files. Trigger: >= 5 such reads in one session.
- B13 rg -o recipe on bash-cap's cut-line note. Trigger: >= 3 line cuts followed by another full dump.
- B7 run-app recipes in wait-and-watch (name the protected ports). Trigger: >= 2 "run/check the app" requests.
Planning and continuity
- N-L3-1 pi-plan without system-prompt changes (plan mode as messages). Trigger: `/plan` used in >= 2 sessions, or
  prefix-audit logs plan-mode breaks above 30K.
- N-L4-3 todo-file workflow beyond `.agent/plan.md`. Trigger: >= 2 sessions with steps redone or dropped after a
  compaction.
- N-L2-5 re-state top rules after compaction: likely never (rules live in the system prompt, which survives).
- B98 offline correction mining -> memory lines for you to approve. Trigger: >= 5 real sessions of 20+ turns with a
  correction or abort.
Context and thinking
- H4 `preserve_thinking: false` (provider local-128k-nothink exists). Qwen's template default keeps thinking, and
  turning it off re-reads the last run on every user message. Trigger: thinking > ~25% of context in long sessions
  (add a thinking share to `--tokens` first).
- N-L5-2 one note per tool result (merge stacked guard blocks). Trigger: >= 5 results with >= 2 notes (add the
  count to sessionstats first). Never observed so far.
- B85 extras / N-L2-1 event-to-skill pointers / N-L2-4 skill-trigger probe: when a skill is seen not to load.
Errors and web
- B38 more error cards mined from sessions. Trigger: the same normalised error in >= 3 sessions.
- B29 environment facts (podman not docker, no apt/sudo). Trigger: >= 2 wrong-environment errors.
- B75 retry budget for a down backend. Trigger: >= 3 retries against it in one session.
- B49 interrupted-call note after a server crash. Trigger: a mutating tool in flight at a crash, twice.
- B50 web failure memory / N-L1-3 strategy-level failure streak. Trigger: the same failing URL re-fetched across
  sessions, or >= 3 error pages in a row on different URLs in >= 2 sessions.
- B77 dropped-call quotes the cut-off call / K-C6 pi-tool-repair. Trigger: >= 2 identical malformed resends / >= 5
  malformed-argument errors.
Background jobs and spawns
- B76 "you'll be notified, don't poll" on background start. Trigger: >= 3 polls within 2 turns of a start.
- B53 monitor flood breaker. Trigger: > 5 wake-ups in 2 min, once.
- B82 git diff check after a child edits / B95 read-only scout child / B96 live child count. Trigger: spawns in
  >= 3 sessions.
- Formatter/linter allow rows for spawned children (they turn asks into blocks). Trigger: a child blocked on one.
Your decisions (parked)
- K-E3 newer TabbyAPI image (changes the pinned digest). K-A4 add-dir tools: kept (2026-11-05).
- `swiftheretic-192k` tier (heretic + DFlash2 at 192K): kept the current lineup (2026-11-05).
- B58 strip a leading `cd <cwd> &&` in pi-guard, B40 git rule pack: vendored/guard config, your call.

## Rejected (with the reason; re-propose only with new evidence)
- pi-guard patches that guess approval prefixes or rank rules (0010/0011, reverted): you edit patterns yourself.
- Multi-agent fan-out, LLM classifiers or side models (memory picker, safety classifier, consolidation "dream"
  agents): one shared GPU, cold 64K children.
- Automatic memory extraction or regex "correction" detection (B52): misfires, memory spam.
- Strict per-edit linting on every file type: Claude Code itself only relays the IDE's new diagnostics.
- A todo tool, deferred tool schemas, per-request dynamic system text: cache breaks or training-dependent.
- Copying Claude Code reminder text one to one; prose rule lines for trained traits (B18, B21, B23, B24, B33).
- Overriding third-party tool descriptions (B62): cache break plus upgrade upkeep.
- Second read guard (K-C4), pi-loop-police (K-C5): superseded by context-guard and loop-breaker.
- Head-preserving compaction (B103), summarizer tool guard (B60): staged compaction / upstream cover them.
- Encoded-payload, broad-kill and destructive-git guards (B41, B42, B39, B45): pi-guard already asks.
- Spawn result markers and resuming children (B94, B97): no spawns yet; small models forget markers.
- Skill-writer skill: pi's docs/skills.md + README conventions cover it.

## Done (newest first; details in the commits and the README)
- eb19c60 ctrl+backspace deletes a word; 26cbe4b improvement-loop runbook; d87ca20 skill conventions
- fed2d2a live tests: memory, recall, HTTP error page
- cbf120b README conventions + prefix budget (~7.7K: rules 1.7K, skills 0.7K, tool schemas 4.0K)
- 2674d02 rule: bash without a timeout stops at 300 s
- ddc7831 sessionstats `--tokens`, `--propose-allow`, errors by last line
- 3353b9f AGENTS.md: memory loaded by the harness, plan file, `/handoff`, misfit clause; pi-child preamble
- f10131c web-research skill
- f8728c8 non-interactive git env; wait-and-watch crash trigger
- 74c8bd7 shorter re-read stub, read-limit cue, zoom warning first, exit-cue audit
- 7fab589 plan and edited files re-attached after compaction
- 5ee4fe9 same-name files on a missing read, oldText hint, soft block on > 200-line rewrites
- 065556e `/review`, `/commit`, `/done-when`, `/memory-init`
- 46b3f41 bash-hints: fix cards, HTTP error pages, default 300 s timeout; saved outputs mode 600
- 26c9b3b nudges: edit-free turns (the old classifier never fired), no tests ran is not a pass
- f1b615e handoff notice to you only (was an exit cue); idle summary adds tried-and-failed
- 640640a recall skill (search earlier sessions)
- f26ff0c memory: `<memory>` + `<today>` loaded at session start, `/remember`
- Before 2026-11-05 evening: bash-cap, web-save, context-guard, write/path/spawn guards, staged compaction,
  thinking budget, loop-breaker, dropped-call, syntax-check, image-zoom, pi-guard (+ patches 0001-0009),
  harness-guard, prefix-audit, wait-and-watch skill, single-repo install (see `git log`).
