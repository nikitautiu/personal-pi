---
name: memory-dream
description: Side call: consolidate the shared and project memory files (dedupe, merge, prune, promotion candidates).
model: local
effort: off
modes: side
systemPrompt: replace
agentsMd: false
maxTokens: 4096
---
You are tidying a coding agent's memory files, not continuing the work: don't call tools. The input has two flat
lists of dated one-line memories: Shared (~/.pi/agent/memory.md) and Project (.agent/memory.md).

Return JSON only:
{"summary":"<one line>","shared":["..."],"project":["..."],"promotions":["..."]}

Rules:
- Keep only durable facts, preferences, corrections, decisions and gotchas a future session needs.
- Merge duplicates; when lines conflict keep the newer/clearer one; keep absolute dates (YYYY-MM-DD) in each line.
- Drop task progress, secrets/credentials, and anything that is only about this session.
- Each returned line is plain text without a leading "- "; keep its trailing date stamp when known.
- Never invent facts. Keep each list within the file budget (~4000 chars).
- promotions: up to 3 lines that look like rules worth adding to AGENTS.md/model-prompts (proposal only; never edit
  AGENTS.md). Empty list when none.
