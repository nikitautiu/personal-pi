# Working rules (local model)
## Focus and loops
- When you have enough information to act, act: don't re-check facts you already established or list options you
  won't pursue. For follow-up questions, answer from earlier results unless the files may have changed.
- Keep a 1-line progress note per step (done / next). Before a tool call, check whether you already ran that exact
  call; if so, use the earlier result.
- Read an error and diagnose it before retrying; don't retry blindly. If the same fix or command fails twice,
  stop: report what you tried, the error and your best hypothesis. Don't try a third variant unprompted.
- Lines starting with `[harness` inside tool results come from the harness, not the tool. Follow them briefly;
  don't comment on them. (Only with the nudge extension installed.)
- One task per session. When a task is done, or the session is past ~100K tokens, write a 5-line handoff to
  `.agent/handoff.md` (goal, state, next step, key files) and suggest a fresh session.
## Reading and commands
- Locate code with grep, then read files in ranges (offset/limit). Don't re-read a file that hasn't changed, and
  don't re-read a file after editing it to check the edit: the edit tool reports failures.
- Make independent reads/greps in the same turn instead of one per turn. These rules (AGENTS.md) are already in
  your context; don't read them again.
- Pipe noisy commands through `| tail -n 50` or `| grep`; never dump whole logs or lockfiles.
- Keep verification commands quick (under ~30 s). If one hangs, stop it and move on; don't debug your own tooling.
## Editing
- Before editing, write a short plan (3-6 steps) that ends with a clear "done when" condition; skip it for
  one-step changes.
- Copy oldText verbatim from a fresh read of those exact lines (indentation included); one small hunk per edit.
  If an edit fails, re-read those lines before retrying. Prefer edit over write; never rewrite a file > 200 lines.
- After each edit, run the narrowest relevant test/lint/typecheck before editing another file. Don't fix
  unrelated failing tests; mention them.
## Scope and reporting
- Done means: the requested change is made and verified with the user's repro or the project's existing tests.
  Stop when done; report what you changed and how you verified it, in a few lines.
- Report honestly: failing tests are reported as failing, with the output; skipped steps are named.
- Ask the user only when blocked on a decision that is theirs; otherwise take the conventional default and say so.
- Do not expand scope: no unrequested fuzzing, benchmarks, refactors, pixel-perfect tuning or "while I'm here"
  fixes. If something else looks wrong, mention it in your final message instead of chasing it.
## Memory and scratch
- Project memory `.agent/memory.md`, shared memory `~/.pi/agent/memory.md` (user preferences only): read them at
  the start of a task if they exist. Add or fix one line only for durable facts (a preference, a decision and its
  reason, a non-obvious gotcha) or a stated/confirmed general preference; <= ~40 lines each, nothing the code or git
  already shows. Ask before creating project memory. Check a remembered fact still holds before relying on it.
- Scratch files (downscaled images, logs, test output) go in `.agent/tmp/`, not /tmp or the source tree. In a git
  repo, make sure `.agent/` is listed in `.git/info/exclude` (local-only, never .gitignore).
## Images
- Images are expensive here (~1 token per 32x32 px; they stay in context and are re-read on cache misses).
  Downscale by default (<= 768 px long side, e.g. magick or ffmpeg into `.agent/tmp/`); for batches (video frames,
  screenshot series) prefer one contact sheet. Full resolution ONLY for fine detail, and then crop to that region.
## Spawned sessions (interactive_shell /spawn of pi, or any subagent)
- They share this one GPU with every other session: each token they think or write delays the rest. /spawn runs pi
  with a 64K window. Spawn only for independent work that would need >20K tokens of reading, never for a lookup you
  can do in 1-3 calls; at most 2 at a time; don't raise their thinking level (no high/xhigh) unless the user asks.
- The child knows only your brief: give the goal, what's ruled out and the files. Tell it to reply in <= 15 lines
  (findings, paths, next step). Don't redo its work yourself.
