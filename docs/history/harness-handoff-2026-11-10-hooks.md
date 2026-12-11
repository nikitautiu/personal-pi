# pi harness: handoff after the hooks engine (2026-11-10, evening)

For the next session. Replaces `harness-handoff-2026-11-10.md` (kept as history: it describes the harness before the
hooks engine). Everything is on `main` of `~/Documents/local_llm/pi-config` (pi loads that checkout in place, so main
is live; a running pi keeps the code it started with). Unit tests: `npm test` (249). The unstaged change
`prompts/uncensored.md` is the user's: leave it, and never `git commit -a` in this repo.
What exists: README. What is next or waiting: BACKLOG.md. How to review: `docs/postmortem-prompt.md`.

## State
- Server: `llm-serve@swift-160k`, default thinking medium.
- `hooks-harness` (was `nudges-harness` + the router of `skills-harness`): one engine. A hook = a predicate on a
  trigger (submit / tool result / run end / before delegate) + `text()`; a call = card + `when()` + answer schema.
  Code: `extensions/hooks-harness/{hooks,calls,index,history}.ts`; cards: `config/agents/{submit,grounding,brief,stuck}-check.md`.
- `config/hooks.json` holds only modes (note / shadow / off / retract) and `precheck` (shadow / filter / skip / off).
  One run with other modes: `HOOKS_MODE="id=mode,id=mode" pi`.
- Calls answer with decisions (enums, booleans, short strings); the hook writes the note. A call's own guess is
  never passed on as fact (the typo hint names the word, not the guess).

## Modes tonight
| Hook | Mode | Trigger | Since |
|---|---|---|---|
| suggest-delegate | note | submit | 2026-11-09 |
| suggest-skill | shadow | submit | 2026-11-09 |
| lookup-first | note | submit | 2026-11-10 |
| unsure-reading | note | submit | 2026-11-10 |
| lookup-skipped | note (retract works, not shipped) | run end | 2026-11-10 |
| unverified-label | note | run end | 2026-11-10 |
| ungrounded-claim | note, gated by grounding-check | run end | 2026-11-10 |
| unsourced-answer | shadow | run end | 2026-11-10 |
| unchecked-edit | note | run end | 2026-11-10 |
| brief-check | shadow | before delegate | 2026-11-10 |
| checkpoint, git-streak, no-tests, verified | note | tool result | older |
| cycle, repeat, same-error, batch | shadow | tool result | 2026-11-10 |
Also new today: the typo rule line and the source-tag rule line in `config/AGENTS.md`; notes-first in the
`web-research` skill; the skill `harness-help`; one continuation after a thinking-loop abort; `delegate` reports up
to 6K chars / 60 lines.

## What to look at in the next post-mortem (none of it has more than a handful of real sessions)
Counts come from `tools/sessionstats.py --since <date>`; the section is named in brackets.
1. lookup-first on ordinary chat [Submit hooks: said -> did]: `yes` on messages that are not fact questions is noise
   (seen in the benchmark on coding tasks). `yes -> none` after the hint = the model ignores it.
2. Hedging [--details hooks-harness:unverified-label, :lookup-skipped]: a note followed by a label and no lookup.
   Seen once before the hook existed (a wrong 2019 name marked "from memory, unverified").
3. grounding-check quality [Judged rules, Verbatim pre-check]: flags you disagree with; `dropped` counts (the
   filter); "all found + flag" decides filter vs skip after ~30 judged answers. Seen: 1 nitpick (a date, a
   paraphrase), 1 false flag (the claim was in the results), 2 good catches.
4. unsure-reading [--details hooks-harness:unsure-reading]: `unsure:` on real names = false alarm; `sure:` with a
   wrong reading shows only in the session text. The typo rule line may be doing all the work.
5. Delegate reports [delegate tool; replay the turns after `delegate-report-sent`]: is the report file still read?
6. suggest-skill followed vs missed: promote to note or delete. brief-check, cycle, repeat, same-error, batch,
   unsourced-answer: >= 3 firings you agree with -> note; misfires -> off.
7. `thinking-harness:continue`: did the run recover after the abort? Never seen live.
8. Retract: decide whether `lookup-skipped` ships as `retract`.
9. Time: the submit call (mean ms in [Side calls]) and any run-end call over ~2 s.

## Remaining plan, in order
Constraints unchanged: prefix cache append-only, cheapest form first, an off-switch and a log kind per detector, new
behaviour in shadow or behind a switch unless the user says otherwise, prior art named, no patches to third-party
packages. Check in after each phase; architecture, storage and anything destructive are the user's calls.
1. Post-mortem on real use (the list above), then promote / reword / delete.
2. Small (brief-check structured and exttest 7 of 7 live: done 2026-11-10):
   always-on prompt audit (rule lines grew ~100 tokens on 2026-11-10); `pi update` smoke check (1.5.2 is out).
3. Benchmark: a task that is hard for this model (the five `--tasks hard` pass 12 of 12: regression checks only;
   likely needs long tasks that fill the context). Then the arms: medium vs high thinking, delegate hint on/off,
   shadow hooks as notes, one piece off per arm.
4. Skills phase: `brainstorm`, `test-first`, `/simplify` (chosen by the user; prior art: superpowers skills, Claude
   Code plan mode and `/simplify`; read the sources first).
5. Memory phase: opens with one question (how proposals are approved; left open). `remember` and a clarifying
   question are further fields of submit-check, each with its own hook.
6. Approved, not built: undo for every run; the "single source" label check; one task file per task.

## Gotchas
- `pi -p` needs `< /dev/null`. While a benchmark runs, edit only in a `git worktree` (fixtures are copied from main
  per run). Compare arms only within one server session; single tasks vary up to 3x.
- A unit test that emits `before_agent_start` with a prompt reaches the live server unless fetch is mocked or the
  submit hooks are off (`HOOKS_MODE`).
- To see the TUI from Claude Code: run pi in `tmux`, `send-keys`, `capture-pane`.
- `python3 -I` reads a stale `.pyc` when an edit keeps size and second; the benchmark's checks clear them.
- zsh does not split `$VAR` into words: use `xargs` for file lists.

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
16. **Calls decide, code speaks.** A side call returns a decision (an enum, a boolean, a short quoted claim), never
    advice. The hook's text is written in code from that decision, with a general fallback. A call's own guess is
    never handed to the model as fact.
17. **The config holds modes.** What a hook checks, what it says and which call verifies it are code with tests; the
    config says only whether it speaks.
