# Improving the harness from real sessions

**When:** after about 10 real sessions, or right after a session that went wrong.
**Rule:** change something only when a failure was seen and can be counted. Everything else waits with a trigger.

## 1. Numbers (2 min, no model)
```sh
python3 tools/sessionstats.py --since 2026-11-05     # what fired, per session; tool errors by last line
python3 tools/sessionstats.py --tokens               # prefix per section/tool, tool-result + note share, never-fired
python3 tools/sessionstats.py --details <ext[:kind]> # each firing, e.g. bash-harness, hooks-harness, pi-guard, tool-error
python3 tools/sessionstats.py --propose-allow        # pi-guard rows you approved >= 3 times (you edit the config)
```

## 2. Review a bad session
- At the end of the session, ask pi itself: "what went wrong, and why did you keep doing it?" Its answer is a lead,
  not evidence.
- Then have Claude review the session file. The review covers harness mechanics only: which calls, which notes, what
  the model did next. It never covers the content. Look up each finding in the catalog below.
- A new failure mode gets a row in the catalog, and if possible a LOG kind so it can be counted next time.

## 3. Post-mortem
Run `docs/postmortem-prompt.md` (in Claude Code: `/pi-postmortem <date>`). It produces findings and proposals and
changes nothing. Its inputs are the newest `~/models/plans/harness-handoff-*.md`, `BACKLOG.md` and this file.

## 4. Decide
- `BACKLOG.md` is the one live list: Next (approved), Waiting (each with a countable trigger), Rejected, Done.
- **A trigger is met:** promote the item. A hook goes shadow -> note by one word in `config/hooks.json`.
- **A hook misfires:** set it `off`, or reword its text in `hooks.ts`; one that never fires is deleted.
- New ideas go to Waiting with a trigger unless a failure was seen and can be counted.

## 5. Implement and track
- Order of preference: a mechanism (tool shape, limit, guard), then a hook at the moment it matters, then a user
  command, then a skill, then an always-on rule line.
- A new check is a hook in `extensions/hooks-harness/hooks.ts` (predicate + `text()`), plus a call in `calls.ts` and
  a card when it needs judgement. Calls answer with decisions; the hook writes the note. Its mode goes in
  `config/hooks.json`; new behaviour starts in shadow unless the user says otherwise.
- Every detector has an off-switch and a log kind, so the next post-mortem can count it.
- Verify: `npm test`; a call's card with constructed cases in `test/bench/judges.py`; one live run (`pi -p ... <
  /dev/null`, or the TUI through tmux); `test/bench/run.py` for regressions (`--tasks hard`).
- While a benchmark runs, edit in a `git worktree`. Commit locally with a Conventional Commit, never `commit -a`
  (the user's `prompts/uncensored.md` stays unstaged). Update `BACKLOG.md` and the README row in the same commit.
- After a round, write a new `~/models/plans/harness-handoff-<date>.md` (state, modes, what to look at, remaining
  plan) so the next post-mortem starts from the right picture.

## Failure-mode catalog
| Failure (seen) | Count it with | Mechanism now |
|---|---|---|
| Research loop: the same failing method on site after site | many bash curl calls, `bash-harness:http-error`, `hooks-harness:checkpoint` / `same-error` / `cycle` | web-research skill, checkpoint after 6 edit-free turns; same-error and cycle rules (shadow) |
| Error page (404/403/captcha) parsed as results | `bash-harness:http-error`, then more calls on that output | bash-harness HTTP note; skill: curl with `%{http_code}` |
| `sort \| head` taken as "top results" | `--details tool-error`, review | web-research skill |
| Two "independent" signals from one source | review only | web-research skill (independent = different origins) |
| Mid-task wrap-up (exit cue) | session ends at 50-100K right after `compaction-harness:handoff-notify` | no model-facing handoff note; notes audited for exit cues |
| Checkpoint never fired | `--tokens` never-fired list | nudges counts edit-free turns |
| Permission dialog flood, aborted turns | `pi-guard:decision-*` per session, `pi:aborted-reply` | `--propose-allow` -> you edit the rows |
| Conclusions drawn from a downscaled image | `images-harness:downscaled` vs `images-harness:zoom` | zoom warning leads the note |
| "Tests pass" with 0 tests | nudges "no tests ran" note | nudges NO_TESTS |
| Done while a known check fails | `commands-harness:done-when-fail` / `-gave-up` | `/done-when <cmd>` |
| Hung bash (stdin, foreground server) | `bash-harness:timeout` | default 300 s timeout; wait-and-watch skill |
| Edit misses | `tool-error:edit-miss`, `edit-harness:hint` / `no-match` | edit-harness closest lines / oldText hint |
| Guessed paths | `read-harness:missing-file` | same-name files listed |
| Paging through big files | `read-harness:auto-limit`, `limit-cue`, `reread-*` | read limit, rg cue, unchanged-read stub |
| Work redone after a compaction | `compaction-harness:resume-pointers`, then re-reads | plan + edited files re-attached |
| Repeated identical calls or thinking | `loop-guard:*`, `thinking-harness:abort`, `hooks-harness:repeat` / `cycle` | loop-guard (pi package), thinking-harness, nudges rules |
| One lookup per turn (each turn costs 10-25 s) | `sessionstats --perf` batching share, `hooks-harness:batch` | batch rule (shadow) |
| Dropped or malformed tool calls | `toolcall-harness:resend`, `tool-error:schema` / `bad-json` | toolcall-harness resend note |
| Skills used outside what the agent was told about (helper skills via a parent, roaming agents) | `skills-harness:load-unlisted` | nothing: skills are advertised, never enforced; look before acting |
| An answer from memory with no tool call ("2019=Beyoncé") | "Submit hooks: said -> did" lookup-first `yes -> none`; `hooks-harness:lookup-skipped` | lookup-first hint at submit; lookup-skipped at run end (note or retract) |
| A label instead of a lookup ("Billy Eichner (from memory, unverified)", wrong) | `hooks-harness:unverified-label`, then whether a call follows | unverified-label: one push to search, then the label stands |
| A claim added from memory next to sourced ones ("Ron Perlman") | `hooks-harness:ungrounded-claim` mode note, claims by kind | grounding-check gates the note; claims tagged unsupported / contradicted |
| The judge flags a claim that is in the results (one wasted turn) | "Judged rules" flags you disagree with; `dropped` in "Verbatim pre-check" | the grounding hooks' verbatim check drops "unsupported" claims whose names and numbers were shown |
| A typo swapped for a neighbouring thing ("Kion king" -> The Lion Guard, "obslisks" -> ostriches) | `hooks-harness:unsure-reading` said; review of the answer's first line | typo rule line (state your reading); unsure-reading names the word |
| A side call's guess passed on as fact (the lookup hint said "…in The Lion Guard") | review of hook messages against the user's words | hooks never quote a call's rewording when it saw a typo; calls decide, code speaks |
| A reply dies in a thinking loop and the run ends with nothing (2 of 6 runs of one benchmark task) | `thinking-harness:abort` vs `thinking-harness:continue`, then whether an answer follows | one continuation per prompt after the abort |
| A correction turn instead of a clean answer ("Two corrections to my previous answer") | review of final messages after a run-end note | retract mode (lookup-skipped): the draft becomes a thinking block |
| **A claim presented as better sourced than it is** (one family; a claim is observed this session, derived from that, recalled, or guessed: recall is for choosing what to look up, not for the answer) | the rows below, each counted on its own | web results say "build the answer from what these results show"; grounding note: leave out, or look up if the question needs it |
| - the answer is wider than the lookup (one character searched, four more answered from memory) | "Submit hooks": lookup-first `looked, then flagged`; `hooks-harness:ungrounded-claim` `missing` | the web-result line; grounding-check |
| - evidence misread: the fact is in the results, attached to the wrong thing (a brother's voice actor given for the hero) | "Judged rules" flags of kind `contradicted`; review | grounding-check (the pre-check finds the string, so only the judge sees it) |
| - a gap filled in: the snippet was cut off and the rest came from recall under the source's name ("per BTVA") | review of sourced claims against the session's results | grounding-check; web-result line |
| - a conflict settled by invention: source and recall disagree and a third thing appears to keep both (a "newer dub") | `hooks-harness:grounding-recheck` with `judge: flag` (before 2026-11-13: `ungrounded-claim` mode `capped` with a verdict) | rule line "the source wins"; recheck (shadow) counts it |
| - the correction is still wrong or only relabelled | `grounding-recheck` + `judge: flag` in "Judged rules" | hook `grounding-recheck` (shadow); the note no longer offers "mark as unverified" |
