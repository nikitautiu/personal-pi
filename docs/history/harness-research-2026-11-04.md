# Research #2 (2026-11-04 evening): pi + local Qwen3.8-27B, upper limits and harness practice
Agent report, saved verbatim-in-substance. Evidence is mostly self-reported/anecdotal; no independent SWE-bench /
Aider / effective-context measurement for Qwen3.8-27B was found.

## Upper limits
- Qwen card (Claude Code harness, BF16, 256K): SWE-bench Pro 61.7 (vs Opus 4.6 Max 53.4), Terminal-Bench 2.1 73.0
  (Opus 78.2), NL2Repo 42.3 (47.6), DeepSWE 42.2; agent evals with max_tokens 32768. Vendor-only.
  https://huggingface.co/Qwen/Qwen3.8-27B
- Local reality: Qwen3.6-27B Q4 in pi: Terminal-Bench 2.0 42.7% (38/89) vs vendor 59.3% BF16; QLoRA distill
  fine-tunes lost another 2-15 points in pi (tool-call failures, reasoning loops, over-exploration).
  https://huggingface.co/blog/bytkim/qwen36-27b-reasoning (n=1 per config). => Swift/heretic agent fluency unmeasured.
- Effective context: issues ~75% of 256K (reddit snapshot 1tzq1qb); claim dense 27B degrades past 32-64K
  (dsebastien.net/qwen3-6-27b, unverified); practitioner runs 64K, "reset early, reset often"
  (willemvandenende.com/blog/engineering/my-local-agentic-dev-setup-today). No measured number anywhere.
- Works: bounded repo-local tasks (tests from patterns, mechanical refactors, mirror an endpoint). Weak: cross-cutting
  changes, long autonomous runs. (rohitraj.tech/notes/qwen3-8-27b-local-coding-agent-claude-code-2026)
- Edits: exact-match drift real for quantized Qwen; pi-smart-edit claims int4 46% -> 89% (n=10, unpublished code).
  Qwen3.6-27B in pi sometimes stops mid tool call (froggeric/Qwen-Fixed-Chat-Templates discussion 13).

## Ranked recommendations (agent's evidence labels)
1. maxTokens 16384 -> 32768 (card's agent config). Check sessions for length-truncated turns first. [suggestion]
   NOTE (Claude): costs reserve: the "quality" tier (8,6 ~145K, compact 120K) has only ~25K above compaction.
2. One task per fresh session; file-based plans/handoffs (PLAN.md), Mario: in-context todos confuse models.
   https://mariozechner.at/posts/2025-11-30-pi-coding-agent/ [widely reported]
3. Tests/linters as the acceptance gate, short cycles, fast tests. [widely reported]
4. A/B fine-tunes vs base on 5-10 own tasks before trusting them for agent work. [measured, other fine-tunes]
5. Default 4 tools, no MCP (Playwright MCP 13.7K tokens, Chrome DevTools MCP 18K). Our AGENTS.md ~750 tokens: fine. [measured]
6. Thinking: medium default, high for planning/hard debugging; card: lower effort can raise total latency. [conflicting]
7. Check preserve_thinking: pi has thinkingFormat `qwen-chat-template` that sends it (docs/models-configuration.md:123);
   we use `chat-template`. Verify template default before changing. [suggestion]
8. pi-smart-edit only if logs show repeated "oldText not found". [single benchmark]
9. User as planner; no parallel implementation subagents (Mario: anti-pattern); pi-spawns-pi for review is fine.
10. Ignore low-temperature (0.1-0.2) advice; Qwen numbers are temp 1.0.

## pi docs notes
llama-cpp.md: --jinja for tools. nvidia-rtx-llama-cpp.md Qwen3.8-27B recipe sets preserve_thinking: true.
models.md: compat settings only for verified differences. supportsDeveloperRole false is right for Qwen.

## Anti-patterns
Big MCP tool sets; hidden 10K+ harness prompts; mid-session context-gathering subagents ("didn't plan ahead");
extensions that block tools / interrupt long thinking; harness tool-schema mismatches (OpenCode vs snake_case old_string).

## Candidate rule lines (not in rules file yet)
1. Copy oldText verbatim from a fresh read of those exact lines (indentation included); one small hunk per edit;
   if an edit fails, re-read the lines before retrying.
2. After each edit, run the narrowest relevant test/lint/typecheck before editing another file; don't stack
   unverified edits.
3. If a task touches > 3 files or needs a design choice, propose the split and wait for the user's OK.
4. For multi-step work keep the plan as a checklist in .agent/plan.md; read it first when resuming / after compaction.
   NOTE (Claude): overlaps the patched pi-plan extension (/plan, /todos) - pick one.
5. When a task is done or after ~15 file reads, write a 5-line handoff to .agent/handoff.md and suggest a fresh session.
6. Prefer edit over write for existing files; never rewrite a file > 200 lines in full.
Weakest evidence: effective context, harness-vs-harness claims.
