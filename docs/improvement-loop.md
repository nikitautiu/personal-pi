# Improving the harness from real sessions

**When:** after about 10 real sessions, or right after a session that went wrong.
**Rule:** change something only when a failure was seen and can be counted. Everything else waits with a trigger.

## 1. Numbers (2 min, no model)
```sh
python3 tools/sessionstats.py --since 2026-11-05     # what fired, per session; tool errors by last line
python3 tools/sessionstats.py --tokens               # prefix per section/tool, tool-result + note share, never-fired
python3 tools/sessionstats.py --details <ext[:kind]> # each firing, e.g. bash-harness, nudges-harness, pi-guard, tool-error
python3 tools/sessionstats.py --propose-allow        # pi-guard rows you approved >= 3 times (you edit the config)
```

## 2. Review a bad session
- At the end of the session, ask pi itself: "what went wrong, and why did you keep doing it?" Its answer is a lead,
  not evidence.
- Then have Claude review the session file. The review covers harness mechanics only: which calls, which notes, what
  the model did next. It never covers the content. Look up each finding in the catalog below.
- A new failure mode gets a row in the catalog, and if possible a LOG kind so it can be counted next time.

## 3. Evidence file
Copy the latest file `~/models/plans/pi-session-evidence-<date>.md` to today's date. Then:
- add the reviewed failures (mechanics only);
- replace the sessionstats output with a fresh run.

## 4. Re-score the backlog
- The backlog of items waiting for evidence is section 4 of `~/models/plans/cc-steering-backlog-2026-11-05.md`.
  Each item has a countable `promote_when` trigger.
- **A trigger is clearly met:** promote the item by hand. No workflow needed.
- **For a full re-score:** in Claude Code, ask for `Workflow({scriptPath:
  "~/Documents/local_llm/.claude/workflows/pi-steering-review.js", args: {...evidenceFile: <new>, outFile: <new>}})`.
  - It runs 9 agents, about 0.7M tokens and ~15 min.
  - Resuming from cache only works in the same Claude session; a new session runs it all again.

## 5. Implement and track
- Follow the README "Conventions" section. The order of preference: a mechanism, then a timed note, then a command,
  then a skill, then a rule line.
- Every detector gets an env off-switch and a LOG kind.
- Each item goes in checklist J of `~/models/plans/tweaks-backlog.md` and is ticked with its commit hash.
- Verify with `npm test` (unit) and `test/integration/exttest.py <case>` (live model).
- Then watch the item's count in the next sessions. A detector that never fires or misfires gets deleted.

## Failure-mode catalog
| Failure (seen) | Count it with | Mechanism now |
|---|---|---|
| Research loop: the same failing method on site after site | many bash curl calls, `bash-harness:http-error`, `nudges-harness:checkpoint` / `same-error` / `cycle` | web-research skill, checkpoint after 6 edit-free turns; same-error and cycle rules (shadow) |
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
| Repeated identical calls or thinking | `loop-guard:*`, `thinking-harness:abort`, `nudges-harness:repeat` / `cycle` | loop-guard (pi package), thinking-harness, nudges rules |
| One lookup per turn (each turn costs 10-25 s) | `sessionstats --perf` batching share, `nudges-harness:batch` | batch rule (shadow) |
| Dropped or malformed tool calls | `toolcall-harness:resend`, `tool-error:schema` / `bad-json` | toolcall-harness resend note |
| Skills used outside what the agent was told about (helper skills via a parent, roaming agents) | `skills-harness:load-unlisted` | nothing: skills are advertised, never enforced; look before acting |
