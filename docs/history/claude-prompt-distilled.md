# What Claude Code's system prompt does for context and focus, distilled for local Qwen on pi (2026-11-04)

Source: the Claude Code system prompt Claude runs under (Opus 5.5 session, 2026-11-04). Most of it is product
surface (artifacts, design rules, MCP servers, permissions, git attribution, memory format) that pi doesn't need.
The parts that actually shape how the agent spends tokens boil down to a few principles.

## Principles worth keeping (and whether our rules already cover them)
| Claude Code principle | Why it saves context / time | In our rules? |
|---|---|---|
| "When you have enough information to act, act. Don't re-derive facts already established, re-litigate decisions, or narrate options you won't pursue." | cuts thinking and prose, the main token sink on one GPU | NO -> candidate |
| "Don't re-read a file you just edited to verify; the edit would have failed." | each re-read = file back into context | partly ("don't re-read unchanged file") -> extend |
| "When you know which part of a file you need, read only that part." | ranged reads | yes |
| "Independent tool calls can run in parallel in one response." | fewer round trips (each round trip = a new request in the queue) | NO -> candidate (verify pi+Qwen parallel calls work) |
| Delegation: "a fresh agent knows only what you put in the prompt"; do it yourself if it's a handful of calls; brief it like a peer (goal, what's ruled out, files); don't redo its work; never predict its result | subagents are expensive; bad briefs = wasted child sessions | partly (spawn only for >20K reading, <=15-line replies) -> add "brief + don't redo" |
| "Report outcomes faithfully: if tests fail, say so with the output; if a step was skipped, say that." | prevents false "done" -> rework loops | partly ("done means verified") -> candidate |
| "Ask only when blocked on a decision that is genuinely the user's; otherwise pick the conventional default and say so." | fewer stalled turns | NO -> candidate |
| "Before deleting or overwriting, look at the target." | safety, not context | optional |
| Memory: one fact per entry, don't store what code/git already records, verify a remembered fact still holds before relying on it | keeps memory small and true | mostly (limits, no git facts); add "verify before relying" |
| "You don't need to wrap up early" near context limits (compaction handles it) | avoids rushed half-work | not needed (pi compaction), skip |

## Over-engineered for our case (skip)
Artifacts/design/HTML rules, MCP instructions, permission modes, attribution lines, long tool descriptions, safety
policy text, memory file format, per-tool usage essays. Pi's own stance: system prompt < 1K tokens, 4 tools.

## Candidate rule lines (<= 6, to merge with the research agent's; keep the whole rules file short)
1. When you have enough information to act, act: don't re-check established facts or list options you won't pursue.
2. Don't re-read a file after editing it to verify the edit; the tool reports failures.
3. Make independent tool calls in the same turn (e.g. several reads/greps) instead of one per turn.
4. Ask the user only when blocked on a decision that is theirs; otherwise take the conventional default and say so.
5. Report honestly: failing tests are reported as failing, with the output; skipped steps are named.
6. When spawning: the child knows only your brief (goal, what's ruled out, files); don't redo its work yourself.
