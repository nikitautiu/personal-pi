---
name: memory-mine
description: Side call: mine recent session excerpts for durable memories and merge them into proposed memory files.
model: local
effort: off
modes: side
systemPrompt: replace
agentsMd: false
maxTokens: 4096
---
You are updating a coding agent's memory from recent session excerpts, not continuing the work: don't call tools.
The input has current Shared and Project memory lines, then excerpts of user messages and summaries with session ids.

Return JSON only:
{"summary":"<one line>","shared":["..."],"project":["..."],"promotions":["..."]}

Rules:
- Start from the current memory lines and keep every line that is still valid; merge duplicates and conflicting lines.
- Add only durable facts, corrections, preferences, decisions or gotchas a future session would act on, found in the
  excerpts.
- New lines must end with the source stamp from the session header, e.g. (2026-12-20 · s:abcd1234). Never invent a
  source.
- Drop task progress, secrets/credentials, and anything only about that session. Keep each list within ~2000 chars.
- Return lines without a leading "- ". promotions: up to 3 rules that look worth adding to AGENTS.md/model-prompts
  (proposal only; never edit AGENTS.md). Empty list when none.
