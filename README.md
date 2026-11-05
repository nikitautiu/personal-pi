# pi-ext: the local-Qwen pi harness (overview, start here)

Everything we changed to make the [pi](https://pi.dev) coding agent work well with the local Qwen3.8-27B on the
RTX 3090, in one table: server, pi config, rules, packages, and this repo's extensions. Goals: good daily
experience, small context, a stable prompt-prefix cache (requests should only ever *append*), and an audit trail
(every harness action is logged). History and rejected ideas: `~/models/plans/tweaks-backlog.md`.
Desktop server details: `~/models/README.md`. Laptop install and the config snapshot: the bundle repo
`~/Documents/local_llm/pi-laptop-bundle` (this repo is its `pi-ext` submodule).

## Layout
| Path | What |
|---|---|
| `package.json` | pi package manifest: `pi.extensions` = the extensions **in load order** (pi doesn't sort dirs). `npm test` |
| `<extension>/index.ts` | one extension per dir (table below) |
| `_lib/harness.ts` | shared: note tag `HT`, `LOG` (harness-log), `normPath` (pi's `@`/`~` rules), bus channels |
| `pi-guard/` | vendored pi-guard 1.6.0 + `local/` (pristine tarball, 9 patches, `rebuild.sh`, config template) |
| `skills/<name>/SKILL.md` | pi skills, linked into `~/.pi/agent/skills/` by install.sh (pi doesn't load skills from extension packages) |
| `npm-patches/<pkg>/` | patches for npm packages pi installs itself (pristine tarball, patches, `apply.sh`) |
| `test/unit/` | unit tests (mock pi, no model, ~3 s): `npm test`; run by the pre-commit hook |
| `test/integration/exttest.py` | one `pi -p` run per extension against the **live** model (needs the server) |
| `tools/sessionstats.py` | reads sessions: what fired, cache breaks, guard decisions, tool errors, peak context |
| `local-agent-rules.final.md` | the rules (system-prompt addition) -> `~/.config/llm-serve/local-agent-rules.md` |
| `install.sh` / `rollback.sh` | install: one link `~/.pi/agent/extensions/pi-ext`, harness tag, npm patches, rules |

## Every active tweak
Off = how to switch it off. Test = unit test file in `test/unit/` (+ `exttest.py` case of the same name).

### Server (desktop, `~/.config/llm-serve`, `~/bin/llm-serve.sh`)
| Tweak | What / why | Off |
|---|---|---|
| Daily tiers `swift-128k`, `swiftheretic-128k` | Swift 5.0 EXL3 + DFlash2 drafter, 128K, KV 8,6; pi provider `local-128k` | other tier |
| Long tiers `224k`, `swiftheretic-224k` | 224K, KV 4,4 + MTP; provider `local-224k` (262K didn't fit next to the desktop) | - |
| Fair scheduler `sched_proxy.py` | round-robin across sessions + aging: a short turn never waits behind a long one | `LLM_SCHED=0` |
| Single slot (max_batch_size 1) | batch 2 OOMed on images and was slower | - |
| SearXNG (user service, 127.0.0.1:8888) | first web-search backend (Exa fallback) | drop `searxngBaseUrl` |

### pi config (`~/.pi/agent`)
| Tweak | What / why | Off |
|---|---|---|
| providers `local-128k`, `local-224k`, `local-child` (64K, spawned agents) | compaction reserve per window (~76%) | `models.json` |
| `shellCommandPrefix` | NO_COLOR, no pagers, no progress bars: less junk in tool output | `settings.json` |
| `web-search.json` | 6K inline cap, no images, no source_check tool | delete keys |
| `defaultThinkingLevel: medium` | per-request budget via thinking-budget (below) | - |
| `pi-prefix-cache-compaction@0.6.0` (+ 3 patches) | summary served from the prefix cache; our patches: custom instructions, omit harness notes, warm-up runs harness:finalize | packages list |
| `pi-handoff@1.1.9` | `/handoff <task>`: summary into a fresh session | packages list |
| `pi-death-loop-guard@0.1.2` | warn at 3, block at 5 identical calls (tagged by harness-guard) | packages list |
| `pi-interactive-shell` + `~/bin/pi-child` | `/spawn` agents on `local-child`, `PI_GUARD_NO_ASK=1` | - |
| `pi-web-access`, `pi-add-dir`, `pi-btw`, usage, raw-paste | tools/commands kept after the lazypi trim | packages list |
| `pi-plan` (local copy, bundle repo) | plan mode, fixed for pi 1.5, no growing system prompt | remove dir |
| `guard` (settings.json) | pi-guard rules: template `pi-guard/local/guard-config.json` | `/guard disable` |

### Rules (`local-agent-rules.md`, loaded via `~/.pi/agent/AGENTS.md`)
Scope/stop rules, read/edit habits, memory files, web answer mode, images, and a **Harness notes** section that lists
every `[harness:` note kind so the model treats them as hints, not errors to debug.

### Skills (this repo, `skills/`; pi lists name + description, the model reads the file when needed)
| Skill | What / why | Off |
|---|---|---|
| `wait-and-watch` | waiting longer than ~30 s without blocking the session: interactive_shell monitor (stream / file-watch / poll-diff) or dispatch, in the background, one-shot triggers; exact calls (the tool's compact schema hides fileWatch/poll). The rules keep the short-wait one-liner; loop-guard notes point here | remove the link |

### Extensions (this repo, load order)
Every model-facing note starts with the install-wide tag `[harness:xxxx]` (`~/.pi/agent/harness-tag`); every
firing writes a `harness-log` session entry (never sent to the model). Disable any with its `*_DISABLE=1` env var.

| Extension | What / why | Off | Test |
|---|---|---|---|
| `thinking-budget` | thinking cap per request: 8K first, 4K follow-ups, 3K children; tagged budget message | `THINK_BUDGET_DISABLE` | thinking-budget |
| `compaction-manager` | staged compaction: stub old tool outputs (stage 1, persisted, idle pre-warm), idle summary (stage 2), one-time handoff note at 0.6 x summary point; announces lost context | `COMPACT_MANAGER_DISABLE` | compaction-manager |
| `loop-breaker` | aborts a reply whose thinking repeats a passage 3x (tells you, not the model) | `LOOP_BREAKER_DISABLE` | loop-breaker |
| `dropped-call` | Tabby dropped a cut-off/text tool call: tagged "send it again", max 2 per prompt | `DROPPED_CALL_DISABLE` | dropped-call |
| `spawn-guard` | max 2 running children; no fork of a big parent into a 64K child | `SPAWN_GUARD_DISABLE` | spawn-guard |
| `path-guard` | first write/edit outside the project blocked with a hint (catches mangled paths), repeat passes | `PATH_GUARD_DISABLE` | path-guard |
| `write-guard` | full write over an existing file the model hasn't read (or whose read was compacted away): blocked once | `WRITE_GUARD_DISABLE` | write-guard |
| `context-guard` | read limit 200, no re-read of unchanged ranges (2nd try passes), lock/generated files need an offset, `\| head -60` on a plain rg | `CONTEXT_GUARD_DISABLE` | context-guard |
| `bash-cap` | long bash output: head + tail + note, full output in `$TMPDIR/pi-bash-cap/` | `BASH_CAP_DISABLE` | bash-cap |
| `edit-hint` | failed edit: closest lines with numbers | `EDIT_HINT_DISABLE` | edit-hint |
| `syntax-check` | after edit/write: Python/JS/sh/JSON parse errors (not JSONC), max 3x | `SYNTAX_CHECK_DISABLE` | syntax-check |
| `image-zoom` | read images downscaled to 768 (tiny ones padded to 64), `zoom_image` with a reason for detail | `IMAGE_ZOOM_DISABLE` | image-zoom |
| `nudges` | checkpoint after 6 read-only turns, "already verified, report now", git-inspection streak | `NUDGES_DISABLE` | nudges |
| `pi-guard` | permission prompts: allow / session / this project / everywhere; denies for secrets; children never ask | `/guard disable` | pi-guard |
| `harness-guard` | foreign `[harness:..]` tokens -> `[quoted-harness:..]`; tags pi-guard / loop-guard blocks with a hint | `HARNESS_GUARD_DISABLE` | harness-guard |
| `prefix-audit` | logs every prefix-cache break (expected = stub/compaction, else UNEXPECTED) | `PREFIX_AUDIT_DISABLE` | prefix-audit |

Cross-cutting, `test/unit/invariants.test.mjs`: the stack loads together; payload rewrites are deterministic and
append-only; every extension logs; every extension has a row above.

## Use
```sh
./install.sh                          # link + harness tag + npm patches + rules (rollback.sh undoes)
npm test                              # unit tests (also the pre-commit hook: git config core.hooksPath .githooks)
python3 test/integration/exttest.py   # live model, ~2 min (server must run); slow ones by name: ... background_monitor
python3 tools/sessionstats.py --since 2026-11-05                # what fired in real sessions
python3 tools/sessionstats.py --details prefix-audit            # cache breaks; also pi-guard, tool-error, <ext>
pi-guard/local/rebuild.sh             # vendored pi-guard == pristine + patches?
npm-patches/pi-prefix-cache-compaction-0.6.0/apply.sh           # installed package == pristine + patches?
```
Commits: Conventional Commits (`feat(scope): ...`, `fix(...)`, `test`, `docs`, `chore`), one logical change each,
test and fix together. After committing here, update the submodule pointer in the bundle repo.
