# Local fork of @devkade/pi-plan 0.2.2

Copied from npm on 2026-11-03 and loaded from ~/.pi/agent/extensions/ (auto-discovered)
instead of `npm:@devkade/pi-plan`, so `pi update` can't overwrite the fix.

Patch: the five `pi.sendUserMessage(...)` calls in the `agent_end` handler
(src/index.ts: approve x2, regenerate, continue x2) now pass `{ deliverAs: "followUp" }`.

Why: pi >= ~1.x fires `agent_end` while the run is still streaming; sending a user
message then without a delivery mode throws
"Agent is already processing. Specify streamingBehavior ('steer' or 'followUp')".

To go back to upstream: delete this directory and `pi install npm:@devkade/pi-plan`.

Patch 2 (2026-11-05): execution-mode system prompt text is now constant (it listed the remaining steps, so the
system prompt changed after every step -> full re-read of the whole conversation on the local GPU each time).
Backup: ~/.config/llm-serve/old-2026-11-04/pi-plan-index.ts.before-overnight2.bak

Patch 3 (2026-11-08): cache-stable mode switches. Entering, approving and leaving plan mode each changed the prompt
prefix (plan text appended to the system prompt, tool list narrowed with setActiveTools, the execution text swapped
in), measured as three full re-reads (58K + 66K + 88K tokens) for one /plan round trip. Now:
- one constant system-prompt text for every mode (`PLAN_SYSTEM_TEXT`: normal-mode rule, plan-mode rules and answer
  structure, the [DONE:n] convention); no setActiveTools;
- the mode is announced by a tagged custom message at the start of the next run ("plan mode on" / "plan mode off");
  the approval follow-up carries "Plan mode off" itself (a follow-up continues the run: no before_agent_start);
- enforcement in tool_call: only PLAN_TOOL_CANDIDATES (+ zoom_image), bash only read-only commands; the block reason
  is a tagged harness note that says not to retry or work around it;
- the step list ends at the next section (Done when, Risks, ...): numbered section headings were parsed as steps.

Patch 4 (2026-11-08, backlog B16): an approved plan is written to `.agent/plan-<name>.md` (name from the plan's
"Plan name:" line, else the first step; `-2`, `-3` if taken) as `- [ ]` steps (as written, `TodoItem.raw`) plus a
"Done when:" line, recorded as a `pi-plan` session entry for compaction-harness, and ticked from [DONE:n] markers.

Patch 5 (2026-11-08): with `PI_AGENT_LEAN=1` (lean agent types from tools/pi-agent: `systemPrompt: replace` /
`agentsMd: false`) before_agent_start adds nothing: no plan text in a minimal prompt.
