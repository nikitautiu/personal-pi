# compaction-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, message inject, command, UI

staged compaction: stub old tool outputs (stage 1, persisted, idle pre-warm), `/compact-stub` = stage 1 on demand (min 2K freed) + pre-warm; with `COMPACT_STUB_THINKING=1` (off by default, to be A/B-tested) a stub batch also empties the thinking of assistant turns older than the newest output it stubs (`thinkingFreed` in the `stub` log); idle summary (stage 2); every compaction (idle, threshold, `/compact [focus]`) gets the extra summary format (<= 1500 tokens, tried-and-failed, verbatim constraints), breaker: every failed compaction logged, after 3 in a row automatic compaction (threshold, overflow, idle) is cancelled for the session with one notice (`/compact` still runs, a success resets); one-time UI notice at 0.6 x summary point suggesting `/handoff` (nothing to the model: the old note acted as an exit cue); announces lost context; after a compaction one tagged message with this session's plan file (the last `.agent/plan*.md` it wrote/edited or pi-plan saved; never another task's) + the files edited this session ("re-read only what the next step needs"). `remote-*` providers get all of it except the idle work and pre-warm (Tabby-only); summary point S = window − 32K for every provider (`COMPACT_HEADROOM`)

**Off:** `COMPACTION_DISABLE` (old: `COMPACT_MANAGER_DISABLE`)

**Tests:** `test/unit/compaction-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
