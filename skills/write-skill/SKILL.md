---
name: write-skill
description: Write or improve a pi skill for this harness - test without it first, a when-to-use description, a short body that fixes only the failures seen.
disable-model-invocation: true
---

# write-skill

A skill fixes failures you have seen, in as few tokens as possible. Format: pi's `docs/skills.md`. Repo
conventions: the README of `~/Documents/local_llm/pi-config` ("Pick the cheapest form", "Skills").

1. Skill or not: a harness mechanism (tool, limit, guard) > a note at the moment it matters > a user command >
   a model-invoked skill > a rule line in AGENTS.md. Write a skill only when it is the cheapest that works.
2. Baseline first: run 1-2 real tasks without the skill, e.g. `pi -p --no-session "<task>"`, and write down
   what went wrong, word for word. No failure seen = no skill (or no new line).
3. Write `skills/<name>/SKILL.md` (`name` = folder name):
   - `description`: when to use it (the situation, trigger words), <= ~35 tokens, never a summary of the steps:
     models follow a step summary and skip the body. Only the user starts it (`/skill:<name>`)? add
     `disable-model-invocation: true` (0 always-on tokens).
   - Body: <= ~40 lines (~2 KB): one line on why, numbered steps, exact commands to copy, a table for cases.
   - Fit the line to the failure: broke a rule -> a prohibition; wrong output shape -> a recipe or template;
     left something out -> a required field or checklist item.
   - Nothing the model already does unprompted; one example, not several; long reference in a separate file.
   - Scripts next to SKILL.md, run as `python3 -I <this dir>/x.py`, read-only where possible, output capped.
4. Test: rerun the baseline tasks with the skill (`--skill skills/<name>`; for a user-only skill start the prompt
   with "Read skills/<name>/SKILL.md and follow it."). Plus one prompt that should NOT load it. A failure left =
   one more line, then rerun; stop when the baseline failures are gone.
5. Register: a row in the README skills table (what / why / prior art / off), `npm test` (checks name and
   description), the BACKLOG entry moved to Done, one commit.

- Editing a skill: same loop. Show the failure before adding a line; delete lines nothing needs.
- "Never" lines only for failures actually seen. Borrowed ideas: say from where.
