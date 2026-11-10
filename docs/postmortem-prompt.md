# Post-mortem prompt (reusable; run by hand, never on a schedule)

Paste the block below into a Claude Code session started in `~/Documents/local_llm`, with the period filled in.
It reproduces the review sessions of 2026-11-10: read what the harness did over a period, find what went wrong or
was wasted, and propose changes. It proposes; nothing is edited until you say go.

```
Post-mortem of the local pi harness for the period since <YYYY-MM-DD> (and optional focus: <e.g. research
sessions, delegation, a session that went badly>).

Before anything else, read:
- ~/models/plans/harness-handoff-2026-11-10.md (state, what is in shadow, remaining plan, design principles)
- ~/Documents/local_llm/pi-config/BACKLOG.md (Next, Waiting with triggers, Rejected) and docs/improvement-loop.md
  (failure-mode catalog)

Then, without changing any file:
1. Numbers. In ~/Documents/local_llm/pi-config run tools/sessionstats.py with --since <date>, then --perf,
   --cache and --tokens. Report: sessions and turns; where the time went (thinking share, slow turns by cause,
   batching); cache hit rate and the avoidable re-reads; the always-on prompt size against the last figure in the
   README; how runs ended.
2. What fired. For every nudge rule, guard and note: how often, in how many sessions, and what the model did next
   (replay a few cases from the session files). For rules in shadow and for judged rules: firings, judge verdicts
   (ok / flag / none) and whether you agree with a sample of them. For the delegate tool: started, finished,
   how the reports arrived (any `fallback` = a lost notice), turns per delegation.
3. Bad sessions. Pick the 3-5 worst (aborted, unfinished, longest, most tool errors, or the ones I name) and read
   them turn by turn: which calls, which notes, what the model did after each, where time and context went.
   Match each failure to the catalog; a new kind gets a proposed catalog row and a way to count it.
4. Triggers. Go through BACKLOG "Waiting for evidence": which triggers are met now, which rules should be
   promoted from shadow, which should be deleted because they never fired or misfired.
5. Dead weight (optional, needs the GPU; ask first). Run test/bench/run.py with one extension or rule disabled
   per arm (the *_DISABLE switches, `mode: off` in config/nudges.json) against a baseline in the same server
   session; report what moved beyond the noise.

Report as: findings first (each with its count and where it was seen), then proposals ranked by time or context
saved, each with its prior art, its always-on token cost, and whether it is a mechanism, a note, a command, a
skill or a rule line. Say what you could not determine. Do not edit, commit or restart anything until I say go;
after a go, update BACKLOG.md in the same commit as each change.
```

Notes
- Session files are under `~/.pi/agent/sessions/`. The stats tool reads them; reading a session's content is
  fine when it is needed to understand a failure.
- Step 5 takes roughly 6-7 minutes of GPU per arm on the eight offline tasks.
- Keep the period short enough to read: a week of real use is about right.
