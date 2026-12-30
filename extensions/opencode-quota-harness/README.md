# opencode-quota-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** UI

the `opencode-go` session's status line (`ctx.ui.setStatus`, key `opencode-quota`): resolves pi's provider credential (`ctx.modelRegistry.getProviderAuth("opencode-go")`, Bearer auth), `GET https://opencode.ai/inference/go/v1/usage`, and shows the API's used percentages for the rolling 5h / weekly / monthly windows directly in one compact <=80-char line, e.g. `5h 57% · wk 22% · mo 11%`; a window whose status is `rate-limited` or whose used percent is 100 renders `LIMIT <countdown>` instead (e.g. `5h LIMIT 2h45m`), ticking locally every minute. A missing or `null` `resetsAt` omits a limited window's countdown. Fetches at session start, on `/model` to a Go model, after a Go run settles, and every 5 min while Go is active. Non-Go models clear the status. Errors keep the last good reading marked `stale` (or a concise unavailable state); requests never overlap, stale responses after model switches are ignored, timers are cleared on `session_shutdown`. Skips the network without a UI or credential, validates the response schema, and never logs credentials or response bodies.

**Off:** `OPENCODE_QUOTA_DISABLE`

**Tests:** `test/unit/opencode-quota-harness.test.mjs` (unit).
