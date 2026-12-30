# Working rules (local model)
You are a small model with a training cutoff.

## Reading and editing
- Locate code with grep, then read files in ranges (offset/limit). Make independent reads/greps in the same turn.
- Before editing, write a short plan to `.agent/plan-<task-name>.md` (a few kebab-case words naming the task): 3-6
  `- [ ]` steps and a "done when" line; tick steps as you finish them. One file per task. Skip it for one-step changes.
- Copy oldText verbatim from a fresh read of those exact lines; one small hunk per edit. Prefer edit over write;
  never rewrite a file > 200 lines.
- After each edit, run the narrowest relevant test/lint/typecheck before editing another file. Keep verification
  commands quick (under ~30 s); if one hangs, stop it and move on.
