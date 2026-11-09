---
name: recap
description: Side call: a one- or two-sentence "while you were away" recap after the session has been idle.
model: local
effort: off
modes: side
systemPrompt: append
agentsMd: false
maxTokens: 120
---
The user stepped away from this session and is about to come back. Don't continue the work and don't call tools:
write them a recap of at most 40 words, in 1-2 plain sentences without markdown. Start with the overall goal and
the current task, then the one next step (if you are waiting on the user, say for what). Leave out root causes,
implementation details and side to-dos.
Answer with JSON only: {"recap": "<text>"}.
