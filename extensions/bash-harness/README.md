# bash-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** shaping, arg rewrite, advice note

**cap** (was bash-cap): bash output over ~12 KB (size, not lines): start ~1/4 + end ~3/4, one huge line cut inside, note + full output in `$TMPDIR/pi-bash-cap/` (mode 600); `\| head/tail/wc` pass. **hints** (was bash-hints): one tagged line at the point of failure: fix cards for FAILED commands (pip externally-managed -> venv, `python` -> python3, port in use, killed/OOM, not installed -> no system installs); HTTP error page on curl/wget (title/status line/curl 22: "not content, don't parse it; a block page: don't get around it"); default bash timeout 300 s when the model gives none (explicit timeouts kept, no cap; note only when the default fired)

**Off:** `BASH_DISABLE`; parts `BASH_CAP_` / `BASH_HINT_DISABLE` (old: `BASH_HINTS_DISABLE`), `BASH_DEFAULT_TIMEOUT=0`

**Tests:** `test/unit/bash-harness.*.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
