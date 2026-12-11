---
name: pi-postmortem
description: Post-mortem of the local pi harness over a period of real sessions - numbers, what each hook did, the worst sessions, backlog triggers; findings and proposals only. Usage - /pi-postmortem <YYYY-MM-DD> [focus]
---

# pi-postmortem

Arguments: `$ARGUMENTS` = the start date of the period (YYYY-MM-DD) and, optionally, a focus. If no date is given,
use the date of the newest `~/Documents/local_llm/pi-config/docs/history/harness-handoff-*.md` and say so.

1. Read `~/Documents/local_llm/pi-config/docs/postmortem-prompt.md` and carry out the block in it with the period
   and focus filled in. That file is the one source for the steps; do not work from memory of an older version.
2. Findings and proposals only: no edits, commits or restarts until the user says go.
3. After a go, follow `~/Documents/local_llm/pi-config/docs/improvement-loop.md` ("Decide", "Implement and track"),
   and finish by writing a new `~/Documents/local_llm/pi-config/docs/history/harness-handoff-<date>.md`.
