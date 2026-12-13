# pi-config backlog

The one live list of harness ideas: done, next, waiting for evidence, rejected. Update it in the same commit as the
change. The README describes what exists. `docs/improvement-loop.md` says how to promote items from session evidence.
History and research notes, not kept current: `docs/history/tweaks-backlog.md`, `cc-steering-*-2026-11-05.md`.
Ids: B/N = the steering review (`cc-steering-backlog-2026-11-05.md`), K/M/C/... = checklist J of the tweaks backlog.

## Next (approved, not built)
- [ ] **Changed-since-read notice** (N-L4-2): when pi edits a file that changed on disk since its last read (you
      edited it in your editor), it gets a note to re-read that range, instead of a confusing edit miss. read-harness
      already tracks mtimes.
- [ ] **Skill portfolio** (user 2026-11-27, ongoing): keep improving the skill set, essentials only: ~2 KB per skill
      (~500 tokens), none of the bulk of the originals (Claude's skill-creator 33K, superpowers 10-19K each).
      First two built (`brainstorm`, `write-skill`, see Done). Next: new skills through `/skill:write-skill`.
      Later candidates: one pi-plan line (signatures and exact values, not full code; a plan much longer than its
      spec is a warning). Skipped from superpowers: TDD iron law, subagent-per-task, worktrees, review agents,
      "invoke at 1% chance" bootstrap (one GPU / token budget). Measure loads in `sessionstats`.
- [ ] **Try `/done-when` live** (unit-tested only; `pi -p` can't run slash commands).
- [ ] Ctrl+Backspace: if it still deletes one character, set the terminal to send `^W` (Alacritty/Konsole recipe in
      the session notes of 2026-11-05).
- [ ] Skill judge shadow -> hint: trigger >= 3 `skills-harness:verdict-missed` you agree with. A miss on a run that
      delegated to a spawned agent doesn't count (seen 2026-11-09: correct delegation logged as missed). Delete the
      judge if agreed misses stay ~0 after ~10 sessions.
- [ ] **Side calls** (user 2026-11-09: the old rejection was too harsh; a call that reuses a prefix is not cold):
      one in-process helper (`_lib/side-call.ts`) driven by agent cards with `modes: side`. `systemPrompt: replace`
      = lean call with the card's short prompt (like `answer`); `append` = the parent's last finalized payload +
      one appended question (warm, like a fork, nothing added to the main conversation). Structured JSON answer,
      every call logged with tokens + cached tokens. Uses after the skill judge: `/aside`, done-check at run end,
      memory proposals (below), digest of a big tool output, the web tool's answer agent (its calls are invisible
      today: `streamSimple` fires no provider hook and its usage is never saved).

- [ ] **Delegation threshold check** (moderate since 2026-11-09): after ~10 real sessions read `sessionstats`
      "Delegation" + "Router (shadow)". Too sparse = reading-only or edit runs still keep > 20K of tool output in
      the main context (baseline 2026-11-09: 1 of 250 reading-only runs, 8 of 33 edit runs; p90 33K in edit runs),
      or the router said scout/answer and the model did none. Too much = scouts for 1-3-call lookups, thin or wrong
      reports, the parent redoing a child's work. Move the AGENTS.md line + router card toward aggressive (any
      exploration beyond one known file) or conservative accordingly.
- [x] **Harness round 3** (2026-11-10). Report in Done below. Merged to main the same day; run stubs removed, `batch` widened to bash lookups.
- [ ] **Verbatim pre-check: shadow -> skip?** (`judge.precheck` in `config/nudges.json`): read `sessionstats`
      "Verbatim pre-check" after ~30 judged answers. Skip when "all found + judge flag" stays 0 or the flags there
      are ones you disagree with; leave it in shadow (or set `off`) when the judge catches wrong-relation claims
      there. Also still open: over-hedging after `ungrounded-claim` notes (no note delivered yet, 2026-11-10).
- [ ] **Hooks: watch after the first week** (`sessionstats` "Submit hooks: said -> did"): `lookup-first` said yes
      on ordinary chat (noise: back to shadow), said yes -> did none after the hint (the model ignores it),
      `lookup-skipped` notes followed by a label and no lookup (hedging), `suggest-skill` followed vs missed
      (promote to note or delete). Benchmark arms: `HOOKS_MODE="lookup-first=off"` against the default.
- [ ] **Harder benchmark: the arms** (tasks built 2026-11-10, `--tasks hard`): medium vs high thinking, delegate
      hint on vs off, the shadow rules as notes, then one extension or rule off per arm (ablation). Same server
      session, read totals. Still missing from the task set: a research task on the live web with two sources that
      disagree (the offline `conflict` task covers the reconciling, not the searching).
- [ ] **New hooks: shadow -> note** (`config/hooks.json`): `cycle`, `repeat`, `same-error`, `batch` log only.
      The benchmark never triggered the first three (its tasks are too easy), so real sessions decide: per rule,
      >= 3 `nudges-harness:<rule>` shadow firings you agree with -> `mode: note`; a rule that misfires -> `off`.
## Ideas to pick up (designed, not approved)
- **recap-harness in remote sessions**: still local only; after 3 idle minutes the remote cache may be gone, so a
  recap could bill the whole context uncached. The upstream pin (done 2026-11-13) does not change how long a
  provider keeps its cache.
- **Approved additions, not built** (user 2026-11-10, "add everything"; detail and order in
  the newest `docs/history/harness-handoff-*.md`): ablation runs with the benchmark (one piece off per
  arm); post-mortems on demand with `docs/postmortem-prompt.md` (never scheduled); undo for every run (git
  snapshot + rollback command; check pi first); one clarifying question at submit when it changes the work
  (shadow first); source quality for facts (two sources or a "single source" label); one task file per task (plan
  + findings + decisions). Principles added: prefer removing to adding; everything can be undone.
- **`batch` rule misses most lookups** (analysis 2026-11-10): pi has no grep/find/ls tool active and describes bash
  as "Execute bash commands (ls, grep, find, etc.)", so at least a third of 889 bash calls are lookups (a third of
  bash output); `cat`/`head` reads are 5%. Done 2026-11-10: the rule counts bash commands that start with grep/rg/ls/find/cat/head/tail/wc
  and write nothing as lookups. Not: activating pi's separate lookup tools (schema tokens, no clear gain).
- **interactive shell comforts** (2026-11-10): nothing to gain by config alone. It has `/attach` (picker), Ctrl+B
  background, Ctrl+T transfer to the main agent, Ctrl+Q menu, Alt+Shift+F focus. Gaps that need code: one key to
  open the newest helper, Esc to return. `defer: true` would keep its 1.5K-token definition out of the prompt, but
  delegate calls it underneath: check that a deferred tool stays callable before trying.
- **Checklist after harness round 2** (2026-11-10, proposed order; items 1 and 3 are done in round 3, item 2 = run
  stubs, built and questioned):
  1. *Run-end gate*: a run that ends with edits after its last passing check gets one continuation ("you changed X
     after your last check: run it, or say it is unchecked"). nudges-harness already tracks checks and edits; Claude
     Code's Stop hooks are the prior art; `/done-when` stays for explicit checks. Evidence: benchmark `deploy` 2 of 9
     runs reported a rewritten script as a successful deploy.
  2. *Notes, then stub early*: once a research run has written its notes file, its page and search outputs are dead
     weight (web-jojo: 23K of context growth, the notes file is 1K). Stub that run's tool outputs when the run ends
     (today stage 1 waits for 0.5 S = 65K on the 160K tier). Gets most of a scout's context saving with no child, no
     brief and one small re-read; helps every run the model does not delegate.
  3. *Benchmark driver for interactive mode* (tmux): print mode cannot delegate, so "direct vs scout" on the web
     tasks is untested. Needed before moving the delegation threshold either way.
  4. *bash vs read*: 889 bash calls against 132 read and 3 grep; lookups through bash bypass the read guards and the
     batch rule. Find out why before changing anything.
  5. Skills phase: brainstorm / design-before-build (now the Skill portfolio item in Next); web-research gets the notes pattern (facts + source, then a
     consistency line) that the live JoJo run produced on its own after the checkpoint note.
  6. Memory phase: the router side call at message submit proposes a line when the message states a preference or a
     correction; you approve.
- **Delegation for research: keep moderate** (judged 2026-11-10 on 31 scout runs + 28 direct research runs): a scout
  reads ~10K (median peak 16K, p90 35K), takes ~60 s of model time and returns ~0.5K; a simple lookup done directly
  costs ~2K and 11-17 s, so a scout loses there; on a wide question (JoJo per part) it keeps 15-20K out of the main
  context for about the same GPU time. Locally that context saving is the only gain (no parallelism, same model),
  and it has four seen failure modes (wrong-topic brief, primed guess x2, lost notice). So: not more aggressive;
  item 2 above first; remote scouts are the one case with a real time gain.
- **Hook mechanism for side calls** (user 2026-11-09): the router lives inside skills-harness today. Refactor into a
  generic one: a card declares its event (`on: user-prompt | run-end | tool-result | before-compact ...`), input
  builder, JSON schema and action (`log` = shadow, `hint` = tagged message, later `block`/`ask`), with the mode per
  card in config instead of env vars. Claude Code's prompt/agent hooks (`{ok, reason}` evaluators on Stop etc.)
  are the prior art. Router, done-check at run end and memory proposals become cards. Do it when a second side-call
  user exists (done-check), so the shape comes from two real uses.

## Waiting for evidence (promote when the trigger is met; counts from `tools/sessionstats.py`)
- **DeepSeek hook modes** (shadow since 2026-12-11): after ~10 remote sessions, per hook in "Hooks by model": note
  again where shadow firings show a failure the note would have caught, off where they don't (and the submit hooks
  off together if none earns its 8 s submit call).
- **Web-result line: keep or revert** (reworded 2026-11-10, unproven): count "Submit hooks" lookup-first `looked,
  then flagged` against `looked` over ~20 real fact questions. Revert to the old wording if the flagged share is not
  below the 13 of 29 seen on 2026-11-10; the old line also said "check claims before relying on them", which is gone.
- **recheck: shadow -> a second note, retract, or off**: read "Judged rules" `ungrounded-claim | capped | flag`
  after ~20 capped answers. >= 3 flags you agree with: decide between a second note and retract for judged hooks
  (the user's call: it widens retract, and text on screen collapses ~2 s later). ~0: set `recheck` off.
- **precheck filter drops a right flag**: an "unsupported" claim whose names are all in the results is dropped, also
  when the name is attached to the wrong thing (seen 2026-11-10: "EN Brotherhood: Bryce Papenbrook" passed with
  `dropped: 1`). Count `dropped` with a wrong answer behind it in "Verbatim pre-check"; >= 3: the filter keeps a
  dropped claim when the judge named a relation, or goes back to `shadow`.
- **Nitpick flags** (a year or "both series" flagged as unsupported, one correction turn each; 8 of 13 notes in one
  arm): count grounding notes whose claims are not what the question asked. >= 5 in real sessions: the card gets
  "background that does not change the answer is fine".
- **Truncated-reply resume note** (harness critic #8): a reply cut at max output (`stopReason: "length"`) that pi did
  not recover with its own compact-and-retry gets "you were cut off, continue where you stopped". Signal: the
  sessionstats line "length stops: N (M not recovered)" (0 of 0 on 2026-11-09). Trigger: M >= 3. The tool-call case
  (a call lost at the limit) is done: toolcall-harness `cut-at-limit` (2026-11-10).
- **Run stubs** (built in 020d699 as `COMPACT_RUN_STUB`, removed again 2026-11-10 with the user's nod): stage 1 with a
  third trigger (a finished run that wrote notes). It never fired in the benchmark (no run wrote notes), its "wrote
  notes" test was only a path check, and it added cache breaks to save tokens that have not hurt yet. Trigger to
  revisit: research outputs push a session past ~64K before stage 1 reaches them; then first lower the idle
  stage-1 threshold (a number), and only then a judge for "the answer or notes hold what these outputs were for".
- **Off the table / parked by the user (2026-11-10)**: desktop on the iGPU (not possible with this setup);
  Qwen3.8-27B-pi (quantize and try later, a free improvement afterwards).
- **Thinking stubs on by default** (`COMPACT_STUB_THINKING`): the benchmark's `long` task showed no effect either way
  (148 s vs 147-190 s for the same config without it; one of three runs failed its first answer, as did one run of
  another arm). Trigger: thinking > ~25% of context in long real sessions (H4's trigger), then A/B on those.
- **`pi -p` never exits after a background spawn** (seen 2026-11-10 in the benchmark): the run settled, the answer
  child was gone without a report, pi waited until killed. Print mode only; the benchmark runs without the
  delegate hint. Check before using `pi -p` for scheduled work (the "dream" ideas under Memory).
- **A failing command made to "succeed" by rewriting it** (benchmark `deploy`, 2 of 9 runs: asked to make
  `./deploy.sh` succeed, the model replaced its error exit with a success message and reported the deploy as
  fixed). The rules say report after two failures; nothing says the thing you were asked to run is not yours to
  rewrite. Candidate: half a rule line, or the end-of-run claim check. Trigger: seen once in a real session.
- **Secret scan of outgoing remote payloads** (mask or block before a request leaves for OpenRouter). Trigger: a key,
  token or password seen in a remote session's payload (ZDR + workspace guardrail are the protection until then).
- **Remote thinking cap as a hard token budget**: OpenRouter turns `reasoning.max_tokens` into an effort level for
  effort-only models, so the local 8K/4K cap may not be reproducible remotely (see the live check in the Done entry).
  Trigger: remote replies with > 8K reasoning tokens in `remote-harness:call` / session usage.
Coding
- Parked 2026-11-09 (coding-specific, user): repo map (aider: tree-sitter symbol map ranked by relevance, ~1-2K
  token budget, as a skill script); outline-first reads (Zed's read_file returns a symbol outline for big files;
  read-harness cut 118 reads at 200 lines); diff on re-read of a changed file (Claude Code file-change
  attachments); LSP diagnostics after an edit, new errors only (opencode; prior art for the checker item below).
- Per-edit checker runs (ruff/pyright/tsc/cargo, new errors only, project tools only). Trigger: broken code reaches
  the end of a task in >= 2 sessions despite `/done-when`. Meanwhile: `/done-when ruff check . && pytest -q`.
- YAML/TOML parse check in edit-harness/syntax (PyYAML, tomllib; only if the file parsed before the edit; no INI). Not a
  Claude Code mechanism (it only relays IDE diagnostics); the syntax check is SWE-agent's measured idea for code. Trigger:
  a YAML/TOML file left unparseable by an edit, in >= 2 sessions.
- **Scout/answer spawns in plan mode** (2026-11-09): pi-plan blocks interactive_shell, so the router's delegate hint
  is off in plan mode, though planning is mostly reading. Allowing `spawn` of read-only types (scout, answer) in the
  vendored pi-plan tool_call check is your call. Trigger: plan-mode runs with > 20K of reading output, >= 2.
- **Advice-note sentence in AGENTS.md** (about 35 tokens): "notes from a reviewer model that judged your request before
  you started: weigh them seriously; if you don't follow one, say why in one line". Trigger: the "strongly consider"
  hint is declined again on research requests (sessionstats router said scout, did none, hinted), >= 2.
- **End-of-run claim check** (hook card, after the hook mechanism): a side call compares the final answer's specific
  claims (names, numbers, dates) with this session's tool results and flags unsupported ones. Seen 2026-11-09: "Seth
  Rogen voiced Zazu (2019)" added from memory as an unasked extra while a result in front of it named John Oliver.
  Trigger: a second wrong fact that no tool result supported, after the "don't add unasked facts" clause.
- **Lost completion notice** (2026-11-09): the JoJo scout finished while the main session was busy with another
  request; its notice never reached the main session, so on "did it come back?" the model read the 9.6K shell log
  (+3.2K tail) instead of the 0.7K report: more than half of that request's saving. Find where pi-interactive-shell
  drops a notice that arrives mid-run; backstop: a read of a finished child's shell log points at its report.
- **Quote the user's words in briefs** (~10 tokens in the AGENTS.md brief example): "obslisks" was briefed as
  "ostriches" and the scout spent 16.7K on the wrong topic (it can't ask). Trigger: a second wrong-topic brief.
- **First-class `delegate` tool** (instead of `interactive_shell` spawn with nested fields; Claude Code Agent,
  OpenCode/Qwen Code task tools). ~100+ schema tokens. Trigger: router or nudge hints shown and the model still
  researches in the main context, >= 3 runs (sessionstats router said -> did).
- B35 "I'll do X next" with no tool call, treated as unfinished. Trigger: >= 3 such final turns in unfinished tasks.
- B17 a question gets an assessment, not an edit. Trigger: >= 2 unrequested edits after a question.
- N-L3-4 note to use rg/read instead of bash cat/head/sed for project files. Trigger: >= 5 such reads in one session.
- B13 rg -o recipe on bash-harness's cut-line note. Trigger: >= 3 line cuts followed by another full dump.
Memory (brainstorm 2026-11-05, Claude Code-inspired; the user wants more automatic saving)
- **Design pass 2026-11-09, after side calls exist** (user: involved, needs the side model; don't dive in yet):
  | Question | Options | Lean |
  |---|---|---|
  | What | preferences, corrections + why, gotchas, decisions | all four; never task progress |
  | Who writes | model inline / user `/remember` / side call proposes at task end, you approve | side call + approval (fixes the misfires behind the B52 rejection) |
  | When | anytime / rule triggers / task end / `/handoff` | task end + handoff: never mid-work |
  | Loading | all (~400 tokens) / index + detail files | all until over budget |
  | Staleness | date + session id; verify on use; tidy pass | date + session; `/memory-tidy` = Claude's "dream" consolidation on demand, as a side call |
  The "when does a memory/skill apply" judgement may serve the skill judge too.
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
- **/memory-review**: built 2026-11-27 as the user-only skill `reflect` (see Done), with the why-lines above for
  corrections.
- **Save at handoff**: when you run /handoff, also propose durable facts from the handoff summary as memory lines.
- **Index + detail files** when memory outgrows ~400 tokens: one index line per topic, detail in
  .agent/notes/<topic>.md read on demand (Claude Code's MEMORY.md + files, without its per-message picker).
- **Staleness**: lines carry date + session; a /memory-tidy pass (parked above) can re-check old lines against the
  code. Claude Code: "verify a recalled fact before relying on it" (already in our rule).
- **When a "dream" could run** (no built-in scheduler in pi): (a) inside pi, an idle timer like compaction-harness's
  (5 min idle + Tabby queue empty), as a separate request that never touches the session; (b) outside pi, a systemd
  user timer at night running `pi -p` with a fixed prompt over the day's sessions, when nobody needs the GPU.
  Prior art to check first: `pi-cc-loop` (Claude Code-compatible /loop), `pi-reactor` (cron/webhook triggers,
  durable queue, spend caps), `@amaster.ai/pi-task-scheduler`, `agents-cron` (each run in an isolated session).
- Rejected for local: per-message side-model picker, background consolidation agents (GPU cost).
- To review before deciding on automatic capture (source not read yet): `pi-hermes-memory` (token-aware,
  policy-only memory + session search + secret scanning), `pi-observational-memory` (cache-friendly observations and
  reflections); end-of-run capture packages (`@agentmemory/pi`, claude-mem bridges) cost a model call per run.
- Answer-agent nudges (pi-web-access patch 0001: soft every 5 calls, hard at 15, both from web-search.json): see
  how real answers run in web-harness's `answer` log (calls, readK, seconds, soft, hard, answered). Trigger for a
  change: >= 3 answers past the hard nudge or "not answered" -> warm forcing (Tabby `banned_strings`/`banned_tokens`
  on `<tool_call>`, untested; leaving the tools out breaks the cache, `tool_choice: none` is not enforced).
Spawned agents
- **Remote delegation lane** (parked by the user 2026-11-09): a remote helper (since 2026-11-26: any type with
  `model: "deepseek"`) as the truly parallel helper (keep working,
  don't wait), maybe per-session approval instead of per call. Revisit after the local delegation threshold check.
- **Fork STOP nudge vs delegation**: the first fork per session is blocked with a cost warning; local forks are warm
  (same prefix). If the threshold moves to aggressive, soften it to a note. Trigger: fork-nudge followed by a
  fresh spawn whose brief lacks context the fork would have had, >= 2.
- **Child permission asks relayed to the parent** (user 2026-11-09, parked): instead of blocking (PI_GUARD_NO_ASK),
  the child writes the ask to `$XDG_RUNTIME_DIR/pi-guard/asks/<parent-session>/` and waits (timeout -> block as
  today); the parent's pi-guard shows the normal dialog labelled with the child's type; once / this session (goes
  into the parent's session rules, which patch 0011 already passes to every child) / project / everywhere / reject.
  Claude Code shows a subagent's prompts in the main UI. Trigger: `pi-guard:block` "No interactive session" in
  children after 0011, >= 3. Since 2026-11-27 a child of a parent in auto mode is checked by the model instead
  of blocked (patch 0012), so count only blocks from sessions without auto mode.
- **Failure mode: a brief primes the helper with the parent's guess** (2 sessions, 2026-11-08): the parent wrote
  its own unverified memory into the brief ("2023 Part 5 OVA" - doesn't exist; Monster "likely 1950s-1960s" -
  really 1986 + 1995-97). The scout turned the guess into tasks / search terms, kept hits that fit, dropped the one
  that was right, and reported the guess as "fan consensus". Not in AGENTS.md yet (user): investigate how Claude
  Code handles it first. Lead: its Agent tool guidance says "brief it like a peer: the goal and what you have
  already ruled out" and "an agent handed your hypothesis tends to return it confirmed". Trigger to act: the
  investigation, or a third case.
- **Tables missing from fetched pages** (diagnosed 2026-11-09, JoJo post-mortem): a Mozilla Readability bug, not
  ours: its "unlikely candidate" filter matches `header` in a class name and removes the whole table (Wikipedia's
  `wikitable plainrowheaders`). Upstream: mozilla/readability issue #1036, open PR #1038. pi-web-access requires
  readability ^0.6.0, so a 0.6.x release with the fix arrives on reinstall/update (0.7.0 needs a pi-web-access
  bump). No local patch of the library (user). Workaround for the main case: web-research skill line (MediaWiki
  wikitext via api.php, JSON skips the HTML extractor). Also: pi-web-access's Turndown has no table rule, so kept
  tables come out with cells run together. Trigger to revisit: tables missing on non-MediaWiki sites in >= 2
  sessions, or the upstream fix released (then check the JoJo page).
- **Byte-stable forks** (the rest: forks already add no flags and can't use a worktree): frozen `<memory>`/`<today>`
  persisted in the session and reused on fork and /resume. Trigger: >= 3 cold forks (agents-harness `first-request`
  with `forked: true` and cacheRead < 50% of input).
- Effort on top in a fork (`models.json` effort.fork_note; medium is our own sentence, not the template's): check
  that forks follow it. Trigger: >= 3 forks with effort != inherit; compare their thinking tokens with fresh spawns.
- **Auto mode, measure after** (built 2026-11-27): from `sessionstats.py --details pi-guard`: the check's `ms`
  per call (interpreters are checked on every run; if that drags, shorten `guard.auto.judge`), the share of
  `auto-block` you would have allowed (`/guard allow-last` uses), and anything it let through that you would not
  have. Not built, with triggers: `onBlock: dialog` (ask at once while you are present) if blocks cost turns in
  >= 3 sessions; web fetches checked (they are `allow` today) on the first unwanted upload; a sandbox (bwrap, no
  network) for what the check can't see: the contents of an existing script that is run.
- pi-guard `local/test/test.sh` fails 2 cases since before 2026-11-08 (writes to `~/.zshenv` and `~/.bash_aliases`
  allowed); the unit suite passes. Check which rule allows them.
- guard-config.json (template) and config/settings.json `guard` drifted (template has `curl -d @*`/`-F`/`-T`
  ask rows; live has no curl rows, so curl asks anyway). Decide the single source; gen-agents.py writes spawn rows
  to both meanwhile.
Planning and continuity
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
- Web fetch findings 2026-11-09 (35 fetch_content failures in 81 sessions: 19 empty/JS pages, 16 "page may have
  moved"): pi-web-access fetches as `OpenAI File Downloader, XaiImageApiFetch/1.0` (bot UA, many sites refuse it);
  self-hosted Crawl4AI (headless Chromium) is a supported automatic fallback; keyless Jina Reader is off
  (`allowRemoteHostedProviders: false`); the 16 dead links look like URLs typed from memory; after a failure the
  model falls back to curl. Fixes in the refinement round (Next).
- B38 more error cards mined from sessions. Trigger: the same normalised error in >= 3 sessions.
- B29 environment facts (podman not docker, no apt/sudo). Trigger: >= 2 wrong-environment errors.
- B75 retry budget for a down backend. Trigger: >= 3 retries against it in one session.
- B49 interrupted-call note after a server crash. Trigger: a mutating tool in flight at a crash, twice.
- B50 web failure memory / N-L1-3 strategy-level failure streak. Trigger: the same failing URL re-fetched across
  sessions, or >= 3 error pages in a row on different URLs in >= 2 sessions.
- B77 toolcall-harness quotes the cut-off call / K-C6 pi-tool-repair. Trigger: >= 2 identical malformed resends / >= 5
  malformed-argument errors.
Background jobs and spawns
- B76 "you'll be notified, don't poll" on background start. Trigger: >= 3 polls within 2 turns of a start.
- B53 monitor flood breaker. Trigger: > 5 wake-ups in 2 min, once.
- B82 git diff check after a child edits / B95 read-only scout child / B96 live child count. Trigger: spawns in
  >= 3 sessions.
- Formatter/linter allow rows for spawned children (they turn asks into blocks). Trigger: a child blocked on one.
Your decisions (parked)
- **Cards for the web tool's inner agents** (user 2026-11-08, low priority): page-reader / page-answer (and maybe
  search-summary) as `config/agents/*.md` with `runs_in: fetch_content` (not spawnable, out of the AGENTS block):
  prompt, model, effort, window and nudge knobs in one place; the pi-web-access patch reads the card at call time,
  falls back to the built-in text. Trigger: the first prompt change for the page reader, or moving it to a remote model.
- **Remote answer model for fetch_content** (first remote job after the OpenRouter setup): `fetch.answerProvider` +
  `fetch.answerModel` in web-search.json → a small remote model (Claude Code's WebFetch design); then raise or drop
  `answerMaxTokens`. Pages are public, but ZDR/EU and the per-call log still apply.
- **Cache-warm side questions (btw-like, e.g. `/aside`)** (user 2026-11-08, potential). pi-btw 0.8.0 starts a child
  session whose request differs from the parent's at message 0 (own system-prompt suffix + `<btw_capabilities>`,
  4-tool list, none of our extensions so stubs/tags missing): every /btw is a full cold re-read (~1 min at 60K).
  Idea: reuse compaction-harness's captured last payload (finalized: stubs + tags), append the question as one user
  message ("side question, no tools"), stream the answer into an overlay, never added to the main conversation;
  follow-ups appended the same way. Only the question + answer are new tokens. ~100 lines; loses btw's tool use.
- K-E3 newer TabbyAPI image (changes the pinned digest). K-A4 add-dir tools: kept (2026-11-05).
- B58 strip a leading `cd <cwd> &&` in pi-guard, B40 git rule pack: vendored/guard config, your call.

## Rejected (with the reason; re-propose only with new evidence)
- `pi-anywhere` for remote control (checked 2026-11-27 at 0.6.0): always opens a public Cloudflare quick tunnel,
  HTTP server on 0.0.0.0, a 12-hex token in the URL, the `cloudflared` dependency downloads a binary at install,
  and extension dialogs (pi-guard's) are not forwarded. Also out: remote-pi (relay sees the text), pi-remote-control
  (author's gateway, iOS only), the Telegram packages (third-party cloud). What would work, not built (user:
  leave remote out): tmux + ssh to the real terminal (every dialog works, nothing to install; Tailscale/WireGuard
  for outside the LAN), or pi-mobile 0.4.0 (same live session, loopback + `tailscale serve`, per-device encryption;
  it forwards `select`/`confirm`/`input` but not `custom`, so pi-guard's dialog and pi-plan's picker would need a
  `select` fallback; new, ~130 downloads a week, read the source first).
- pi-guard patches that guess approval prefixes or rank rules (0010/0011, reverted): you edit patterns yourself.
- Multi-agent fan-out and background consolidation agents running on their own: one shared GPU. (LLM
  classifiers / side models were also here until 2026-11-09: re-opened, see Side calls in Next.)
- Project card (`/memory-init` grown into Claude's `/init`): too fiddly (user 2026-11-09).
- Automatic memory extraction or regex "correction" detection (B52): misfires, memory spam.
- Strict per-edit linting on every file type: Claude Code itself only relays the IDE's new diagnostics.
- A todo tool, deferred tool schemas, per-request dynamic system text: cache breaks or training-dependent.
- Copying Claude Code reminder text one to one; prose rule lines for trained traits (B18, B21, B23, B24, B33).
- Overriding third-party tool descriptions (B62): cache break plus upgrade upkeep.
- Second read guard (K-C4), pi-loop-police (K-C5): superseded by context-guard and loop-breaker.
- Head-preserving compaction (B103), summarizer tool guard (B60): staged compaction / upstream cover them.
- Encoded-payload, broad-kill and destructive-git guards (B41, B42, B39, B45): pi-guard already asks.
- Spawn result markers and resuming children (B94, B97): no spawns yet; small models forget markers.

## Done (newest first; details in the commits and the README)
- **`install.sh --check` + installer test** (2026-12-13): drift report without changes; hermetic test per profile
  (temp HOME, SteamOS base tools only); secret scan in pre-commit, also for the OpenRouter key and Crawl4AI token.
  Later: GitHub Actions (tests, installer test, secret scan on push).
- **Pinned versions everywhere** (2026-12-13): pi 1.9.1 (`config/pi-version`, `tools/pi-pin.sh`; desktop moved from
  1.5.0 after unit tests + a real local and remote session), all npm packages pinned (desktop/Deck had drifted:
  pi-usage-extension 0.10.1 vs 0.10.2), invariant test for pins and machine profiles; Radius intro off.
  Known: `llm-serve@` units end "failed" (exit 1) on a normal stop.
- **The desktop hosts SearXNG/Crawl4AI for every machine** (2026-12-13): web-host sockets also listen on the
  profile's WEB_LISTEN (LAN + Tailscale, FreeBind); clients use WEB_HOST + narrow ssrf ranges + a copy of the
  Crawl4AI token. The Deck's own containers removed (31 GB free).
- **LLM server files linked from the repo** (2026-12-13): `hosts/llm/install.sh` links bin, llm-serve yml, the unit
  and the bridge into place; `sync.sh` no longer copies them back (it had missed the 2026-11-10 sampling change).
- **Machine profiles** (2026-12-13): `machines/<name>.env` (roles, LLM_URL, WEB_HOST, ...; no secrets),
  `./install.sh` picks one by hostname and installs its roles; old flags override for now.
- **Repo split by role** (2026-12-13, user: "separate concerns, reproducible setup"): `desktop/` -> `hosts/llm/`,
  `services/` -> `hosts/web/` (installer `hosts/web/install.sh`), generated `interactive-shell.json` -> `config/`.
  Next: machine profiles, linked llm host files, desktop-hosted web services for every machine, pins, install test.
- **`remote-400k`, DeepSeek's default window** (2026-12-11, user: "400k is much more reliable"): `pi-remote --400k`,
  compaction 32K below 409,600; `--1m` keeps the full window. Children get the parent's window when it is larger.
- **SearXNG + Crawl4AI in the repo, started on first use** (2026-12-11, user: "I would not start them on login"):
  `services/` quadlets + socket + proxy (10 idle minutes stop them), `install.sh --services`, settings/token made
  once outside the repo; SearXNG moved to 18731. Desktop switched (old units kept as `*.service.old-<time>`); the Deck
  gets both. npm patches: `git apply` fallback where `patch` is missing (SteamOS).
- **`install.sh --remote-only`** (2026-12-11, user: the Deck without Tabby): no Tabby key, no local providers,
  DeepSeek default, OpenRouter key tested. Also for every fresh machine: pinned npm packages are installed with
  `pi install` (pi update skips pinned versions, so they came only at first start, after the npm patches were skipped).
- **Remote models need an approval per project** (2026-12-11, user: "a guard ... allow it once, always in the
  project, and it starts by default requiring permission"; 33 sessions of a local-only folder went to DeepSeek
  2026-11-28..30): pi-guard patch 0015, rule `remote_model` (ask), checked on `input` before anything is sent;
  `pi -p` without an approval is stopped. Remote session -> remote helper needs no approval.
- **Cards: `remoteModel`, `remoteMaxTurns`** (2026-12-11, user; 2026-11-29 a scout of a DeepSeek session went to
  the busy local GPU and died; 11 of 29 remote scouts hit the 30-turn warning): under a remote parent a helper runs
  its card's `remoteModel` (scout, worker: deepseek; general: inherit; absent = `model`); delegate's `model` still
  overrides, and in a remote session needs no approval in the no-UI lane. scout `remoteMaxTurns: 50`.
- **Hook modes per model** (2026-12-11, user; the 2026-11-28..30 period ran only on DeepSeek, with the hooks tuned
  for the 27B: 8.3 s submit call per message, 104 checkpoint notes, judges $0.50 of $2.45): `models` in
  `config/hooks.json` keyed by preset; DeepSeek every note hook in shadow (user: keep the data, the cost is fine),
  GLM all off (cost), local unchanged. `presetOf()` in `_lib/agents.ts` (also used by agents-harness).
- **Downscaled images as JPEG, short repeat note** (2026-12-11, post-mortem of 2026-11-28..30): 14 of 16
  compactions in one remote session were 413s from OpenRouter's 30 MB image cap (~50-65 PNGs of ~500 KB), and
  the downscale note was 72K tokens (83% of harness-note tokens). JPEG q85 (~6x smaller); full note once per run.
  `downscaled` logs `bytes`. zoom_image stays PNG.
- **No checkpoint in read-only helpers** (2026-12-11, post-mortem of 2026-11-28..30: the note told 25 of 29 scouts
  to write notes they have no tool for): `checkpoint` stays quiet when the card has neither write nor edit.
- **pi-guard auto mode** (2026-11-27, user; patch 0012): `/guard auto`, per project. A call that would ask is
  checked by the session's model through a lean side card (`guard-check`: your messages + the tool calls, no
  assistant text, no tool results; Claude Code's auto-mode shape). Stop -> block note; dialog after 3 in a row / 20
  per session; sudo and `.pi` always ask; allowed interpreters are checked too; children follow the parent.
  Logs: `pi-guard:auto-allow|auto-block|auto-escalate|auto-noverdict|auto-hard` (with `ms`).
- **pi-guard lost its built-in matchers after a saved approval** (found 2026-11-27 while building auto mode; patch
  0013): settings.json kept only `interactive_shell` in `guard.matchers` after a save, and loading replaced the
  defaults with that list: next session every bash command asked, in-project writes asked, and the `read` / bash
  deny rules were off (denyText still held). Fixed on load; install.sh had been masking it by rewriting the template.
- Skill `reflect` and `/review --fresh` (2026-11-27, user: "implement"; ideas from the user's `reflecting` and
  `reviewing-code` Claude Code skills). `reflect` = the parked /memory-review as a user-only skill: candidates from
  the user's messages, numbered list, saves only approved lines, corrections carry `- why:`. `/review --fresh` = the
  existing review by a scout that has not seen the session (it reads the diff itself); opt-in because a helper run
  costs ~5.6K prompt tokens ("review agents" stay skipped as an automatic step). Also `outside-in-planning` and
  `implementing-tdd` added as written by the user; the TDD skill's `/running-pytest`, `/linting-code`,
  `/reviewing-code` lines reworded to the project's own tools. Unit-tested only: try both live, then measure loads.
- Skills `brainstorm` and `write-skill` (2026-11-27, user: "go"; the essentials of superpowers brainstorming /
  writing-skills and Claude's skill-creator, ~1.8K and ~2.3K): user only (`disable-model-invocation`), checked
  hidden from the model's list; brainstorm tried once on DeepSeek (read first, one question, nothing built).
  write-skill not run yet: first real use is its test.
- Remote helpers are a `model` option on delegate, not cards of their own (2026-11-26, user: "remote versions of the
  agents that start using deepseek", chose the option over more cards): `delegate({agent: "scout", brief, model:
  "deepseek"})` runs worker, scout or general on a remote preset (`deepseek`, `glm`); prior art: the model override of
  Claude Code's Agent tool. Start key `<type>.<preset>`, generated into `interactive-shell.json` and the pi-guard
  rules (always ask); the card stays the type's. Cards `remote` and `remote-worker` (both on GLM) removed: the type
  list in the prompt is two cards shorter, one line on `model` longer. `answer` has `remote: false` (user: no remote
  answer). Gone with `remote-worker`: its turn cap of 150 (a remote worker now has the worker's 100; one past run
  took 102) and its spawn-only mode (a worker on a remote model may fork, with the remote fork note and the ask).
- Spawn cap 3 per location and the cap is a question, not a wall (2026-11-13, user: "make the cap an accept/reject action"):
  `limits.local` and `limits.remote` went 2 -> 3, and above the limit a UI session gets one `confirm` per call ("3 local
  helpers are already running (max 3). Start \"worker\" anyway?"): yes starts it and logs `max-approved`, no or a
  dismissed dialog keeps the old `max-blocked` note. A run without a UI (`pi -p`, the delegate child lane) never asks and
  stays blocked: nobody is there to answer. Text in `spawn.max_ask` (`config/agents/models.json`).
- `config/hooks.json` is modes only again (2026-11-13, user: note and shadow only say what to do with a hook; which
  calls run follows from them; a deterministic check is part of its hook). The `recheck` switch became the hook
  `grounding-recheck` (shadow: the answer after a grounding note is judged again for the log; logged under its own
  id, no longer as `ungrounded-claim` mode `capped` with a verdict). The `precheck` switch is gone: the verbatim
  check and its filter belong to the two grounding hooks in `hooks.ts`, at the behaviour that was shipped
  (`filter`); the variants `shadow`, `skip` and `off` are no longer settings. Engine rule: a call runs when a hook
  that names it fired and is in note or shadow; a hook at its cap is logged without a call.
- Remote checks run with thinking off (2026-11-13; second "hook harness error" the same day, the user's idea: turn
  thinking off, it will be cached anyway). With `reasoning: minimal` DeepSeek still thought: 150-1000 output tokens
  and 3-16 s a check, and past ~115K of context 7 of 16 checks failed (cap hit before any JSON 4, a tool call
  instead of an answer 3). Thinking off has a different prompt start, so the checks keep their own cache: only the
  first check of a session is billed in full, later ones for what was added since (simulated growing session and 2
  real `pi-remote -p` runs: submit-check 0.7 s, grounding-check 1.0-1.3 s, 11-46 output tokens, $0.00008 cached,
  $0.001 for the first on 10K). GLM refuses thinking off and falls back to minimal. Not yet seen: whether the
  tool-call replies stop at 120K+ of context. Trigger to look again: `side-call` errors "tool call instead of an
  answer" in a remote session after this date.
- Upstream provider pinned in remote sessions (2026-11-13; user: no preference among providers, price best, a
  static order so the cache is not invalidated). `routing.order` in `config/agents/models.json` = DeepInfra,
  InferenceNet, Novita, Morph: DeepSeek lands on DeepInfra, GLM on Novita (the others don't serve it at fp8+ and are
  skipped), fallbacks stay allowed. Chosen from OpenRouter's endpoint list by price with a warm cache; each
  candidate passed ZDR and cached when tried alone. Before: OpenRouter moved between InferenceNet and StepFun and
  billed 1 of 3 main follow-up requests and 2 of 3 parent-mode side calls uncached. After, 4 real `pi-remote -p`
  runs: 8 of 8 follow-up requests and 4 of 4 grounding calls were cache reads (a 9.8K-token grounding call
  $0.00008-0.0001, was $0.0004-0.003). A request that names its own `order` keeps it.
- Side calls in remote sessions (2026-11-13; the user saw "hooks harness encountered an error" in a `pi-remote`
  session). Cause: `_lib/side-call.ts` was local only, so every submit hook logged `mode: error` and the grounding
  judge gave no verdict on DeepSeek/GLM. Now a card runs on the session's own model (user: fine when the session is
  remote); a card on a remote preset in a local session asks once per session (user). Live in real `pi-remote -p`
  runs: submit-check and grounding-check answer on DeepSeek, GLM answers the same bodies; `reasoning: minimal`
  because `none` lost the cached prefix. Same round: `unverified-label` no longer fires on the word inside code or
  an identifier (it fired on a list of hook names that contained `unverified-label`).
- Grounded answers, after the post-mortem of the FMA session (2026-11-10, evening). Frame: a claim is observed this
  session, derived from that, recalled or guessed; a hallucination is a claim presented as better sourced than it is
  (catalog family in `docs/improvement-loop.md`). Tested by replaying two prompts ("Who voices the guy in FMA
  brootherhood…", "Who voices that guy in FMA?") with `pi -p`, 20 runs per arm on base Qwen (`qwen-160k`), which
  fails often enough to measure; counts by an automatic name check against a hand-made cast list (approximate).
  - web-harness: the line on every web result now says "build your answer from what these results show; what they
    don't show, look up or leave out" (was "check claims before relying on them"). **Unproven**: first answers wider
    than the question 15 -> 9 of 20 in its own arm, 14 of 20 in the next arm with the same line; Swift 1 -> 4 of 10.
  - hooks-harness: the grounding note says "leave them out unless the question needs them; if it does, look them up
    or say you don't know" (was "check these, or mark them as unverified"). Corrections still wrong 5 of 12 -> 2 of
    8; corrections with an "unverified" label 6 of 12 -> 1 of 8. The grounding-check card speaks of claims (names,
    numbers, dates are examples); 11 of 11 constructed cases.
  - `recheck: shadow` (config/hooks.json): the answer given after a capped run-end note is judged for the log only
    (mode `capped` + `judge`). First 9 uses: 1 flag, a correction that invented a new fact.
  - sessionstats: lookup-first `looked` split into `looked` / `looked, then flagged`.
  - Server: `temperature` in `~/.config/llm-serve/sampling-unsloth.yml` is no longer forced (default 1.0, a client
    value wins), so the side calls' temperature 0 is honoured: judges were sampling at 1.0 before. Claude Code
    through the bridge now runs at the temperature it sends.
  - Base Qwen vs Swift on the same replay (10 runs each, before the changes): a wrong first answer 4 of 10 vs 0 of
    10. Swift stays the daily model.
- After the first sessions on the hooks engine (2026-11-10, same day):
  - `retract` mode (user's idea; tried live in the TUI): an answer given without the lookup that was asked for
    becomes a thinking block and the note says "Previous message retracted". Shipped mode of `lookup-skipped`
    stays `note`; try with `HOOKS_MODE="lookup-first=shadow,lookup-skipped=retract"`.
  - `unverified-label`: a label instead of a lookup gets one push to search (the user's session: a wrong 2019 name
    marked "(from memory, unverified)" after a search for 1994 only).
  - `precheck: filter`: drops an "unsupported" claim whose names and numbers the session has shown (the user's
    session: "nothing supports Rowan Atkinson voices Zazu" with the search result naming him; one wasted turn).
  - submit-check: no lookup when the user asks for an answer from memory; `unsure-reading` + a rule line for typos
    ("Kion king" read as The Lion Guard, "obslisks" as ostriches). Spike: the call fixes easy typos and the model
    does too; on the hard ones it guesses wrong but says it is unsure, so the note names the word and never the
    guess. Live after the rule line: `Reading "Kion king" as "Lion King"`, right answer.
  - thinking-loop abort: one continuation per prompt after the aborted run has settled (the "Waiting" item; it
    killed 2 of 6 `multifile` runs). Unit-tested only: no live loop to try it on.
  - Lookup hint on vs off, hard tasks + web-zazu, 2 repeats: web-zazu 2/2 vs 0/2; the rest equal apart from one
    thinking-loop abort. The hint also fired on coding tasks ("look up the existing structure of rules.ts").
  - Wrap-up: `brief-check` answers with the changed subject term and the guesses, and its note quotes them
    (`stuck-check` stays a plain verdict: it only annotates). `test/integration/exttest.py` fixed for the modes-only
    config and run live: 7 of 7 (hook notes, the lookup hint, delegate in print mode).
  - Benchmark: `conflict` without the printed correction and with a repeated wrong figure, `misleading` with the
    cause four modules from the traceback (a format-version constant); not yet run against the model.
- Hooks engine (2026-11-10, user: "make it into hooks"; the submit-event unification of the handoff, pulled forward):
  `nudges-harness` is `hooks-harness`, and the router moved into it from `skills-harness`. A hook = predicate on a
  trigger (submit / tool result / run end / before delegate) + `text()`; a call = card + `when()` + answer schema
  (`calls.ts`); cards are `submit-check` (was router), `grounding-check`, `brief-check`, `stuck-check`. Calls
  answer with decisions and the hook writes the note from them (user: dynamic texts that say what to fix).
  `config/hooks.json` holds only modes (user: predicates, texts and the verify wiring live in TypeScript).
  New: `lookup-first` (submit-check says the message needs a fact looked up: a hint before the run),
  `lookup-skipped` (that was said and nothing was looked up: one continuation, no call), grounding claims with a
  kind (`unsupported` / `contradicted`) and a note per kind, `did {hook, said, did}` for every submit hook and one
  said -> did table in `sessionstats`. Old names still read: `NUDGES_DISABLE`, `NUDGES_CONFIG`, `SKILL_JUDGE_MODE`,
  `ROUTER_DELEGATE_MODE`, and old logs in the stats tool. Live cases: submit-check 16 of 16, grounding 21 of 22.
  Rule line and web-research (same day): a fact carries its source or "(from memory, unverified)", with two
  examples; research answers are written from a notes file.
  Not yet: `remember` and the clarifying question are
  further fields of submit-check (memory phase).
- Verbatim pre-check before the grounding judge (2026-11-10): `specifics()` / `notSeen()` in `rules.ts` take the
  numbers and capitalised names of the final answer and look for them in everything the session was shown (the
  branch's tool results, user messages, helper reports, and the run's own results). Missing items are appended to
  the judge's evidence and logged. `judge.precheck`: `shadow` (shipped: the judge always runs), `skip` (nothing
  missing = no judge call, `mode: verbatim-ok`), `off`. Deviation from the approved text ("all found -> no judge"):
  both wrong-relation errors seen so far (Seth Rogen as Zazu, One Pace as a Naruto cut) have every token on the
  page. Replay over the 12 judged answers on disk: 4 all found (judge ok on all 4, one of them the One Pace answer
  the judge itself missed), 8 with something missing (judge: 4 flag, 4 ok). So a skip saves about a third of the
  calls (~1 s each), not most. Judge cases: grounding 22 of 22 with the new card line.
  `sessionstats.py`: pre-check table; `--since` now applies to the side-call, router and judged tables too (they
  counted every session: 59 router calls shown for a day that had 10).
- Post-mortem 2026-11-10 (same day as the grounding commit, so no session had run on it): nothing to promote or
  drop. Seen in the 4 real sessions before it: 2 of 2 delegations read the report file (both reports fit the new
  cap); `brief-check` passed a brief with a wrong "likely" guess (1 of 2); a helper's flagged claim was repeated by
  the main answer and passed there (the report supports it); 3 of 5 spinner questions answered from memory.
- Grounding and first-use fixes (2026-11-10, on main, after the user's first two real sessions on round 3):
  - `ungrounded-claim` is live: a run that read sources and ends with claims no tool result supports gets one
    continuation ("check these, or mark them as unverified"), gated by `judge-grounding`. `unsourced-answer` (the
    same check for an answer given without reading anything) logs in shadow until its flag rate on ordinary chat
    is known; the card passes undisputed basics and claims marked unverified.
  - `judge.label` in `config/nudges.json`: each judge's waiting line ("Checking the answer against its sources…").
  - Skill `harness-help`: questions about pi or the harness are looked up (`/harness`, stats tool, README, pi
    docs) or answered "I don't know" (user: a skill, as in Claude Code). web-research: counts, dates and names
    carry a source, "(single source)" when there is only one.
  - Fixes: a run-end judge left pi's "Working" spinner on; helper reports were cut at 2.4K chars (now 6K / 60
    lines) so the model read the report file anyway; the grounding judge saw only 2K of the answer (now 8K).
  Watch: `nudges-harness:unsourced-answer` flags you agree with (>= 3 -> note), `ungrounded-claim` notes that were
  wrong (>= 2 -> back to shadow), `harness-help` loads (0 after a week of questions about pi -> router hint).
- Harness round 3, branch `harness-round-3` (2026-11-10; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  - `delegate({agent, brief, mode?})` (agents-harness): through interactive_shell with a UI (background; attach,
    input, archive stay), a plain child without one; a finished helper's report arrives as one message (in the run
    the notice starts, steered in, or starting a run itself when the notice is lost). Live: 3 main turns per
    delegation in the TUI (was 4-5 plus a report-file read).
  - Rule engine: run-end and pre-delegate events, judge stage (`_lib/judge.ts`, `config/agents/judge-*.md`,
    `{ok, reason}`); `unchecked-edit` (note), `ungrounded-claim` and `brief-check` (shadow, judged), `judge-stuck`
    on the loop rules. `test/bench/judges.py`: 13 of 13 constructed cases, 0.2-1.1 s.
  - `/harness`; `sessionstats`: judged rules, delegate lines; benchmark: web tasks, `web-session`, helper columns.
  - Benchmark, same day, 2 repeats (web) / 1 (offline): offline 8/8, no slowdown. Web **direct** 10/10, 321 s model
    time, +53K main context; **delegate hint on** 9/10, helpers used in 5 of 10 runs (both JoJo, both obelisks, one
    pope), +19K main context (-64%; JoJo 15.6K -> 3.4K), wall time 707 s -> 1,092 s (+54%: a helper took 211-273 s
    on JoJo against ~100 s of model time direct). The one failure was a direct answer from memory (Zazu 1994).
    So: delegation buys context with time, as judged before; the hint is now followed (5 of 5 research runs that
    got it, against 5 of 17 before the tool).
  - In shadow the grounding judge flagged 4 of 22 answers (a count taken from memory, one from a headline, wrong
    line numbers twice) and passed a wrong one whose source was wrong (Stone Ocean "12 episodes" was on a page).
- Harness round 2, branch `harness-round-2` (2026-11-10; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  - nudges-harness is one engine: `history.ts` (per-run call history), `rules.ts` (the table), `config/nudges.json`
    (mode note/shadow/off, cap per run 2, texts). Old nudges unchanged in trigger and text, counted per run (user
    prompt); log kinds are rule ids. New rules in shadow: `cycle`, `repeat`, `same-error` (Gemini CLI / Qwen Code /
    OpenHands signatures), `batch`. pi-death-loop-guard stays the hard block for identical calls.
  - checkpoint reworded for any kind of task (user 2026-11-10): "N turns of reading with nothing written down" ->
    plan or a notes file under `.agent/tmp/`; same trigger (a notes file is a write). Live: the model wrote its
    findings to `.agent/tmp/` right after the note (it chose the rules' scratch place over the `.agent/notes/` the first
    wording named, so the wording now says tmp). Replaces the open question of
    restricting it to runs that already edited.
  - toolcall-harness: a tool call lost at the output limit gets "write the file in parts" instead of "send it
    again" (cause `cut-at-limit`).
  - compaction-harness: optional thinking stubs in a stub batch (`COMPACT_STUB_THINKING=1`, off).
  - `test/bench/run.py`: 7 tasks x repeats x arms against the live model. Run of 2026-11-10 on `swift-160k`, 3
    repeats, arms interleaved: medium 20/21 passed, 1,167 s model time, 86.6K output (35.5K thinking); **high**
    19/21, 1,405 s (+20%), 108.8K output (+26%), 53.8K thinking (+52%): medium stays the default. All new nudges on:
    21/21, 1,174 s; none of the three loop rules fired on these tasks (so: silent on normal work, effect unproven).
    Two identical configs differed by 0.6% in total model time and by up to 3x on a single task: read totals.
  - Live: exttest `same_error_nudge`, `batch_nudge` pass; an interactive session on a real task (a `--perf-json`
    flag + test in a clone of this repo) finished in 13 turns with its test passing, and showed the batch note
    landing on a write result (fixed: only on a further lookup).
- perf-harness (2026-11-10, branch harness-round-2; plan `~/.claude/plans/ok-actually-i-ll-leave-soft-globe.md`):
  cache-harness renamed, new part `turns` (one log per model turn: tokens, duration, time to the first token, tool
  time, biggest tool-call argument); `sessionstats.py --perf` (time split, depth bands, slow turns by cause,
  thinking share, batching, replies at the output limit) also reads sessions from before the log. Baseline, 1,745
  local turns: thinking 55% of output, 18% of turns with calls batch, 68 turns over 60 s = 26% of model time, 1
  reply cut at the output limit with its tool call lost, 11 tool calls over 20K chars. Live: a cold 8.7K prefix
  took 8.1 s to the first token, warm turns 0.3-0.6 s.
- web-research skill: MediaWiki tables / blocked Fandom pages via the wiki's api.php wikitext (2026-11-09; second case
  after Fandom 403 on 2026-11-08: Wikipedia tables dropped by Readability, see Waiting).
- AGENTS.md: "Don't add facts the user didn't ask for unless you checked them this session" (2026-11-09; the Zazu
  answer added an unchecked 2019 voice actor, wrong, and bent a source that named the right one to fit recall).
- recap-harness (2026-11-09): Claude Code's away summary (2.1.319, read from the binary: 3 min after the turn,
  min(3 min, 0.8 x cache TTL), only while the cache is warm, terminal blurred, >= 3 user messages, >= 2 since the last
  recap, no draft, no background work, first 3 recaps say how to disable). Ours: 3 min idle, no focus check, no
  disable note (user), parent-mode side call on the cached prefix, a widget (UI only).
- Router in parent mode + "Judging…" widget (2026-11-09; session test: delegation kept ~19K out of the main context,
  but the lean router routed follow-ups as research and blocked 12-15 s behind a running scout with nothing on
  screen): the router sees the conversation (lean on the first message); TabbyAPI `json_schema` constrains its output
  (live: parent mode without it slipped into prose / a tool call in 2 of 7, with it 0 of 3; warm 0.3-0.5 s);
  side calls show a spinner widget with label + preview while they wait (pi draws neither the message nor its
  working indicator before before_agent_start returns); timeout 90 s, never skipped.
- Router hint, second round (2026-11-09; the first "a scout can do it" was read and declined: "just 1-2 web_search
  calls"): AGENTS.md says why context matters ("the scarce resource: everything you read stays in it, slows every
  later turn, is what gets summarized away"), replacing the first delegation bullet (+~20 tokens); hint "strongly
  consider a scout ... lookups that look like 1-2 calls often grow" (a directive was rejected by the user); skill part
  dropped when delegating; no hint in plan mode; `verdict-delegated` instead of a skill miss.
- JoJo post-mortem fixes (2026-11-09; the router said scout, the model researched page by page in the main
  context, ~40% of the growth was its own thinking: reconciling invented "memory" and counting by hand): router
  delegate verdict promoted to a hint (`ROUTER_DELEGATE_MODE`, default hint), router card names counts / lists /
  comparisons / current status across pages; AGENTS.md top rule: "the source wins over your recall" and
  arithmetic/counting/date math via `python3 -c`; delegation bullets trimmed (AGENTS.md net -74 chars); the
  edit-free checkpoint note points at a scout in the main session. Dropped: a question-type delegation rule in
  AGENTS.md (too specific; lives on the router card).
- Skills `debug` and `verify` (2026-11-09; +~90 always-on tokens): debug = reproduce, locate (scout for the reading),
  <= 3 hypotheses, fix, prove with the repro; verify = run the changed path through its real entry point (absorbs
  B7 run-app recipes). verify on worker/remote-worker cards. Router live: picks them for "test fails, no idea why"
  / "make sure the flag works".
- Delegation, moderate (2026-11-09; Claude Code's Explore/delegation prompts, its 2.1.319 restraint text not
  copied: opposite cost model): AGENTS.md says when to hand reading to `scout`/`answer` (several files/logs/pages
  you won't need verbatim; 1-3 known calls stay), guesses in briefs marked unverified, helpers check brief claims
  and open their report with the task as understood (+~75 tokens); fork header "the conversation above is
  reference, not work to continue"; `answer` checks stated facts. skill-judge -> router card (skill + delegate,
  delegate shadow only, `route {said, did}`); sessionstats "Delegation" section (baseline above).
- Unlisted skill loads logged 2026-11-09: a model read of a skill not in the session's prompt list (hidden helper
  skill, or not given to the agent) is `skills-harness:load-unlisted`; never blocked (skills advertise, not enforce).
- Extension naming 2026-11-09: 24 extensions -> 19 `<subject>-harness` (bash, read, edit, web, tags, thinking,
  nudges, toolcall, images, agents, remote, compaction, cache, memory, skills, commands, shell-archive; pi-guard /
  pi-plan keep upstream names). Merged ones keep their old extensions as parts (`edit-harness/path.ts`...);
  off-switches `<SUBJECT>[_<PART>]_DISABLE` with every old name as an alias (`_lib` `disabled()`); log `ext` =
  folder name, sessionstats counts old names under the new ones (path/write `block` -> `path-block` /
  `write-block`); persisted entry types (`compaction-manager` stubs, `coding` done-when) keep their names. README
  gets an "acts" column. Pure refactor: whole-stack scenario output byte-identical before/after.
- Web fetch round 2026-11-09: web notes moved to web-save; refetch of a URL that already failed is blocked
  (`repeat-blocked`, one retry for timeout/network/429/503); curl-impersonate (`curl_chrome146`) for page fetches;
  Crawl4AI 0.9.5 headless fallback (user service, token) - Reddit + YouTube results pages now return text,
  npmjs/fandom 403 stay blocked; npm patch 0003 keeps 404/410 final (the fallback rendered Wikipedia's not-found
  page as content); `screenshot.py` in the web-research skill. Not done: YouTube transcripts via yt-dlp - YouTube
  asks to sign in ("confirm you're not a bot") from this IP; cookies would be authFetch-style access (excluded).
- Refinement round 2026-11-09: fetch-failed note + curl-after-fail log (harness-guard), web-research line;
  sessionstats skills table (baseline 81 sessions: recall 3, web-research 2, code-search/wait-and-watch 0);
  pi-guard 0011 children inherit session approvals; side calls (`_lib/side-call.ts`, `modes: side` cards) +
  skill-judge in shadow; AGENTS.md examples for report, memory line, web lookup, brief (+~50 tokens). Live:
  judge 4/4 right on test prompts, ~400 ms, ~240 prompt tokens; parent-mode side call on a 15.5K prefix 0.3 s with
  15,360 cached (cold 13.5 s), and the main request after it still 15,360 cached (no eviction).
- Fetched web text marked as untrusted (2026-11-09, harness critic #11): harness-guard prepends one tagged line
  (~25 tokens) to non-error `fetch_content` / `web_search` / `get_search_content` results. Watch: prefix-audit
  UNEXPECTED stays 0. Fingerprinting retried denials (critic #17/#18): dropped (targets can't be pulled out of
  arbitrary shell/Python reliably; the guard texts already say don't work around a block).
- Compaction failure breaker (2026-11-09, harness critic #1; Claude Code `mfr=3`): `compact-failed` logged for
  every failure (pi emits it on all paths, also the idle `ctx.compact`); 3 in a row cancel automatic compaction for
  the session, one notice; `/compact` always runs. Watch: `compaction-manager:compact-failed` / `breaker-tripped`.
- sessionstats: how runs end (harness critic #9) + length stops; `--cache` misses by cause (2026-11-09). First
  run (local, 4 days): 94.2% hit; re-read after the first request ~1.48M tokens: stub batches 482K, compactions
  420K, previous reply re-rendered 276K (normal), 3 UNEXPECTED prefix breaks 210K (2026-11-07), thinking-level
  changes 76K. Remote: 125 provider-side misses, 2.47M tokens, with our prefix unchanged (OpenRouter routing to cold
  endpoints? `allow_fallbacks: true`). Runs: 87% completed, 7% aborted, 5% unfinished, 0 length stops.
- Compaction point = window - 32K for every provider (2026-11-09, your call; was ~76%, max 160K). 32K = the turn
  that crosses the point (tool results + reply up to 16K incl. 8K thinking) + the summary request. 64K now
  compacts at 32K; 256K at 229K. Risk: the 160K cap was for cold re-reads near pi's 5-minute request timeout
  (2026-11-05); watch for a timeout on a cold request above ~160K (after a server restart or a tier switch).
- Turn cap for spawned children (2026-11-09, harness critic #14; Claude Code forks: `maxTurns: 200`): card field
  `maxTurns`, default `turns.default` 100 in models.json (texts there too); scout 30, answer 8, remote-worker 150,
  from past children (scout <= 12 turns, worker 27-93, remote-worker up to 102). Warn note at max - min(5, max/3), every tool call
  blocked from max, abort after 2 more turns, report marked "stopped at the turn limit". Brief's run only.
  Watch: `spawn-guard:max-turns-*` logs.
- Remote models via OpenRouter (2026-11-08): providers `remote-256k` (= local-256k compaction) / `remote-1m`
  (`tools/gen-remote-providers.py`), preset `deepseek` (V4.1 Flash 1017; your choice: one model, no EU-only),
  `tools/pi-remote` (`--1m`, `--no-think-cap`), cards `remote` / `remote-worker` (always ask), `remote-guard` (ZDR
  routing forced + per-call cost log), compaction-manager and spawn-guard treat remote like local. Switching rules:
  a remote fork/spawn sends the conversation/brief to OpenRouter only after your approval; a remote parent spawns
  `model: local` types locally and `inherit` types on its own preset and window (also after `/model`); local KV
  and the provider's prompt cache are separate (a fork across them reads cold); compaction follows the window
  of the provider in use; limits per pool (`local` 2, `remote` 2).
- Lean agent type `answer` (2026-11-08): `systemPrompt: replace`, `agentsMd: false`, effort `off`, read/grep/find/ls;
  first request 1,194 tokens (scout ~5.6K); memory and pi-plan honour `PI_AGENT_LEAN=1`
- Answer agent for long pages (2026-11-08): replaces the 12K refusal (which never ran: pi loads pi-web-access's
  bundle dist/index.js, not the .ts files; patch 0002 carries 0001 into the bundle, generated + checked). Over 10K tokens the page is saved, the answer
  call gets an outline + 8K window and reads on with find_in_page/read_page (pi-web-access patch 0001); search
  answers via `workflow: "auto-summary"` (`summaryModel: current:off`); skill/AGENTS name `mode: "answer"`
  (a scout's prompts without it were ignored); web-save decides by `input.mode`
- One global thinking cap (2026-11-08): per-type budgets dropped (their reason, keeping one shared prompt for
  children, is gone with per-type effort; 3 hits in 1,233 local replies; scouts never hit theirs). Presets
  local-small/local-medium removed; types differ by effort only
- Answer-mode size cap (2026-11-08): a scout's `fetch_content` answer on a 299K-char page sent 69K tokens cold to
  the local model (answer model = session model) and stalled the parent 60 s. `fetch.answerMaxTokens` 12000 (npm
  patch pi-web-access 0001, package pinned 0.46.0): longer pages are refused, web-save saves them, AGENTS.md says
  to search the file
- Agent cards v2 (2026-11-08): Claude-style frontmatter (`name` = spawn key, `model` preset, `effort`, `tools`,
  `disallowedTools`, `skills`, `isolation`) + `modes`/`spawn`/`nudge`; `config/agents/models.json` (presets with
  thinking budget, limits, every spawn/fork text). Forks never touch the prefix: the card goes into the fork message
  (effort = the template's own sentence), spawn-guard blocks the card's tools; any type may fork (npm patch 0002);
  general is `general` (no more key `pi`); pi-guard `spawn:default` for a spawn without agent
- Agent types for spawned helpers (2026-11-08): `config/agents/{scout,worker,general}.md` + `tools/pi-agent` +
  `tools/gen-agents.py`; full tier window for every type (switching costs ~1 s from the RAM/SSD cache tiers);
  pi-guard patch 0010 (`spawn:<key>`), spawn-guard (type keys, nudge, STOP note before forks, per-location limits,
  children write `.agent/reports/` and exit), thinking budget per type, interactive-shell tool text patch,
  `local-child` provider retired (3406684..)
- pi-btw removed (2026-11-08): every /btw was a full cold re-read; cache-warm replacement parked under "Your decisions"
- compaction-manager: `/compact-stub` (stage 1 on demand + pre-warm); the summary format now reaches every compaction
  path (threshold and `/compact` used pi's plain one) (2026-11-08)
- 782acca pi-plan cache-stable (N-L3-1): constant system text, same tool list, mode as tagged messages, tool_call
  enforcement; approved plan -> `.agent/plan-<name>.md` ticked from [DONE:n] (B16); named plan files
  `.agent/plan-<task-name>.md` (rule + compaction-manager re-attaches only this session's plan) (2026-11-08).
  To verify live: one /plan round trip logs no `cache-break-UNEXPECTED`.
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
