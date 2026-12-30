---
name: reflect
description: End-of-session pass - propose what from this conversation is worth keeping in memory (corrections, decisions, references) and save only what the user approves.
disable-model-invocation: true
---

# reflect

Memory is loaded into every later session and has a small budget (~500 tokens / 2,000 chars per file): a line earns
its place only if a future session would act differently because of it. Nothing is saved before the user approves.

1. Go through this conversation, the user's messages first. Candidates:
   - corrections: the user redirected how you work ("no, do it this way"), or quietly confirmed an approach
   - decisions and constraints: a choice made with its reason, a limit, a deadline (as an absolute date)
   - who the user is: role, expertise, standing preferences
   - references: URLs, tools, dashboards, ticket systems they pointed at
2. Drop a candidate when:
   - `<memory>` already says it (same fact changed: propose an update of that line instead)
   - the code, git log, README or AGENTS.md shows it (file paths, structure, what was fixed and how)
   - it is task progress or only matters to this session
   - you can't point to the message it comes from. Never propose something the user didn't say or decide.
3. Reply with a numbered list and stop. Per item:
   - the line as it would be saved (the tool adds the date and session id), one line: `<fact or rule>`; for a
     correction `<rule> — why: <reason>`
   - where: project (`.agent/memory.md`) or shared (`~/.pi/agent/memory.md`: preferences that hold in every project)
   - new, or update of `<the existing line>`
   Nothing worth keeping: say so in one line. That is a good outcome, not a failure.
4. Ask which numbers to save. Save only those with `save_memory({scope, text, why?})` (new) or
   `update_memory({scope, old, text, why?})` (update) — do not edit memory files directly. Creating
   `.agent/memory.md` for the first time: ask first.
5. If a file would pass ~500 tokens (~2,000 chars), say so and propose which lines to merge or move to
   `.agent/notes/<topic>.md` instead of just adding.

Example of a good line: `- Tests need podman compose up db first; pytest alone hangs — why: the fixture connects at import`
