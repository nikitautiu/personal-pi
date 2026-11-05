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
