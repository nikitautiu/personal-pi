# pi-config backlog

The one live list of harness ideas: done, next, waiting for evidence, rejected. Update it in the same commit as the
change. The README describes what exists. `docs/improvement-loop.md` says how to promote items from session evidence.
History and research notes, not kept current: `docs/history/tweaks-backlog.md`, `cc-steering-*-2026-11-05.md`.
Ids: B/N = the steering review (`cc-steering-backlog-2026-11-05.md`), K/M/C/... = checklist J of the tweaks backlog.

## Next (approved, not built)
- [ ] **CI** (2026-12-13): GitHub Actions on push: `npm test` (unit, installer and host-installer tests), the
      generators' `--check`, `tools/secret-scan.sh`. Hermetic already; needs only node + python3 on the runner.
- [ ] **`--check` for the host installers** (2026-12-13): `hosts/llm/install.sh --check` / `hosts/web/install.sh
      --check`: links, drop-ins and image digests against the config, no changes; same exit codes as `install.sh`.
- [ ] **npm-patches inventory** (2026-12-13): one table (package, pinned version, patch, why, upstream status) in
      `npm-patches/README.md`, checked by a test against `config/settings.json` pins, so a version bump shows which
      patches must be redone.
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

- **pi-guard 0022/0023: auto stops block by default, dialog behind ask, saves merge** (2026-12-29, user): a stop
  blocks silently again (`Auto mode: <reason>` back to the assistant); `/guard auto ask [on|off]` (per project,
  `guard.autoProjects[root].ask`, default off) makes stops open the classic `ApprovalDialog` (full command, judge
  reason, Allow once / Always allow this in this project / Keep blocked) instead of `ctx.ui.select`; 3-stop
  escalation removed. Rule and provision saves re-read settings.json before writing and the judge reloads
  `guard.autoProjects` from disk, so concurrent sessions in img-gen-loop no longer drop each other's approvals (14
  provisions logged, 3 left in settings.json before). `guard-check.md`: detached jobs with a log + pid/name inside
  the project are fine (matches `wait-and-watch`'s nohup).

- **pi 1.12.0** (2026-12-27): bumped from 1.9.1 (`config/pi-version`, `tools/pi-pin.sh`; 1.9.1 release kept for
  rollback). Checked: `npm test`, npm-patch checks, `pi --list-models`, remote smoke session; local smoke skipped (no
  Tabby configured on this machine); `install.sh --check` still reports pre-existing drift (`guard.rules`,
  `notices`/`showCacheMissNotices`, web-search hostname).

- **Memory v1: flat files, per-file budget, constrained tools** (2026-12-27, user: plan approved): shared/project
  memory are flat dated lines; 2,000 chars (~500 tokens) per file, oldest lines omitted on overflow; `save_memory` /
  `update_memory` tools validate secrets, duplicates, line length and budget; model `edit`/`write` to memory files
  blocked; `/remember` shares the save path; `reflect`, `recall`, postmortem prompt and `/memory-init` updated.
  `/dream` (side card `memory-dream`) writes `.proposed` files; `/dream --apply` backs up and applies; idle timer
  after a dirty save makes a proposal-only pass (cooldown, GPU-busy/pending skips, abort on input); never edits AGENTS.md.
  Save-trigger wording in AGENTS.md/promptGuidelines (save without being asked on corrections/preferences/quiet
  confirmations); manual `/dream --deep [days]` mines recent session excerpts (`recall.py recent`, user messages +
  summaries only, `memory-mine` side card) into `.proposed`, `lastDeepDreamAt` state; never idle, never AGENTS.md.

- **DeepSeek delegation nudges off; model-switch prompt fix** (2026-12-17): `suggest-delegate` and `delegate-reads`
  are `off` on `deepseek-1214`/`deepseek-1017` (post-mortem: 4 of 15 live suggest-delegate notes led to a delegate,
  most ignores were 1-3-call Q&A; submit-check no longer runs there). `config/AGENTS.md` delegation section now
  names the 4+ files/pages threshold, agent-type choice, and `delegate` vs direct `interactive_shell` for other
  agent CLIs. `model-prompt-harness` syncs on `model_select` and removes a stale section; `pi-plan` refreshes
  `systemPromptOptions.model` from `ctx.model` before forcing the prompt, so the startup Qwen `<model>` section no
  longer sticks after a switch. Tests: model-prompt-harness + pi-plan cases added and green; full suite still has
  the 4 unrelated agents-harness failures.
- **`wait` tool + delegation wording** (2026-12-15): `wait({sessionId?})` in `agents-harness/delegate.ts` pauses for a
  background helper report when the model has nothing else to do, returns it inline, suppresses the duplicate
  message, caps at `WAIT_MAX_MS` (270s), handles abort/missing reports, and logs `wait-*`; `delegate` result and
  `AGENTS.md` now say continue non-overlapping work or call `wait` / end turn, don't poll or duplicate (opencode
  wording). Unit tests added; DeepSeek candidate line updated. Live tmux smoke not run.
- **Per-model prompt sections + opencode behavior rules** (2026-12-15): `model-prompt-harness` injects
  `config/model-prompts/<preset>.md` (exact preset, then family prefix; frozen per preset; lean helpers skipped;
  `MODEL_PROMPT_DISABLE`) before `pi-plan`; local-only framing moved to `local.md`, common `AGENTS.md` made
  model-neutral and given five behavior rules from opencode (question != edit, no invented blockers, steering,
  compaction continuation, self-contained report, no unsolicited warnings). DeepSeek delegation A/B pending live
  sessions; no `deepseek.md` yet. Tests: new unit test + invariants green (4 unrelated agents-harness failures
  remain in the full suite).
- GLM-5.3 Flash, and no more 256K remote window (2026-12-14). Remote models run on `remote-400k` or `remote-1m` only
  (user: the 256K tier is not needed there). `z-ai/glm-5.3-flash` ($0.074/$0.24 per 1M, 1M ctx, text+image) gets its
  own preset `glm-flash`; it is served mostly at fp4/nvfp4, so a preset may now carry a `routing` override
  (`quantizations` fp8..nvfp4 here) that `remoteRouting()`/`withRouting()` merge for that model only — `zdr` and
  `data_collection` are applied last and cannot be overridden. Live: a `pi-personal -p` run answered, hooks profile
  `glm-flash` applied all-off. Not yet seen: which upstream provider serves it and whether the relaxed list is what
  routes there (needs a request with `order` unpinned); GLM-5.3's cost estimate corrected to OpenRouter's current
  0.0697/1.4.
- **Machine-independent installer; inference as endpoints; pi only** (2026-12-13, `docs/spec.md`): the installer
  takes endpoints and key files (flags > env > `--config`), knows no machines; `machines/*.env` are templates. One
  `tabby` provider whose window comes from the server (tabby-harness) replaces 13 `local-<N>k` providers;
  `pi-personal` replaces pi-local / pi-remote; `/think-cap off`; extensions take URL + key from pi's registry;
  pi-guard decides OpenRouter by endpoint; `sync.sh` copies settings only. Hosts: no Claude bridge, listen
  addresses instead of 0.0.0.0, scheduler in the foreground (clean stops), web idle per service. The post-mortem
  is a pi skill; `tools/claude/` and the steering workflow are gone. Reviewed by an independent critic first.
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
- Older entries (before 2026-11-13): `docs/history/backlog-done-2026.md`.
