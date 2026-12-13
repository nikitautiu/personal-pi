---
name: pi-postmortem
description: Post-mortem of this pi harness over a period of real sessions; findings and proposals only. Run as /skill:pi-postmortem <YYYY-MM-DD> [focus].
disable-model-invocation: true
---

# pi-postmortem

Works best on a large remote model (`/model` -> `remote-400k`): it reads many session files.

The request after this skill holds the start date of the period (YYYY-MM-DD) and, optionally, a focus. Without a
date, use the date of the newest `docs/history/harness-handoff-*.md` and say so. Paths are in the pi-config repo,
two folders up from this file.

1. Read `docs/postmortem-prompt.md` and carry out the block in it with the period and focus filled in. That file is
   the one source for the steps; don't work from memory of an older version.
2. Findings and proposals only: no edits, commits or restarts until the user says go.
3. After a go, follow `docs/improvement-loop.md` ("Decide", "Implement and track"), and finish by writing a new
   `docs/history/harness-handoff-<date>.md`.
