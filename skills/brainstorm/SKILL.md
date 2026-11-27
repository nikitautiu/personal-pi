---
name: brainstorm
description: Shape an idea into an approved design before anything is built - questions, 2-3 approaches, a short design the user approves, then /plan.
disable-model-invocation: true
---

# brainstorm

Nothing gets built in this skill: no code, project files, installs or scaffolding until the user approves the
design. Reading, searching and your own notes under `.agent/tmp/` are fine.

1. Read first: the files, README, notes and memory the idea touches. Never ask what the project already answers;
   say what you found instead ("config lives in X, tests in Y").
2. Ask one question per message, specific to this project, until you know the goal, who or what uses it, the
   constraints and what is out of scope. Prefer questions the user answers with a choice or one line. Stop asking
   once the answers would not change the design.
3. Propose 2-3 real approaches: for each, how it works in 1-2 lines, what it costs (code, tokens, upkeep) and its
   main risk. Say which one you recommend and why. Borrow from prior art and name it.
4. Play the design back in short chunks (~150 words each), asking after each one whether it is right. Mark what
   the user said apart from what you are proposing ("you said: ...", "I propose: ...").
5. Size it: a small change = a few lines in the chat; a bigger one = `.agent/design-<topic>.md` with goal, chosen
   approach, rejected approaches + why, open questions, out of scope.
6. On approval: tell the user to run `/plan` to turn the design into steps. Don't start building yourself.

- A user's guess or a "maybe" is an open question, not a requirement: ask or list it as open.
- If the user wants to skip ahead ("just build it"), confirm the one-line goal and stop the skill.
- Keep it short: a design much longer than the request is a warning sign.
