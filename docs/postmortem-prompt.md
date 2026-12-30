# Post-mortem prompt (reusable; run by hand, never on a schedule)

Two ways to start one, in any agent session that can read this repo and `~/.pi/agent/sessions` (best on a large
remote model, e.g. pi on `remote-zdr`):
- in pi, `/skill:pi-postmortem <YYYY-MM-DD> [focus]` (`skills/pi-postmortem`, which runs the block below), or
- paste the block with the period filled in.
It reads what the harness did over a period, finds what went wrong or was wasted, and proposes changes. It proposes;
nothing is edited until you say go. After a go, `docs/improvement-loop.md` says how changes are made.

```
Post-mortem of the local pi harness for the period since <YYYY-MM-DD> (and optional focus: <e.g. research
sessions, delegation, a session that went badly>).

Before anything else, read:
- the newest docs/history/harness-handoff-*.md (state, modes, "what to look at", remaining plan, principles)
- ~/Documents/local_llm/pi-config/BACKLOG.md (Next, Waiting with triggers, Rejected, the first Done entries) and
  docs/improvement-loop.md (failure-mode catalog)
First check that there is something to review: list the session files under ~/.pi/agent/sessions newer than the
last commit that changed behaviour. If there are none, say so and stop.

Then, without changing any file (in ~/Documents/local_llm/pi-config):
1. Numbers. Run tools/sessionstats.py --since <date>, then with --perf, --cache and --tokens. Report: sessions
   and turns; where the time went (thinking share, slow turns by cause, batching, the submit call and run-end
   calls in "Side calls"); cache hit rate and avoidable re-reads; the always-on prompt size against the last
   figure in the README; how runs ended (aborts, thinking-harness abort / continue).
2. What fired, hook by hook (config/hooks.json lists them with their modes). For each: firings, sessions, and
   what the model did next; replay a few cases from the session files and say whether you agree.
   - Submit hooks ("Submit hooks: said -> did"): lookup-first yes on messages that were not fact questions;
     yes -> none after the hint; suggest-delegate and suggest-skill said vs did; unsure-reading on real names.
   - Run-end hooks: lookup-skipped, unverified-label, ungrounded-claim, unsourced-answer, unchecked-edit. After
     each note: a lookup (checked), only a label (hedged), a rewording, or an argument that the claim was sourced.
   - Verifying calls ("Judged rules", "Verbatim pre-check"): verdicts ok / flag / none, flags you disagree with,
     claims dropped by the filter, what a `skip` would have lost.
   - Shadow hooks: firings you agree with (>= 3 -> propose note) and misfires (-> propose off).
   - delegate: started, finished, how reports arrived (any `fallback` = a lost notice), turns per delegation,
     and whether the report file was read afterwards.
3. Bad sessions. Pick the 3-5 worst (aborted, unfinished, longest, most tool errors, wrong answers the user
   pointed out, or the ones I name) and read them turn by turn: which calls, which notes, what the model did after
   each, where time and context went. Match each failure to the catalog; a new kind gets a proposed catalog row
   and a way to count it.
4. Triggers. Go through BACKLOG "Next" and "Waiting for evidence" and the handoff's "what to look at": which
   triggers are met, what to promote from shadow, what to delete because it never fired or misfired.
5. Dead weight (optional, needs the GPU; ask first). Run test/bench/run.py with one piece off per arm
   (`--env HOOKS_MODE=<id>=off`, or an extension's *_DISABLE switch) against a baseline in the same server
   session; report what moved beyond the noise. The `hard` tasks only catch regressions.
6. Memory. Read ~/.pi/agent/memory.md and .agent/memory.md (if present): stale or contradicted lines, repeated
   corrections/preferences, and promotion candidates for AGENTS.md/model-prompts. Proposals only; memory tidy is
   `/dream`.

Report as: findings first (each with its count and where it was seen), then proposals ranked by time or context
saved, each with its prior art, its always-on token cost, and its form (a mechanism, a hook, a command, a skill or
a rule line). Say what you could not determine and on how many samples each number rests. Do not edit, commit or
restart anything until I say go; after a go, follow docs/improvement-loop.md and update BACKLOG.md in the same
commit as each change. When the work is done, write a new docs/history/harness-handoff-<date>.md.
```

Notes
- Session files are under `~/.pi/agent/sessions/`. The stats tool reads them; reading a session's content is
  fine when it is needed to understand a failure.
- Step 5 takes roughly 6-7 minutes of GPU per arm on the eight offline tasks, about 6 per repeat on `hard`.
- Keep the period short enough to read: a week of real use is about right.
- One hook in detail: `python3 tools/sessionstats.py --since <date> --details hooks-harness:<hook id>`; inside a
  pi session: `/harness`.
