# plate-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite, message inject

environment snapshot the model would otherwise guess at: a static `<env>` section (platform + kernel, each bash call starts a new shell in cwd, timezone + UTC offset, uv/python versions and whether pip is refused) built once per session and byte-identical, plus a hidden `Git:` note (branch, HEAD, dirty count, ahead/behind, repo root) only when it changed; date stays memory-harness's `<today>`, cwd pi's own section. Loads after memory-harness

**Off:** `PLATE_DISABLE`

**Tests:** `test/unit/plate-harness.test.mjs` (unit), and the case of the same name in `test/integration/exttest.py`.
