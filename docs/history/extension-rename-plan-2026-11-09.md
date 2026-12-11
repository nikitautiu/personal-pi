# Plan: rename and merge pi-config extensions to `<subject>-harness` (agreed 2026-11-09; DONE 2026-11-09, commit 6e0366b)

## Pick-up instructions (read first)
- Repo: `~/Documents/local_llm/pi-config` (one repo, Conventional Commits, commit locally, never push).
- The user agreed on the names below on 2026-11-09. Do it as **one pure refactor commit: no behaviour change**.
  Model-facing text stays byte-identical (prefix cache), and so do the notes' `[harness:xxxx]` tag and the load
  order semantics.
- Before starting: `git status` (leave unrelated uncommitted files alone, e.g. `prompts/uncensored.md`),
  `npm test` green, `python3 tools/sessionstats.py --since 2026-11-05 > /tmp/before.txt` for a comparison after.
- When done: move the BACKLOG entry "Extension naming: `<subject>-harness`" (section "Ideas to pick up") to Done with
  the commit hash; update this file's status line.

## Why
The names mixed subject (bash, edit, web) and effect (cap, hint, guard). Several subjects were split across
extensions (path-guard + write-guard + edit-hint + syntax-check all govern file edits), and some names hid what the
extension does (context-guard = reads, harness-guard = tags, web-save = all web notes since 2026-11-09). Subject
names, plus a `-harness` suffix, mark ours vs npm packages and the vendored pi-guard / pi-plan.

## Mapping (24 -> 19)
| New folder | From | Contents |
|---|---|---|
| `bash-harness` | bash-cap + bash-hints | output cap + saved file; fix cards, HTTP error page, default timeout |
| `read-harness` | context-guard + edit-hint's missing-file hint | read limit, unchanged re-read stub, generated/lock files, limit cue, `rg \| head`, same-name files for a missing path |
| `edit-harness` | path-guard + write-guard + edit-hint (oldText miss) + syntax-check | outside-project block, blind/big overwrite block, closest lines on a miss, parse check after edit |
| `web-harness` | web-save | saved long pages, answer log, untrusted line, failed fetch, repeat-blocked, curl-after-fail |
| `tags-harness` | harness-guard | foreign tags quoted, pi-guard/loop-guard blocks tagged; FINALIZE listener |
| `thinking-harness` | thinking-budget + loop-breaker | thinking cap; abort on a repeating thought |
| `nudges-harness` | nudges | checkpoint, already verified, no tests ran, git streak |
| `toolcall-harness` | dropped-call | resend a dropped call (not merged into nudges: it repairs a call) |
| `images-harness` | image-zoom | downscale, zoom_image tool |
| `agents-harness` | spawn-guard | agent types, limits, forks, turn cap, child reports |
| `remote-harness` | remote-guard | ZDR routing, cost log |
| `compaction-harness` | compaction-manager | stubs, summaries, breaker, resume pointers |
| `cache-harness` | prefix-audit | cache-break log |
| `memory-harness` | memory | `<memory>`, `<today>`, /remember, PI_SESSION_ID |
| `skills-harness` | skill-judge | skill-load counter, judge, final-payload capture for side calls |
| `commands-harness` | coding | /review, /commit, /done-when, /memory-init |
| `shell-archive-harness` | shell-archive | keeps interactive-shell logs 30 days |
| `pi-guard`, `pi-plan` | unchanged | vendored, upstream names |
`extensions/_lib/` stays (harness.ts, agents.ts, side-call.ts).

## Conventions
- Log `ext` = folder name: `bash-harness:capped`, `web-harness:fetch-failed`. Log kinds unchanged.
- Off-switches `<SUBJECT>_<FEATURE>_DISABLE`, without HARNESS, e.g.:
  - BASH_CAP_DISABLE (same), BASH_HINTS_DISABLE -> BASH_HINT_DISABLE;
  - CONTEXT_GUARD_DISABLE -> READ_GUARD_DISABLE;
  - PATH_GUARD/WRITE_GUARD/EDIT_HINT/SYNTAX_CHECK -> EDIT_PATH/EDIT_WRITE/EDIT_HINT/EDIT_SYNTAX_DISABLE;
  - WEB_SAVE_DISABLE -> WEB_DISABLE;
  - HARNESS_GUARD_DISABLE -> TAGS_DISABLE;
  - THINK_BUDGET/LOOP_BREAKER -> THINKING_BUDGET/THINKING_LOOP_DISABLE;
  - …one per former extension, plus one per whole new extension.

  **Every old name stays accepted as an alias**. Put the alias table in one helper in `_lib/harness.ts`:
  `disabled("EDIT_SYNTAX", "SYNTAX_CHECK")`. Other env knobs (WEB_SAVE_SHOWN_CHARS, BASH_DEFAULT_TIMEOUT,
  SKILL_JUDGE_MODE, …) keep their names unless trivially aliased.
- `tools/sessionstats.py`: extend the existing `MOVED_LOGS` idea to a whole-ext map (old ext -> new ext, plus
  edit-hint `missing-file` -> read-harness). Old sessions then count under the new names. `--tokens`'s never-fired
  list reads package.json, so it updates by itself.
- README: one row per new extension, plus an **"acts" column**: guard (block a call), arg rewrite, shaping
  (rewrite/cut a result), data note, advice note, nudge (pattern-triggered), request rewrite, message inject, abort,
  observer, command/tool/UI. Several per row are fine.

## Load order (package.json `pi.extensions`) - must be kept
Current order: memory, pi-plan, thinking-budget, compaction-manager, loop-breaker, dropped-call, spawn-guard,
path-guard, write-guard, context-guard, bash-cap, bash-hints, edit-hint, syntax-check, image-zoom, web-save, nudges,
coding, pi-guard, harness-guard, shell-archive, remote-guard, prefix-audit, skill-judge.

Constraints:
- memory before pi-plan (pi-plan forces the prompt rendered at its turn).
- The path/write guards before pi-guard (path-guard runs first).
- web before tags (tags quotes foreign tags in web results and keeps ours).
- pi-guard before tags.
- prefix-audit after the payload rewriters.
- skills-harness last (captures the final payload).
- thinking-budget's before_provider_request runs before compaction's.

Proposed order: memory, pi-plan, thinking, compaction, toolcall, agents, edit, read, bash, images, web, nudges,
commands, pi-guard, tags, shell-archive, remote, cache, skills.

Inside a merged extension, keep the old handler registration order (handlers chain in registration order:
tool_result content of one feeds the next). The merged `edit-harness` puts the guards (old path-guard, then
write-guard) first. `read-harness` vs `edit-harness`: old order was path, write, context, bash-cap, bash-hints,
edit-hint, syntax. Check that no tool_result chain depends on edit-hint running after bash; the safe choice is to
keep the relative order of the tool_result handlers exactly.

## Touchpoints (grep found, 2026-11-09)
- `package.json` (manifest), `README.md` (rows + mentions), `BACKLOG.md` / `docs/improvement-loop.md` (catalog column
  "Count it with" uses ext:kind names).
- Tests:
  - `test/unit/<ext>.test.mjs`: merge into one file per new extension, or keep the files and change `load([...])`.
  - `test/harness.mjs` `load(names)` matches `/${n}/` in manifest paths.
  - `test/unit/paths.test.mjs` references several.
  - `test/unit/invariants.test.mjs`: every extension has a README row, logs, a DISABLE env.
  - `test/integration/exttest.py` cases are named after extensions (bash-cap, bash-hints, path-guard, dropped-call):
    rename the cases or keep the case names.
- Cross-references in code/comments:
  - `extensions/_lib/harness.ts`, `_lib/agents.ts`, `_lib/side-call.ts` (mention compaction-manager / harness-guard);
  - compaction-manager mentions context-guard / write-guard / thinking-budget;
  - web-save mentions harness-guard and nudges;
  - `config/agents/models.json` `_doc` (thinking-budget, remote-guard);
  - `tools/gen-local-providers.py`, `tools/gen-remote-providers.py` ("= extensions/compaction-manager HEADROOM");
  - `tools/pi-remote`, `tools/pi-agent` (spawn-guard mentions);
  - `extensions/pi-guard/local/README.md` (harness-guard);
  - `npm-patches/pi-web-access-0.46.0/patches/0001/0002` (comments mentioning web-save/nudges: leave the patch
    files alone; they're upstream-diffs and their comments are history. Regenerating them is risky; if a test
    greps them, adjust the test);
  - `npm-patches/pi-interactive-shell-*` (spawn-guard mention).
- Live install: pi loads the package in place from `~/Documents/local_llm/pi-config` (settings `packages`), so the
  rename is live on the next pi start. Old folders must not remain (pi would load nothing extra, since the manifest
  decides, but delete them anyway). `install.sh` doesn't list extensions by name (check).
- Memory notes in Claude's memory dir mention old names (pi-agent-setup.md): update one line after the commit.

## Steps
1. `git mv` each folder (keeps history); for merges, create the new folder, move the code in as clearly separated
   sections (one `// ---- <old name>: ...` header each), and keep each section's top comment.
2. Replace `process.env.X_DISABLE === "1"` checks with `disabled("NEW", "OLD")`.
3. Change every `LOG(pi, "<old>", ...)` ext to the new folder name. Kinds unchanged, except where two merged
   extensions used the same kind; check for collisions with `grep -h 'LOG(pi, "' -r extensions | sort | uniq -d`.
4. package.json order (above), README rows + "acts" column, sessionstats map, docs/improvement-loop catalog names,
   comment references.
5. Tests: update `load([...])` names, merge test files per new extension, invariants.

## Verification
- `npm test` green; `node npm-patches/pi-web-access-0.46.0/gen-dist-patch.mjs --check`;
  `npm-patches/*/apply.sh` OK; `extensions/pi-guard/local/rebuild.sh` OK.
- **Byte-identical model-facing behaviour:** add a temporary unit test that loads the full stack before and after
  (or compare `exttest.py` outputs) and checks that the payload transform of a fixed sample request is identical.
  At minimum: `python3 test/integration/exttest.py` (live, ~2 min).
- `pi -p` smoke run in a scratch dir; the session's harness-log ext names are the new ones.
- `python3 tools/sessionstats.py --since 2026-11-05` vs `/tmp/before.txt`: same counts, new names.
- Old env names still disable (one unit test per alias, or one table-driven test).
