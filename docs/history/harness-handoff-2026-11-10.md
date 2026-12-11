# pi harness: handoff after rounds 2 and 3 (2026-11-10)

For the next session. Everything below is on `main` of `~/Documents/local_llm/pi-config` (pi loads that checkout in
place, so main is live). Unit tests: `npm test`. The one unstaged change, `prompts/uncensored.md`, is the user's:
leave it. Full history of today: `BACKLOG.md` "Done" (rounds 2 and 3) and `git log`.

## State
- Server: `llm-serve@swift-160k` (6,4 cache) is the daily tier. Default thinking: medium (benchmarked: high costs
  +20% time, no better pass rate).
- Round 2 (merged): `perf-harness` + `sessionstats.py --perf`; `nudges-harness` as a rule table
  (`rules.ts`, `history.ts`, `config/nudges.json`); output-limit note in `toolcall-harness`; thinking stubs
  (`COMPACT_STUB_THINKING`, off); `test/bench/run.py`.
- After round 3, on main: fixes from the first real sessions (stuck spinner, report cap, judge evidence), the
  grounding note live, skill `harness-help`. See BACKLOG "Done", first entry.
- Round 3 (merged): `delegate` tool (`extensions/agents-harness/delegate.ts`); run-end and pre-delegate events and
  the judge stage in `nudges-harness` (`extensions/_lib/judge.ts`, `config/agents/judge-*.md`); `/harness`;
  web tasks, `web-session` and `test/bench/judges.py` in the benchmark; `batch` counts bash lookups.
- Removed again: run stubs (`COMPACT_RUN_STUB`). See BACKLOG "Run stubs" for why and when to revisit.
- Branches `harness-round-2` and `harness-round-3` are merged and can be deleted.

## What is in shadow, waiting for evidence
`config/nudges.json` decides. In shadow: `cycle`, `repeat`, `same-error` (each with `judge-stuck` annotating),
`batch`, `ungrounded-claim` (`judge-grounding`), `brief-check` (`judge-brief`). Live: `checkpoint`, `git-streak`,
`no-tests`, `verified`, `unchecked-edit`.
To review: `python3 tools/sessionstats.py --since 2026-11-10` (sections "Judged rules", "delegate tool", what
fired) or `/harness` inside a session. Promote a rule by setting `"mode": "note"`; for the two judged rules the
judge then gates the note (`judge.mode: gate` is already set). Delete what misfires.

## Remaining plan, in order
The user is fine with development between their own work cycles; check in after each phase. Big architectural
choices are theirs. Constraints unchanged: prefix cache append-only, cheapest form first, off-switch + log kind
for every detector, new behaviour starts in shadow or behind a switch, prior art named, no new npm-package patches.

### 1. Harder benchmark (asked for by the user)
The current tasks are easy and noisy (the same JoJo question took 126 s and 364 s), so they only catch
regressions and measure time. Add to `test/bench/run.py`:
- a multi-file change in a real-sized codebase (candidates: a pinned open-source repo checkout under
  `~/models/_filler`, or this repo itself as the fixture);
- a debugging task whose first clue is misleading (the real cause is elsewhere);
- research questions that need two conflicting sources reconciled (a source that is wrong on one fact);
- scoring on the content of the answer, not only a final formatted line; keep every run's work dir.
Use it to re-run: medium vs high thinking, delegate hint on vs off, the shadow rules switched to note.

### 2. Skills phase
Start with one question to the user: which to add. Candidates, each <= 35 description tokens and <= 40 body lines,
prior art named: `brainstorm` (design before build: goal and constraints, 2-3 options with trade-offs, a
recommendation, no edits until a go; superpowers brainstorming, Claude Code plan mode), `test-first`, `simplify`
(as a user command, 0 always-on tokens).
- `web-research`: add the notes pattern the live JoJo run produced on its own (fact + source per line, then a
  consistency line) and the `delegate` call. Notes were written in only 1 of ~15 web runs today, because the
  checkpoint fires after 6 turns and most research ends sooner.
- Router: decide the skill verdict (shadow -> hint, or drop the skill half) from a benchmark arm with
  `SKILL_JUDGE_MODE=hint` plus the logged `verdict-missed` entries.
- Keep the skills section within budget (1.1K tokens now). Verify with the benchmark and one live session. Stop.

### 3. Memory phase
Start with one question to the user: how proposals are approved. Lean: the router side call that already runs at
message submit (+0.3 s, warm prefix; the user likes cheap work at submit) also returns `remember` (one line or
null) when the message states a preference, a correction or a durable fact; shown to the user, saved only on
approval; `/memory-review` lists pending ones. Format, budget and staleness: BACKLOG "Memory" table.
- Do the submit-event unification here, where it pays: today the router (`skills-harness`, answer
  `{skill, delegate}`, env vars `SKILL_JUDGE_MODE` / `ROUTER_DELEGATE_MODE`, 90 s wait) and the judges
  (`nudges-harness` table, `{ok, reason}`, `config/nudges.json`) share only the side-call layer. With `remember`
  the submit call feeds three rules, so: add `submit` as a fourth event of the rule table, move the router's modes
  into `config/nudges.json`, let a card declare its own answer schema (yes/no stays the default), log it like the
  other rules. One call at submit, not three. No behaviour change for skill and delegate hints.
Verify with scripted prompts (corrections, preferences, task chatter that must not be saved). Stop.

### 4. Smaller follow-ups (any time)
- Always-on prompt is 9.8K tokens (7.7K on 2026-11-05): `config/AGENTS.md` is 2.7K of it. One audit pass.
- `pi update` smoke check: `delegate` depends on pi-interactive-shell's `interactive-shell:transfer` event and
  the `details.sessionId` of its dispatch result. `test/integration/exttest.py delegate_print_mode` covers the
  child lane only; add a TUI check (tmux) or a version assert.
- Thinking-loop abort leaves the run dead; `pi -p` + background helper (BACKLOG "Waiting").
- Parked by the user: Qwen3.8-27B-pi (quantize and try later). Off the table: desktop on the iGPU.

### 5. Additions the user approved on 2026-11-10 ("add everything")
From the question "what would you add if this harness were yours". None is built. Suggested order:
1. **Ablation as a habit.** Run `test/bench/run.py` with one extension or rule disabled per arm against a baseline
   in the same server session; keep what moves the numbers, question what does not. Firing counts are weak
   evidence, an ablation result is strong evidence. (A tiny 829-token harness was within 2 points of a 16K one on
   Qwen models in one study.) Needs the harder benchmark first to be worth much.
2. **Post-mortems on demand, not automatic** (user: no scheduled job). The reusable prompt is
   `pi-config/docs/postmortem-prompt.md`: numbers, what fired and what the model did next, the worst sessions,
   backlog triggers, optional ablation; findings and proposals only, no edits before a go.
3. **Undo for every run.** A mechanical git snapshot before a run's first edit and a command to roll a run back
   (Claude Code's checkpoints / rewind). Zero tokens, no model call. First check what pi already offers.
4. **One clarifying question at submit, when it changes the work.** The submit-time side call also judges "is
   this ambiguous in a way that leads to different work?" (obelisks vs ostriches). Shadow first: a small model
   that over-asks is worse than one that guesses. Fits the submit-event unification in the memory phase.
5. **Source quality for facts.** For counts, dates and names: two independent sources or an explicit
   "single source" label; in the web-research skill, with the grounding judge checking for the label. Seen: a
   wrong count that a page did state (Stone Ocean "12 episodes"), which a grounding check cannot catch.
6. **One task file as the spine.** Plan, findings and decisions in one file per task, re-attached after
   compaction and shown on request; today plan and notes are separate and notes are rarely written.

### 6. Grounding: fewer unsubstantiated claims (user 2026-11-10, after the first real sessions)
**Status, same day (commit after b6d88fa on main):** 2 is DONE for runs that read sources (`ungrounded-claim`
is live, gated by the judge); 1 is DONE in shadow as its own rule `unsourced-answer`; 3 is DONE as the skill
`harness-help` (user: a skill, not a router value); 4 is a line in the web-research skill (the judge does not check
the label yet). Per-judge waiting lines: `judge.label`. Left to do: read the `unsourced-answer` shadow flags after
some real use and promote or drop it; add the "answer from memory" trap tasks to the benchmark; decide whether
the judge should require the source label.
Seen: asked why a spinner was stuck, the model answered twice with confident explanations it had no way to know
("the normal pi indicator", "just a stuck indicator"); earlier the Zazu actor and a JoJo count from memory. The
rule line in AGENTS.md ("check before stating; else say unverified") is not enough for a small model. Techniques,
cheapest first; each fits the existing rule table and judge cards:
1. **Widen `ungrounded-claim` to runs that read nothing.** Today it only triggers when the run read a source, so
   an answer given purely from memory is never checked. Drop that condition; the judge card already passes
   answers without specific claims, add "undisputed basics (common definitions, basic syntax) are fine". Shadow
   first to see the flag rate on ordinary chat, then gate.
2. **Promote `ungrounded-claim` from shadow to a gated note.** On flag the model gets one continuation: "no tool
   result supports: <claims>. Check these, or mark them as unverified." This is chain-of-verification reduced to
   one judged step. Shadow record so far: about 7 flags in ~30 answers, 6 of them right (counts and dates beyond
   the source, wrong line numbers), 1 wrong and caused by a harness bug since fixed. In helpers too: a scout then
   corrects its report before the parent reads it.
3. **Questions about pi or the harness itself go to the docs.** pi ships its own docs and says so in its prompt;
   the harness has README.md and `/harness`. At submit, the router can flag "this asks about the tool you run in"
   and the hint says: read the pi docs / `~/Documents/local_llm/pi-config/README.md` first, or say you don't know.
   Belongs with the submit-event unification (memory phase), or earlier as one more router value.
4. **Source labels in answers** (already item 5.5): two independent sources or "single source" for counts, dates
   and names; the judge checks the label is there. Catches what grounding cannot: a claim whose source is wrong.
5. **Verbatim pre-check before the judge** (approved 2026-11-10, NOT built; do it when this code is next
   touched). In the `end()` of `ungrounded-claim` / `unsourced-answer` (`extensions/nudges-harness/rules.ts`):
   collect the numbers and capitalised names of the final answer and look for each, as a plain string, in the
   run's tool results (the rule already sees every result through `on()`; keep their text or a set of their
   number/name tokens per run, and the session's earlier results if cheap). All present: no judge call, log
   `mode: "verbatim-ok"`. Some missing: call the judge with exactly those items as the evidence ("not found
   verbatim in any tool result: 38; Rowan Atkinson"), so it only rules on derived values (a sum, a reworded
   name) versus invented ones. Mechanical trigger, then judge: no new mechanism. Saves the ~1 s call on most
   runs and narrows the judge's question.
Watch for over-hedging once the note is live: many `ungrounded-claim` notes followed by an "unverified" label and
no lookup, or run times creeping up, mean the model is hedging instead of checking. The cap (one note per run)
limits it; check in the first post-mortem. Also untested: how lenient the judge is when the supporting line is
tens of K tokens back (the 13-case test used short conversations).
Not planned: sampling the answer several times and comparing (self-consistency), or token-probability
uncertainty; both cost time or need server features that are unverified here.
Measure with the web tasks plus a few "answer from memory" traps (a made-up product, a question about the
harness): flagged vs not, and how often the continuation ends in a check or an "unverified" label.

## Gotchas learned today
- `pi -p` needs `< /dev/null` (it waits on stdin otherwise).
- While a benchmark runs, edit only in a `git worktree`: pi loads the checkout in place.
- Never `pkill -f <pattern>` with a pattern that is in your own command line.
- A unit test that reads an env var at call time gets the developer's real value (`load()` restores env after
  loading): read such settings once at load, as `delegate.ts` does for `PI_AGENT_BIN`. One test launched a real
  helper before that was fixed.
- interactive shell wraps a helper's output at 120 columns; long paths in its last lines arrive split.
- Benchmark arms: build the env with `{**a, **b}`, not `dict(a, K=..., **b)` (a duplicate key crashed an arm).
- Compare benchmark arms only within one server session, and read totals: single tasks vary up to 3x.

## Numbers worth remembering
- Medium vs high thinking, 21 runs each: 1,167 s vs 1,405 s model time, 20/21 vs 19/21 passed.
- Delegation on web questions: main context +19K vs +53K direct, wall time +54%; helpers used on 5 of 10 runs.
- Judges: 13 of 13 constructed cases, 0.2-1.1 s; in shadow the grounding judge flagged 4 of 22 real answers and
  cannot catch a claim whose source is wrong.
- Local sessions so far: median peak context 16K, max 104K; thinking ~55% of generated tokens.

## Design principles (draft, written with the user; edit freely)
How decisions were made in rounds 2 and 3. When two conflict, the earlier one wins.

1. **The user's experience comes first.** A typed prompt never waits for housekeeping; the main thread stays
   usable while helpers run; comforts the user relies on (interactive shell: attach, watch, send input) are kept
   even when a simpler mechanism exists.
2. **Evidence before mechanism.** A change answers a failure that was seen and can be counted, or a cost that was
   measured. Everything else goes to BACKLOG.md with a countable trigger. Say where a number came from and how
   many samples it rests on.
3. **Prior art first, and name it.** Check Claude Code, Qwen Code / Gemini CLI, OpenHands, SWE-agent and the pi
   packages before designing. Say which part is borrowed and which is ours; the part that is ours is the part to
   distrust (run stubs: the trigger was ours, and it was the trigger that never fired).
4. **Cheapest form that works.** A harness mechanism (tool shape, limit, guard) > a note at the moment it matters
   > a user command > a skill loaded on demand > an always-on rule line. Always-on tokens must earn their place.
5. **The prefix cache is sacred.** Requests only append. Notes go on the newest tool result or as a message, never
   into the system prompt mid-session. Anything that rewrites earlier context is batched, deterministic,
   persisted, and justified by what it frees.
6. **One system per concern.** One rule table for nudges, one side-call layer for judging, one stubbing mechanism,
   one launcher for helpers. New behaviour is a new row, event or trigger in an existing system, not a new
   subsystem. Logic lives in code, texts and modes in config.
7. **Shadow first, a switch always.** A new detector logs before it speaks. Every one has an off-switch and its
   own log kind. Promote on evidence; delete what never fires or misfires.
8. **Notes are short, timed and capped.** What happened, and one next move. No exit cues unless it really means
   stop; nothing that invites working around a block. After the cap the model's choice stands.
9. **Judges compare, they don't recall.** A same-model judge is asked what the conversation shows, never what is
   true. It runs at a pause or after a mechanical trigger, never every turn, and without a verdict the harness
   falls back instead of waiting.
10. **Responsiveness is the budget; context is managed inside it.** Saving tokens is never worth a wait the user
    can feel. Hard no-nos: a large cache miss on a typed prompt; dead time because something invalidated the
    prefix; a re-read of tens of K that an idle moment or no action at all would have avoided. So context work
    (stubbing, summaries, pre-warming) happens when nobody is waiting or not at all, each kind of prefix break has
    its cost measured in seconds (`sessionstats.py --cache`, `--perf`), and delegation is used where it saves
    context without making the answer much later. On one GPU helpers run one after another: they buy context
    with time, so they are for wide work, not for speed.
    A yardstick, not a hard limit: an avoidable wait of more than about 5 seconds on a typed prompt is a defect to
    look into. When a wait cannot be avoided, show it: a labelled working line like the side calls' "Judging…"
    with what it is waiting for, never a silent screen. Showing a wait is the fallback, though; the aim is not to
    introduce long waits or wasted time in the first place.
11. **Stop when it grows conditions.** A feature that needs a third special case before it has fired once is
    removed and its idea parked.
12. **Verify live, report plainly.** Unit tests are not enough: run it against the model and in the TUI. Compare
    arms in one server session and read totals. Report failures, deviations from the plan and your own mistakes
    as they are.
13. **Ask on architecture, proceed on the rest.** Big structural choices, storage and anything destructive are the
    user's. No new patches to third-party packages without asking.
14. **Add through abstractions, never through epicycles.** Adding is welcome when the new thing is a row, a card,
    an event or a config entry in a system that was built to take it (a new judge is a card plus one line in
    `config/nudges.json`). When a new need does not fit, widen the abstraction first, then add (the submit-event
    unification before memory, instead of a third hand-wired side call). What is not allowed is a workaround on
    top of a workaround, or a special case bolted onto one caller. Removing still applies to what does not earn
    its place: an ablation run (the benchmark with the piece switched off) is the strong evidence, a firing count
    the weak one.
15. **Everything the agent does can be undone.**
