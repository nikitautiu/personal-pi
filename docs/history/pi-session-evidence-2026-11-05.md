# pi session evidence (2026-11-05)
Harness mechanics only, from real pi sessions with Qwen3.8-27B. Regenerate for later runs:
`python3 ~/Documents/local_llm/pi-config/tools/sessionstats.py --since <date>`, then add new reviewed failures below.
Caveat: one long real session (191 turns, a web research task) plus smoke tests. Thin evidence; weigh it accordingly.

## Reviewed failures (session 2026-11-05T12:20, 191 turns, 168 tool calls, peak ctx 97K)
- 29 `grep -o … | sort -u | head` pipelines on fetched pages: alphabetical order taken as "top results".
- HTTP error pages (404/503) parsed as if they were results; a new grep pattern per page instead of one structured parse.
- The same failing strategy repeated across sites with different commands each time, so loop detection never fired.
- Premature confidence from two "independent" signals that came from the same source.
- The "context getting long, write a handoff" note acted as an exit cue: the model wrapped up at ~65K mid-task.
- The exploration nudge never fired: the read-only classifier looks at the first word only, so curl/variable/grep
  pipelines counted as "modifying".
- ~80 permission dialogs (71 one-time allows): approvals were saved as exact commands and never matched again; the user
  aborted turns instead of steering (7 aborted replies).
- Images reasoned about from the downscaled version for many turns before zooming (7 downscaled, 2 zooms).
- The model's own end-of-session reflection named: no plan before starting, not checking HTTP status, sticking to one
  approach too long.

## sessionstats output
9 sessions, 226 model turns, 186 tool calls

| what fired | count | sessions |
|---|---|---|
| pi-guard:decision-allow | 71 | 1 |
| context-guard:auto-limit | 12 | 2 |
| tool-error:other | 9 | 1 |
| pi:aborted-reply | 7 | 2 |
| image-zoom:downscaled | 7 | 1 |
| pi-guard:decision-temporarily | 4 | 1 |
| pi-guard:decision-always | 4 | 1 |
| pi-guard:block | 3 | 2 |
| tool-error:guard-block | 3 | 2 |
| bash-cap:capped | 2 | 2 |
| prefix-audit:cache-break-expected | 2 | 1 |
| image-zoom:zoom | 2 | 1 |
| tool-error:schema | 1 | 1 |
| pi-guard:decision-cancelled | 1 | 1 |
| compaction-manager:handoff-note | 1 | 1 |
| tool-error:harness-block | 1 | 1 |
| compaction-manager:stub | 1 | 1 |
| edit-hint:hint | 1 | 1 |
| tool-error:edit-miss | 1 | 1 |
| compaction-manager:idle-summary | 1 | 1 |
| pi:compaction | 1 | 1 |

| session start | project | turns | tools | peak ctx | fired |
|---|---|---|---|---|---|
| 2026-11-04T19:52 | .pi | 9 | 7 | 10823 |  |
| 2026-11-05T09:43 | pgsmoke | 4 | 3 | 6923 | pi-guard:block 2, tool-error:guard-block 2 |
| 2026-11-05T10:26 | manifest-smoke | 2 | 1 | 7323 | bash-cap:capped 1 |
| 2026-11-05T11:59 | pkgsmoke | 1 | 0 | 6778 |  |
| 2026-11-05T12:03 | new_pi_test | 13 | 5 | 14530 | bash-cap:capped 1, tool-error:schema 1 |
| 2026-11-05T12:13 | capsmoke | 2 | 1 | 6933 |  |
| 2026-11-05T12:15 | new_pi_test | 3 | 1 | 9095 | context-guard:auto-limit 1, pi:aborted-reply 1 |
| 2026-11-05T12:20 | new_pi_test | 191 | 168 | 96844 | pi-guard:decision-allow 71, context-guard:auto-limit 11, tool-error:other 9, image-zoom:downscaled 7 |
| 2026-11-05T17:00 | new_test | 1 | 0 | 6782 |  |
