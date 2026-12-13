# toolcall-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** message inject

Tabby dropped a cut-off/text tool call: tagged "send it again", max 2 per prompt. A call lost because the reply reached the model's output limit (16,384 tokens) gets a different note: the same call would be cut again, so write the file in parts (skeleton with write, then one section per edit). Logged as `resend` with cause `empty-call` / `text-call` / `cut-at-limit` (sessionstats splits them)

**Off:** `TOOLCALL_DISABLE` (old: `DROPPED_CALL_DISABLE`)

**Tests:** `test/unit/toolcall-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
