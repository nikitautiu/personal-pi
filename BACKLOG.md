# pi-config backlog

The one live list of harness ideas: done, next, waiting for evidence, rejected. Update it in the same commit as the
change. The README describes what exists. `docs/improvement-loop.md` says how to promote items from session evidence.
History and research notes, not kept current: `~/models/plans/tweaks-backlog.md`, `cc-steering-*-2026-11-05.md`.
Ids: B/N = the steering review (`cc-steering-backlog-2026-11-05.md`), K/M/C/... = checklist J of the tweaks backlog.

## Next (approved, not built)
- [ ] **Plan mode without cache breaks** (N-L3-1, trigger met 2026-11-07: one /plan round trip = 3 full re-reads,
      58K + 66K + 88K tokens, prefix-audit `index 0`). pi-plan fork: keep the tool list (drop `setActiveTools`; its
      `tool_call` guard already blocks edits), one constant system-prompt text for all modes, mode changes as
      `[plan mode on/off]` messages. Done when: a plan round trip logs no `cache-break-UNEXPECTED`.
- [ ] **Planning bridge** (B16): an approved `/plan` is written to `.agent/plan-<name>.md` as `- [ ]` steps plus a
      "done when" line, so it comes back after a compaction like the rule-based plan. Local pi-plan patch.
- [ ] **Named plan files** `.agent/plan-<short-task-name>.md` (user 2026-11-08), human-readable, one per task, old
      ones kept. AGENTS.md rule + B16 write them; compaction-manager re-attaches the plan this session edited, else
      the newest with open `- [ ]` steps, else the old `.agent/plan.md`.
- [ ] **Manual stage 1** (user 2026-11-08): no command runs compaction-manager's stub batch today (only idle at
      0.5 S or the 0.7 S fallback); `/compact` jumps straight to a summary. Add `/compact-stub` (same batch + pre-warm,
      ignores the 20K minimum or reports what it would free).
- [ ] **Summary format on every compaction path**: compaction-manager's SUMMARY extras (<= 1500 tokens, "Tried and
      failed", verbatim constraints, no harness notes) only reach the idle `ctx.compact` call. pi's threshold
      compaction and manual `/compact` use the plain format (the code comment says they share one; they don't).
      Fix: inject it for every compaction (session_before_compact or the pi-prefix-cache-compaction patch).
- [ ] **Changed-since-read notice** (N-L4-2): when pi edits a file that changed on disk since its last read (you
      edited it in your editor), it gets a note to re-read that range, instead of a confusing edit miss. context-guard
      already tracks mtimes.
- [ ] **Try `/done-when` live** (unit-tested only; `pi -p` can't run slash commands).
- [ ] Ctrl+Backspace: if it still deletes one character, set the terminal to send `^W` (Alacritty/Konsole recipe in
      the session notes of 2026-11-05).

## Waiting for evidence (promote when the trigger is met; counts from `tools/sessionstats.py`)
Coding
- Per-edit checker runs (ruff/pyright/tsc/cargo, new errors only, project tools only). Trigger: broken code reaches
  the end of a task in >= 2 sessions despite `/done-when`. Meanwhile: `/done-when ruff check . && pytest -q`.
- YAML/TOML parse check in syntax-check (PyYAML, tomllib; only if the file parsed before the edit; no INI). Not a
  Claude Code mechanism (it only relays IDE diagnostics); syntax-check is SWE-agent's measured idea for code. Trigger:
  a YAML/TOML file left unparseable by an edit, in >= 2 sessions.
- B35 "I'll do X next" with no tool call, treated as unfinished. Trigger: >= 3 such final turns in unfinished tasks.
- B17 a question gets an assessment, not an edit. Trigger: >= 2 unrequested edits after a question.
- N-L3-4 note to use rg/read instead of bash cat/head/sed for project files. Trigger: >= 5 such reads in one session.
- B13 rg -o recipe on bash-cap's cut-line note. Trigger: >= 3 line cuts followed by another full dump.
- B7 run-app recipes in wait-and-watch (name the protected ports). Trigger: >= 2 "run/check the app" requests.
Memory (brainstorm 2026-11-05, Claude Code-inspired; the user wants more automatic saving)
- **Save triggers in the rule** (candidate for Next, ~+20 tokens). Today AGENTS.md only *permits* saving. Claude
  Code's memory prompt lists *when* to save and what never to save. Draft: "Save one line, without being asked, when
  the user corrects you or states a preference, or you find a non-obvious fact a future session needs (command,
  path, gotcha). Not task progress or results (.agent/plan.md / your report), nothing the code or git shows." Seen
  2026-11-05: the model saved on its own once, but 2 of 5 lines were task progress.
- **`save_memory` tool, Qwen-native and structured** (user likes it; preferred over the rule alone). Qwen Code (Gemini
  CLI fork) ships `save_memory`, so Qwen knows the convention. Ours: `save_memory({fact, why?, kind: preference |
  command | gotcha | decision, scope: project | shared})`; the harness writes
  `- [kind] fact - why: ... (YYYY-MM-DD · s:<id>)`, refuses exact duplicates, and replies with the budget
  ("project memory at 210/400 tokens" / "over budget: merge lines"); `/remember` uses the same format. No slot for
  task status. ~100 tokens of schema, always on. Measure against the rule-only variant with the save counter.
- **Save check at the end of a task**: one clause in the final-report rule ("before the report, save any durable
  fact a future session needs - not what you did"). There is no session-end moment the model sees; task end is the
  closest. Risk: end-of-task saves drift into task progress (seen once).
- **Timestamps**: today lines carry the local date only (`/remember` adds `s:<session id>`). The tool could also
  record a last-confirmed date when a line is re-saved, for staleness checks.
- **Count model saves**: a LOG kind when the model edits/writes a memory.md (vs /remember), so the effect of the
  save-trigger rule is measurable. Cheap; do together with the rule.
- **Why-lines for corrections** (Claude Code's feedback memories carry **Why:** / **How to apply:**): one line
  `- <rule> - why: <reason> (date)` so a later session can judge edge cases instead of following blindly.
- **/memory-review** (user command, one model turn): the model reads this session's user messages and proposes
  memory lines; you approve the diff. Claude Code's background "dream" made on demand: no background agent, no regex
  guessing (B52 rejected).
- **Save at handoff**: when you run /handoff, also propose durable facts from the handoff summary as memory lines.
- **Index + detail files** when memory outgrows ~400 tokens: one index line per topic, detail in
  .agent/notes/<topic>.md read on demand (Claude Code's MEMORY.md + files, without its per-message picker).
- **Staleness**: lines carry date + session; a /memory-tidy pass (parked above) can re-check old lines against the
  code. Claude Code: "verify a recalled fact before relying on it" (already in our rule).
- **When a "dream" could run** (no built-in scheduler in pi): (a) inside pi, an idle timer like compaction-manager's
  (5 min idle + Tabby queue empty), as a separate request that never touches the session; (b) outside pi, a systemd
  user timer at night running `pi -p` with a fixed prompt over the day's sessions, when nobody needs the GPU.
  Prior art to check first: `pi-cc-loop` (Claude Code-compatible /loop), `pi-reactor` (cron/webhook triggers,
  durable queue, spend caps), `@amaster.ai/pi-task-scheduler`, `agents-cron` (each run in an isolated session).
- Rejected for local: per-message side-model picker, background consolidation agents (GPU cost).
- To review before deciding on automatic capture (source not read yet): `pi-hermes-memory` (token-aware,
  policy-only memory + session search + secret scanning), `pi-observational-memory` (cache-friendly observations and
  reflections); end-of-run capture packages (`@agentmemory/pi`, claude-mem bridges) cost a model call per run.
Planning and continuity
- N-L3-1 pi-plan without system-prompt changes (plan mode as messages). Trigger: `/plan` used in >= 2 sessions, or
  prefix-audit logs plan-mode breaks above 30K.
- N-L4-3 todo-file workflow beyond `.agent/plan.md`. Trigger: >= 2 sessions with steps redone or dropped after a
  compaction.
- N-L2-5 re-state top rules after compaction: likely never (rules live in the system prompt, which survives).
- Memory over budget (parked 2026-11-05): today the newest lines are the ones cut and shared memory is loaded first.
  Fixes: split the budget (shared <= 1/3), drop the oldest lines instead, and a `/memory-tidy` command (one model
  turn, you approve the diff; Claude Code's "dream" on demand). Trigger: the memory over-budget notice fires.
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
- **Investigate `pi-anywhere`** (npm 0.3.2, user 2026-11-05): "native remote mobile web chat for pi via Cloudflare
  Tunnel" - pi from the phone. Before installing: read the source; it exposes an agent with shell access through a
  public tunnel, so check the auth (Cloudflare Access? token?), what the web UI can do (approve pi-guard asks?),
  where it runs, and whether a LAN-only / Tailscale route would do instead of a public tunnel.
- K-E3 newer TabbyAPI image (changes the pinned digest). K-A4 add-dir tools: kept (2026-11-05).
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
- Dynamic tiers: `llm-serve@<model>-<ctx>k` (64-256K, 16K steps), DFlash2 always, cache picked from the context by a fitted memory model, fit check before load; pi providers local-64k..256k (2026-11-06)
- Tiers named model + size for every combination: `swift|swiftheretic-128k|192k|224k` (192k/224k renamed to swift-*, new `swiftheretic-192k`, not yet load-tested; 2026-11-06)
- ebc78fe shell-archive: interactive-shell output logs kept 30 days in `~/.pi/agent/shell-logs/`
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
