# Harness research #3 (2026-11-05): forum evidence + mechanical-enforcement extensions for pi 1.5.0
Builds on harness-research-2026-11-04.md, claude-prompt-distilled.md and the "Research report (pi local config)" section of
multi-agent-2026-11-04.md (not repeated). Labels: [measured] / [widely reported] / [anecdote] / [docs] / [source-read].
Tarballs (read, never run): session scratchpad npm-review/ (temporary).

## New evidence
- Re-reads are a big, real waste. The pi-mono-context-guard author counted **2,569 duplicate reads in 21 days** of their own pi
  logs (CHANGELOG 1.8.0). [measured, n=1 user] pi-loop-police (README) lists "re-reading the same files over and over" as a
  typical failure of small local Qwen/DeepSeek models. [anecdote]
- Thinking loops: on HN, Qwen 3.8 27B "overthinks / endless second-guessing", worst at the default xhigh. wgd: "medium is the
  closest thing the model itself has to a default"; the template adds extra instructions for xhigh and low. [widely reported]
  https://news.ycombinator.com/item?id=49299605 . We already use medium, so no change.
- Loop fixes people report: presence penalty 1.0 "made the issue go away" (one HN user, worried about code quality) [anecdote];
  a reasoning cap of ~4096 tokens plus a closing message [anecdote, r/LocalLLM thread "What's everyone using for local AI coding",
  https://reddit.sentinel-team.org/posts/1uua97m/snapshots/2026-07-17T18%3A53%3A30.39359Z]; one sub-task per fresh session,
  with the plan written to a markdown file first ("loops went away after I changed planning/prompting") [widely reported; this
  backs our existing rules]; a cloud planner with a local executor gave "nearly 0 retries" [anecdote]. The HN claim that
  froggeric's template took one user from 67% to 92.5% is n=1 and conflicts with the user's choice of the official template,
  so it is noted only.
- Context: "120k context with my 3090 feels unusable in Pi" (Qwen 3.6 27B) [anecdote]; "mostly mitigated by starting a new
  session" (HN jedbrooke) [anecdote]; KV-cache Q8 hurts literal retrieval even at 5-10K (HN freehorse/Aurornis) [anecdote].
  Nobody has measured effective context, so this is still the weakest area.
- pi issue #8817 (closed): Ollama Qwen3.8:27B gets "terminated" when moving from inspection to writing the report, at 26-28% of
  context. https://github.com/earendil-works/pi/issues/8817 . PR #11151 (closed, NOT bundled in 1.5.0) is an example extension that
  promotes tool calls Qwen writes into the message content into real calls. Use it only if we see turns that end with a
  `<function=` block as text.

## Extension shortlist (pinned; source read in full unless noted)
| Package@version | Enforces | LOC | Deps / net | Prompt/tool tokens | Published | Verdict |
|---|---|---|---|---|---|---|
| pi-mono-context-guard@1.8.0 | read dedup (blocks a read whose line range is already in context and unchanged by mtime); auto `limit:120`; `| head -60` on bare `rg` | 297 | none / none | 0 | 2026-08-21 | **Best fit**; limit 120 is hardcoded (no config) |
| pi-read-guard@0.1.13 | blocks a read without offset/limit on files >200 lines (config `read-guard.json`, ignore globs) | 243 | none / none | 0 (+`/read-guard` cmd) | 2026-11-02 | Good alternative to guard 1 above; choose one |
| pi-handoff@1.1.9 | `/handoff <task>`: the model writes a note in the SAME session (prefix cache hit), then opens a new session with it | 234 | none / none | 0 until used | 2026-05-07 | Useful; peerDep ^0.74, so test on 1.5.0; 5-min timeout vs our queue waits |
| pi-loop-police@1.14.1 | streaming thinking/output repetition abort, cross-turn stagnation, re-read window, search spiral, tool-sequence loop | 1220 | none / optional HOOK_CMD via pi.exec | 2 skills (~150 tokens of descriptions) | 2026-08-11 | Over budget, but the only one that catches thinking loops. Read README and hooks, not every line |
| @vanillagreen/pi-output-policy@2.1.4 | tool-result spill/preview + model-output repetition abort | ~1680 | none / none | 0 | 2026-10-23 | Over budget, kendex config; copy the idea, don't install |
Rejected: pi-anti-doom-loop@0.0.14 (effect-rc deps), @woksin/pi-context-budget@0.5.2 (1.3K LOC, adds a tool),
pi-smart-edit@0.1.4 (replaces read/edit; no "oldText not found" in logs), pi-cli-guard, pi-rtk-optimizer, pi-context-view (too big). We don't need a context indicator: pi's footer
already shows context usage (docs/usage.md:9).

Per-item notes:
- **context-guard**: fails open; clears its cache on compaction and session_start; never dedups images. Risks: after /tree or a
  fork, the cache isn't cleared, so a stub could point at content that is no longer in context. Limit 120 means more paging round
  trips. Overlap: death-loop-guard catches only identical call+result; this one catches covered ranges.
- **pi-handoff vs bundled examples/extensions/handoff.ts**: the bundled one serializes the whole conversation into a new prompt
  (full prefill, a cache miss of ~100K tokens on the 3090). pi-handoff appends to the cached prefix, which is cheaper here.
- **loop-police**: its `context` hook strips "tainted" reasoning from later requests, which changes the prefix after a detection and
  costs one cache miss. `TOOL_LOOP_BAN` defaults to 1. Overlaps death-loop-guard (tool loops), so keep one tool-loop detector.

## Hook API summary (pi 1.5.0, ~/.pi/agent/install/releases/1.5.0/node_modules/@earendil-works/pi-coding-agent/docs/extensions.md)
- `tool_call` (l.971): `{toolName, toolCallId, input (mutable)}` → `{block, reason?, terminate?}`; `isToolCallEventType("read"|"bash", e)`.
- `tool_result` (l.1038): `{toolName, toolCallId, input, content, details, isError}` → partial patch `{content, details, isError}`;
  chains like middleware. Truncation helpers `truncateHead/truncateTail/DEFAULT_MAX_*` exported (l.2431).
- `tool_execution_start/update/end` (l.788): observe every call, including blocked ones.
- `before_agent_start` (l.615): edit `systemPromptOptions` or return `{message, systemPrompt}`.
- `context` (l.815) / `context_with_system` (l.829): rewrite messages per request. Any change risks a prefix-cache miss.
- `turn_end` (l.715): `{turnIndex, message, toolResults, entries}` → `{entries, continue}`; `agent_before_settle`/`agent_settled` (l.663).
- `message_update` (l.752): streaming deltas (thinking included) → `ctx.abort()` stops a looping stream.
- `ctx.getContextUsage()` (l.1275), `ctx.compact({customInstructions})` (l.1286), `ctx.newSession({setup, withSession})` (l.1348),
  `ctx.ui.notify`, `pi.registerCommand`, `pi.events`.
- No settings key for tool-output limits: built-in read/bash cap at 2000 lines / 50 KB (extensions.md:2438). MCP results get their
  middle cut at 20 KB (mcp.md:234). Compaction serializes tool results at 2000 chars (compaction.md:291). A smaller cap needs a `tool_result` hook.

## Parallel tool calls
[docs + source] Pi runs all tool calls from one assistant message in parallel by default (agent-core `toolExecution ?? "parallel"`;
extensions.md:2289; per-tool `executionMode: "sequential"`; edit/write share a per-file queue). The openai-completions provider does
NOT send `parallel_tool_calls` (only codex-responses does), so it uses the server default, and no pi setting is needed or exists.
[measured, our data] In our Claude Code eval transcripts against the same Qwen on Tabby (~/models/eval/meta), 40 of 425 turns had
2-5 tool calls, so the model does emit them. The pi path itself is unverified: only 9 pi assistant messages survive, all with 1 call.
Known bug: #7053 (open), where results from a parallel batch are lost if one sibling stalls and you abort.

## Recommendations (ranked)
1. **Read dedup + limit, zero prompt tokens**: install pi-mono-context-guard@1.8.0, or copy its 297 lines into
   ~/.pi/agent/extensions/ with readLimit made configurable (~200) and a cache clear on `session_tree`. [measured n=1 + source-read]
2. **Tiny local `tool_result` cap for bash** (~40 lines): keep the last 150 lines / 12 KB, add a "full output: <path>" note, and skip it
   when the command already pipes through head/tail. Then drop the "pipe through tail" rule line. [docs; suggestion]
3. **Thinking-loop breaker**: try pi-loop-police@1.14.1 for a few days with tool-loop and re-read detectors off (death-loop-guard and
   context-guard cover those), or write a ~80-line `message_update` detector (repeated ≥80-char block or a paragraph seen 3 times →
   `ctx.abort()` + notify). [anecdote, widely reported symptom]
4. **pi-handoff@1.1.9** as a `/handoff` command, plus a local one-shot `turn_end` notify at ~90K tokens ("consider /handoff").
   Notify only, no automatic action. [widely reported: fresh sessions]
5. Keep thinking at medium. Try presence_penalty 0.3-0.5 before 1.0 (Tabby override) only if loops persist. [conflicting/anecdote]
6. Add the "parallel independent reads" rule only after a pi session shows multi-call turns working. [measured via CC only]
