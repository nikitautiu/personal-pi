# pi-config: the local-Qwen pi setup (overview, start here)

Everything that makes the [pi](https://pi.dev) coding agent work well with the local Qwen3.8-27B on the desktop's
RTX 3090, in one repo: the harness extensions, skills, rules, pi settings, patches for npm packages, tests, and a
snapshot of the desktop server config. Goals: good daily experience, small context, a stable prompt-prefix cache
(requests should only ever *append*), and an audit trail (every harness action is logged).
History and rejected ideas: `~/models/plans/tweaks-backlog.md`. Server details: `~/models/README.md`.

## Install (any machine)
```sh
git clone nikita@192.168.10.238:Documents/local_llm/pi-config ~/Documents/local_llm/pi-config   # or anywhere
cd ~/Documents/local_llm/pi-config && ./install.sh          # --host <desktop-ip>, --port 8183, --yes
git pull && ./install.sh                                      # update later
```
The whole repo is one pi package (`package.json`: extensions in load order + skills). `install.sh` writes
`~/.pi/agent/settings.json` with this repo as the first entry in `packages` (`~/...` path, loaded in place: no copies,
no extension links), `models.json` for this machine, links `~/.pi/agent/AGENTS.md` -> `config/AGENTS.md`, and applies
the npm patches. On the desktop (detected by `~/.config/llm-serve/api_tokens.yml`) the server is 127.0.0.1 and the key
is read from that file per request; elsewhere the key is stored once in `~/.config/pi-local-llm/api_key` (mode 600),
SearXNG is off (desktop-local) and `/spawn` children use plain `pi`. Backups go to `~/.pi/agent/backup-<time>/`.
After changing settings through pi on the desktop: `./sync.sh && git diff`, then commit.

Desktop server: `systemctl --user start llm-serve@<model>-<ctx>k`, model `swift` or `swiftheretic`, ctx 64..256 in 16K
steps (e.g. `swiftheretic-128k` daily, `swift-208k`, `swift-256k` headless). Always the DFlash2 drafter; the K/V cache
comes from the context (`llm-serve-plan.py --table`), and a spec that won't fit next to the desktop is refused.

| Provider | Desktop server | Context | Compacts at |
|---|---|---|---|
| `local-<ctx>k`, 64k..256k (`tools/gen-local-providers.py`) | `llm-serve@<model>-<ctx>k`; `pi-local` picks the match | ctx × 1024 | window − 32K |
| `remote-256k` / `remote-1m` (`tools/gen-remote-providers.py`) | none: OpenRouter, ZDR only; `pi-remote [--1m]` | 262,144 / 1,048,576 | window − 32K |

### Remote models (OpenRouter)
`pi-remote [--preset glm|deepseek] [--1m] [--no-think-cap] [pi args]` (`tools/pi-remote`, linked as `~/bin/pi-remote` on
every machine): pi on GLM-5.3 (default; `--preset deepseek` = DeepSeek V4.1 Flash 1017, text+image) with **the same rules, extensions, compaction point and thinking cap as
local** (`--1m` and `--no-think-cap` are the explicit opt-outs). Key: `~/.config/llm-serve/openrouter.key` (only the
key, chmod 600), a key of the OpenRouter workspace whose guardrail enforces ZDR + the model allowlist + a budget (no
EU-only: needs a Business plan). Privacy in three layers: that guardrail, `compat.openRouterRouting` on the providers,
and `remote-harness` forcing the same block on anything bound for openrouter.ai. Cost: pi's footer and `/session` show
what OpenRouter billed; `sessionstats.py` sums the `remote-harness:call` entries per model. Helpers: agent types
`remote` (general) and `remote-worker` (worker) on the `glm` preset, always with your approval; a `model: inherit`
type spawned from a remote session runs remote too (agents-harness exports `PI_SESSION_PRESET` / `PI_REMOTE_CTX`, also
after `/model`). Presets, limits and the routing block: `config/agents/models.json`. Add a model: a preset there, then
`tools/gen-remote-providers.py && ./install.sh`. `cacheWarming` is off (no paid keep-alive requests).

## Layout
| Path | What |
|---|---|
| `package.json` | pi package manifest: `pi.extensions` = extensions **in load order** (pi doesn't sort), `pi.skills`. `npm test` |
| `extensions/<name>/` | one extension per dir (table below); `extensions/_lib/harness.ts`: shared tag/log/path helpers |
| `extensions/pi-guard/` | vendored pi-guard 1.6.0 + `local/` (pristine tarball, 9 patches, `rebuild.sh`, config template, cases) |
| `extensions/pi-plan/` | @devkade/pi-plan 0.2.2, fixed for pi 1.5 (`LOCAL-PATCH.md`) |
| `skills/<name>/SKILL.md` | pi skills (pi lists name + description; the model reads the file when needed) |
| `prompts/<name>.md` | pi prompt templates: `/name [args]` expands the file into your message (`/uncensored`: no refusals, moralizing or disclaimers for the rest of the session) |
| `npm-patches/<pkg>/` | patches for npm packages pi installs itself (pristine tarball, patches, `apply.sh`) |
| `config/` | `settings.json` template, `models.json.template`, `AGENTS.md` (the rules), `nudges.json` (nudge texts, modes, caps), web-search / compaction json |
| `desktop/` | desktop-only snapshot (not installed): llm-serve tiers, `~/bin` wrappers, systemd units, scheduler |
| `test/unit/` | unit tests (mock pi, no model, ~3 s): `npm test`; run by the pre-commit hook |
| `test/integration/exttest.py` | one `pi -p` run per extension against the **live** model (desktop, server running) |
| `test/bench/run.py` | harness benchmark against the live model: 8 small tasks (bug fix, feature, batched reads, a command that cannot succeed, a long hand-written file, a reading question, an 8-question session, a multi-hop question over a non-code document archive) x repeats; `--tasks web` = five web-research questions taken from real sessions (JoJo episodes per part, the pope, Zazu's voice actors, obelisks in biology, bison in Romania; needs the network, checks look for facts that don't change), per label + env arm; pass, wall and model time, turns, output and thinking tokens, batching, what fired; `--report` compares labels. Results in `~/models/results/pibench.jsonl` |
| `tools/` | `sessionstats.py` (what fired, cache breaks, guard decisions, errors by last line, how runs end + length stops, `--cache` misses by cause, `--perf` time per turn, `--tokens`, `--propose-allow`; delegation: spawn runs by type, reading-tool output kept in the main context per run, router said -> did), `secret-scan.sh` |
| `install.sh` / `sync.sh` | repo -> machine / desktop settings -> repo |
| `tools/pi-remote`, `tools/gen-remote-providers.py` | remote sessions on OpenRouter; the remote providers + compaction points from the presets |

## Every active tweak
Off = how to switch it off. Test = unit test file in `test/unit/` (+ `exttest.py` case of the same name).

### Server (desktop, `~/.config/llm-serve`, `~/bin/llm-serve.sh`)
| Tweak | What / why | Off |
|---|---|---|
| Dynamic tiers `llm-serve@<model>-<ctx>k[-flag]` | one template unit, `llm-serve-plan.py` builds the Tabby config from `tabby-base.yml`: DFlash2 drafter (+17-33% decode vs MTP), best cache of 8,8 > 8,6 > 8,4 > 6,4 > 4,4 that fits at a 1.25 GB desktop (128K -> 8,6, 144K -> 8,4, 160K -> 6,4, 176K+ -> 4,4); memory model fitted to 22 load tests; refuses if it won't fit now | `-mtp`, `-kv<K><V>`, `LLM_FORCE=1`; `flags/<flag>.yml` overlays; hand-written `tabby-<spec>.yml` wins |
| Fair scheduler `sched_proxy.py` | round-robin across sessions + aging: a short turn never waits behind a long one | `LLM_SCHED=0` |
| Single slot (max_batch_size 1) | batch 2 OOMed on images and was slower | - |
| SearXNG (user service, 127.0.0.1:8888) | first web-search backend (Exa fallback) | drop `searxngBaseUrl` |
| Crawl4AI 0.9.5 (user service `crawl4ai.service`, 127.0.0.1:11235, image pinned by digest) | headless Chromium fallback for `fetch_content` when the plain fetch fails (JS-only pages: Reddit, YouTube results); token in `~/.config/crawl4ai/env` (mode 600; without one the server is unreachable), read by pi-web-access via `crawl4aiApiToken`; ~300 MB idle; also `/screenshot` (web-research skill) | `systemctl --user disable --now crawl4ai`, drop `crawl4aiBaseUrl` |

### pi config (`~/.pi/agent`)
| Tweak | What / why | Off |
|---|---|---|
| providers `local-64k`..`local-256k` (16K steps; spawned agents use the same one as you) | compaction reserve 32K (summary point = window − 32K) | `models.json` |
| `shellCommandPrefix` | NO_COLOR, no pagers, no progress bars: less junk in tool output; GIT_EDITOR=true, GIT_SEQUENCE_EDITOR=true, GIT_TERMINAL_PROMPT=0: git never opens an editor or asks for credentials (a bash call would hang) | `settings.json` |
| `web-search.json` | page fetches through curl-impersonate (`fetchContent.curl: curl_chrome146`: connects like Chrome; install.sh drops the key with a note where the command is missing, since a missing command fails every fetch); Crawl4AI fallback (`crawl4aiBaseUrl` + token command, desktop only); npm patch `0003`: HTTP 404/410 are final (no fallback renders the site's not-found page as content); 6K-char page preview (full page saved by web-harness), no images, no source_check tool, fetch modes readable + answer (no raw), answer agent (npm patches `pi-web-access-0.46.0/0001` in `page-query.ts`, tested, and `0002` in `dist/index.js`, the bundle pi actually loads, generated by `gen-dist-patch.mjs`): pages up to `fetch.answerWindowTokens` 4000 are answered in one call; longer ones are saved to `$TMPDIR/pi-web/`, the answer model (the session's own, thinking off) gets an outline + the first 4K and reads on with `find_in_page`/`read_page`. No limits, only nudges (`answerSoftNudgeCalls` 5: a note every 5 calls; `answerHardNudgeCalls` 15: one strong "answer now", a tool call after it returns "not answered"; null = off); stats in the trailer and web-harness's log - before, a big page was one cold request blocking the GPU for everyone; `summaryModel: "current:off"` for `web_search` `workflow: "auto-summary"` (answers from snippets) | delete keys |
| `keybindings.json` | ctrl+backspace also deletes a word (as in Claude Code; needs a terminal that sends it distinctly, see below) | delete the file |
| `defaultThinkingLevel: medium` (= Qwen medium; was `high` = Qwen xhigh until 2026-11-10: thinking was ~55% of generated tokens; `/thinking high` for hard tasks; `general` and `remote` helpers inherit it) | per-request budget via thinking-harness (below) | - |
| `pi-prefix-cache-compaction@0.6.0` (+ 3 patches) | summary served from the prefix cache; our patches: custom instructions, omit harness notes, warm-up runs harness:finalize | packages list |
| `pi-handoff@1.1.9` | `/handoff <task>`: summary into a fresh session | packages list |
| `pi-death-loop-guard@0.1.2` | warn at 3, block at 5 identical calls (tagged by tags-harness) | packages list |
| `pi-interactive-shell` + agent types | spawned helpers: `config/agents/<name>.md` (scout, worker = default, general, answer), Claude-style frontmatter (`name`, `description`, `model`, `effort` incl. `off`, `tools`, `disallowedTools`, `skills`, `isolation`, `maxTurns`) + ours (`modes: spawn, fork`, `spawn: allow/ask`, `nudge`, `systemPrompt: append/replace`, `agentsMd: true/false`); body = role prompt. A lean type (`systemPrompt: replace` and/or `agentsMd: false`, spawn only) gets `--system-prompt <body>` / `--no-context-files` and `PI_AGENT_LEAN=1` (memory and pi-plan add nothing): `answer` starts at ~1.2K prompt tokens vs ~5.6K for a scout. Cards with `modes: side` are in-process side calls (not spawnable, left out of the generated files). `model` is a preset in `config/agents/models.json` (`local`, or a remote one: `glm` (default), `deepseek`, see Remote models; also the limits, the routing block and every spawn/fork text). The thinking cap is global (thinking-harness). Launched by `tools/pi-agent` (`~/bin/pi-agent`, `~/bin/pi-child` = worker; remote presets through `tools/pi-remote`) at the full tier window, `PI_GUARD_NO_ASK=1`. Fresh: the card becomes flags (`--thinking`, `--tools`/`--exclude-tools`, `--skill`, `--append-system-prompt`). **Fork: never touches the prefix**: no flags; header, effort sentence, tools/skills lines, role and task go in the appended message, agents-harness blocks tools outside the card. npm patch 0002 lets any pi-agent key fork. `tools/gen-agents.py` generates `interactive-shell.json`, the pi-guard `spawn:<name>` rules (+ `spawn:default`) and the AGENTS.md type list | - |
| `pi-web-access`, `pi-add-dir`, usage, raw-paste | tools/commands kept after the lazypi trim | packages list |
| `guard` (settings.json) | pi-guard rules: template `extensions/pi-guard/local/guard-config.json` | `/guard disable` |

### Rules (`config/AGENTS.md`, linked as `~/.pi/agent/AGENTS.md`; `claude-local` appends the same file)
Scope/stop rules, read/edit habits (plan in `.agent/plan-<task-name>.md`), memory (`<memory>` is loaded by the harness; one dated
line per fact, detail in `.agent/notes/`), web answer mode, images, and a **Harness notes** section that lists every
`[harness:` note kind so the model treats them as hints, not errors to debug (it may ignore one that clearly doesn't
fit; block, loop and permission notes always apply), and **Spawned agents**: when to delegate (moderate since
2026-11-09: reading through several files/logs/pages you won't need verbatim -> `scout` / `answer`; a known target in
1-3 calls stays in the main session), the brief (guesses marked unverified), and the helper's report (brief claims
checked, first line = the task as understood). Spawned children get a constant preamble from `pi-child`
(`--append-system-prompt`: only the brief, no /spawn, <= 15-line reply).

### Skills (`skills/`)
| Skill | What / why | Off |
|---|---|---|
| `recall` | earlier sessions of this project ("last time", "what did we decide"): `recall.py list / search / show --around` reads only what was said (user, assistant, summaries; never tool output or thinking), current session skipped, output capped at 10K chars; memory lines carry `s:<id>` to jump to the source (test: recall) | delete the dir |
| `web-research` | multi-page web research: search/fetch_content before raw curl, curl always with `-w %{http_code}` (non-2xx = no content), one real parser per page type, MediaWiki tables via the api.php wikitext, page order is the ranking (no `sort \| head`), independent = different origins, change approach after 2 failed sites, block pages = stop, a failed fetch_content is final (no curl); `screenshot.py URL out.png` takes a page screenshot through Crawl4AI (token read by the script, never in the context) for `read`; every line from an observed failure | delete the dir |
| `code-search` | finding code (definition, callers, config key, env var, feature files) without reading whole files: `rg -l` / `find` to narrow, `rg -n -C3` in place, read with offset around the hits, config/env by exact string then where it is read, change angle after 2 empty searches; answer with path:line (the method behind Claude Code's Explore agent). In scout's skills; the main session sees it too | delete the dir |
| `debug` | unknown-cause failures: reproduce first (one command, output saved), locate (traceback visible: read yourself; else a scout with a brief template), at most 3 hypotheses, cheapest check first, confirmed = it predicts the failure, back to locating after 2 refuted; fix the cause, rerun the repro, regression test. Prior art: superpowers systematic-debugging (root cause before fix), Claude Code's Explore for the reading (its own Debugging skill is about Claude Code itself) | delete the dir |
| `verify` | proving a change works: expected behaviour written first, narrowest project checks, then the real entry point by kind (CLI, server via wait-and-watch + curl, TUI via tmux capture-pane, web page screenshot, library via its public API, config via the tool's own check); not as expected = not done; unverified parts named. Prior art: Claude Code's Verify + Run-app examples. On worker/remote-worker cards | delete the dir |
| `wait-and-watch` | waiting longer than ~30 s without blocking the session: interactive_shell monitor (stream / file-watch / poll-diff) or dispatch, in the background, one-shot triggers; exact calls (the tool's compact schema hides fileWatch/poll). The rules keep the short-wait one-liner; loop-guard notes point here | remove from `pi.skills` |

### Extensions (`extensions/`, load order)
Every model-facing note starts with the install-wide tag `[harness:xxxx]` (`~/.pi/agent/harness-tag`); every
firing writes a `harness-log` session entry (never sent to the model; `ext` = the folder name). Ours are named
`<subject>-harness` (what they govern: bash, read, edit, web...), the vendored pi-guard / pi-plan keep their
upstream names. A merged extension keeps its former extensions as parts (`<ext>/<part>.ts`, own off-switch).
Off-switches: `<SUBJECT>[_<PART>]_DISABLE=1`; the pre-2026-11-09 names still work (aliases in `_lib/harness.ts`
`disabled()`; `tools/sessionstats.py` counts old log names under the new ones).

**Acts** = how it acts on the session: *guard* (blocks a call), *arg rewrite* (changes a call's input), *shaping*
(rewrites/cuts a result), *data note* / *advice note* (adds a tagged line with facts / with what to do),
*nudge* (pattern-triggered note), *request rewrite* (changes the provider payload or system prompt), *message
inject* (adds a message), *abort* (stops a reply), *observer* (logs only), *command / tool / UI*.

| Extension | Acts | What / why | Off | Test |
|---|---|---|---|---|
| `memory-harness` | request rewrite, command | `.agent/memory.md` (project) + `~/.pi/agent/memory.md` (shared preferences) loaded into a frozen `<memory>` section (~400-token budget, over it: user notice, nothing deleted) + `<today>` date; `/remember [-g] <fact>`; sets `PI_SESSION_ID` for recall. Loads BEFORE pi-plan (pi-plan forces the prompt rendered at its turn) | `MEMORY_DISABLE` | memory-harness |
| `pi-plan` | guard, message inject, command | plan mode (`/plan`), fixed for pi 1.5. Cache-stable: one constant system-prompt text and the same tool list in every mode; the mode is announced by tagged messages ("plan mode on/off") and enforced in tool_call (read-only tools only, bash only read-only). An approved plan is saved to `.agent/plan-<name>.md` and ticked from `[DONE:n]` markers | remove from manifest | pi-plan |
| `thinking-harness` | request rewrite, abort | **budget** (was thinking-budget): thinking cap per request: 8K first (and after a failed tool), 4K follow-ups; global, also for spawned agent types (they differ by `effort`); tagged budget message. **loop** (was loop-breaker): aborts a reply whose thinking repeats a passage 3x (tells you, not the model) | `THINKING_DISABLE`; parts `THINKING_BUDGET_` / `THINKING_LOOP_DISABLE` (old: `THINK_BUDGET_`, `LOOP_BREAKER_DISABLE`) | thinking-harness.* |
| `compaction-harness` | request rewrite, message inject, command, UI | staged compaction: stub old tool outputs (stage 1, persisted, idle pre-warm), `/compact-stub` = stage 1 on demand (min 2K freed) + pre-warm; with `COMPACT_STUB_THINKING=1` (off by default, to be A/B-tested) a stub batch also empties the thinking of assistant turns older than the newest output it stubs (`thinkingFreed` in the `stub` log); idle summary (stage 2); every compaction (idle, threshold, `/compact [focus]`) gets the extra summary format (<= 1500 tokens, tried-and-failed, verbatim constraints), breaker: every failed compaction logged, after 3 in a row automatic compaction (threshold, overflow, idle) is cancelled for the session with one notice (`/compact` still runs, a success resets); one-time UI notice at 0.6 x summary point suggesting `/handoff` (nothing to the model: the old note acted as an exit cue); announces lost context; after a compaction one tagged message with this session's plan file (the last `.agent/plan*.md` it wrote/edited or pi-plan saved; never another task's) + the files edited this session ("re-read only what the next step needs"). `remote-*` providers get all of it except the idle work and pre-warm (Tabby-only); summary point S = window − 32K for every provider (`COMPACT_HEADROOM`) | `COMPACTION_DISABLE` (old: `COMPACT_MANAGER_DISABLE`) | compaction-harness |
| `toolcall-harness` | message inject | Tabby dropped a cut-off/text tool call: tagged "send it again", max 2 per prompt. A call lost because the reply reached the model's output limit (16,384 tokens) gets a different note: the same call would be cut again, so write the file in parts (skeleton with write, then one section per edit). Logged as `resend` with cause `empty-call` / `text-call` / `cut-at-limit` (sessionstats splits them) | `TOOLCALL_DISABLE` (old: `DROPPED_CALL_DISABLE`) | toolcall-harness |
| `agents-harness` | tool, guard, advice note, message inject, abort, observer | **`delegate({agent, brief, mode?})`** (`delegate.ts`; Claude Code's Agent tool): the model's one call for a helper. With a UI it calls `interactive_shell` itself (spawn + dispatch + background), so the helper is an ordinary interactive-shell session (`/attach`, background list, input from the main session, shell archive) and the main session stays usable; without a UI (`pi -p`: benchmark, scheduled runs) it runs `tools/pi-agent <type> --spawned -p --mode json` as a plain child and returns the final answer as the tool result. A finished helper's report is delivered as one tagged message (`delegate-report`, <= 40 lines, else first part + path): steered in while a run is going, joined to the run the completion notice starts when idle, and starting a run itself if none starts within 3 s (lost notice) - no turn spent reading the report file. Logs `delegate-started` / `-finished` / `-report-sent {via}`; a direct `interactive_shell` spawn still works and is logged `direct-spawn`. Off: `DELEGATE_DISABLE`. Rules for every start of a pi helper (agent types, `config/agents/`; the session's remote preset/window exported for `model: inherit` children): only the type names (raw pi only as `pi-child`); start mode must be in the card's `modes`, no fork in a worktree, `isolation: worktree` enforced; per-location limits from `models.json` (pid files written by `tools/pi-agent`); a "do you really need the full model?" nudge before the first spawn of a `nudge: true` type and a strong STOP note before the first fork per session (remote: its own note); texts from `models.json`. In a spawned child: no spawning; in a fork, tools outside the card are blocked; when its first run settles it writes `.agent/reports/<session>.md`, exits, and prints the path + report start for the completion notice; logs its first request (warm/cold fork); turn cap (`maxTurns` on the card, else `turns.default` 100 in `models.json`; scout 30, answer 8, remote-worker 150): a warn note min(5, cap/3) turns before, tool calls blocked at the cap, aborted 2 turns later, the report marked as stopped | `AGENTS_DISABLE` (old: `SPAWN_GUARD_DISABLE`); `DELEGATE_DISABLE` | agents-harness, agents-harness.delegate |
| `edit-harness` | guard, data note | **path** (was path-guard): first write/edit outside the project blocked with a hint (catches mangled paths), repeat passes. **write** (was write-guard): full write over an existing file the model hasn't read (or whose read was compacted away), or of more than 200 lines: blocked once per path (use edit), the repeat passes. **hint** (was edit-hint): failed edit: closest lines with numbers (no close match: copy 1-3 unique lines from a fresh read). **syntax** (was syntax-check): after edit/write: Python/JS/sh/JSON parse errors (not JSONC), max 3x | `EDIT_DISABLE`; parts `EDIT_PATH_` / `EDIT_WRITE_` / `EDIT_HINT_` / `EDIT_SYNTAX_DISABLE` (old: `PATH_GUARD_`, `WRITE_GUARD_`, `SYNTAX_CHECK_DISABLE`) | edit-harness.* |
| `read-harness` | guard, arg rewrite, advice note, data note | **guard** (was context-guard; local copy of pi-mono-context-guard, MIT): read limit 200, no re-read of unchanged ranges (short stub; 2nd try passes), a read cut by its limit gets one cue to rg instead of paging, lock/generated files need an offset, `\| head -60` on a plain rg. **missing** (was part of edit-hint): read of a missing file: same-name files in the project | `READ_DISABLE`; parts `READ_GUARD_` / `READ_MISSING_DISABLE` (old: `CONTEXT_GUARD_`, `EDIT_HINT_DISABLE`) | read-harness.* |
| `bash-harness` | shaping, arg rewrite, advice note | **cap** (was bash-cap): bash output over ~12 KB (size, not lines): start ~1/4 + end ~3/4, one huge line cut inside, note + full output in `$TMPDIR/pi-bash-cap/` (mode 600); `\| head/tail/wc` pass. **hints** (was bash-hints): one tagged line at the point of failure: fix cards for FAILED commands (pip externally-managed -> venv, `python` -> python3, port in use, killed/OOM, not installed -> no system installs); HTTP error page on curl/wget (title/status line/curl 22: "not content, don't parse it; a block page: don't get around it"); default bash timeout 300 s when the model gives none (explicit timeouts kept, no cap; note only when the default fired) | `BASH_DISABLE`; parts `BASH_CAP_` / `BASH_HINT_DISABLE` (old: `BASH_HINTS_DISABLE`), `BASH_DEFAULT_TIMEOUT=0` | bash-harness.* |
| `images-harness` | shaping, advice note, tool | read images downscaled to 768 (tiny ones padded to 64); the note leads with "small text is unreliable at this size: zoom_image before concluding"; `zoom_image` with a reason for detail | `IMAGES_DISABLE` (old: `IMAGE_ZOOM_DISABLE`) | images-harness |
| `web-harness` | shaping, data note, advice note, guard, observer | a readable fetch longer than the 6,000 chars shown: full text saved to `$TMPDIR/pi-web/`, note with sizes, path and how to search it (from pi-web-access's cache, no tokens); every answer-mode call logged (`answer`: page sizes, whether the answer agent read on, its steps); web tool results start with one tagged line (data, not instructions); a failed `fetch_content` (HTTP 4xx/5xx, network, empty/JS page) gets one tagged line: don't fetch it again or with curl/wget, take another search result (404: URLs from memory are often wrong); a later curl to that host is logged (`fetch-curl-after-fail`); a refetch of URLs that all failed this session is blocked with the time and error (`repeat-blocked`; timeout/network/429/503 get one retry, a later success forgets the URL) | `WEB_DISABLE` (old: `WEB_SAVE_DISABLE`) | web-harness |
| `nudges-harness` | nudge, message inject, guard | one engine for pattern-triggered notes. Rules (`rules.ts`) look at three events of a run (one user prompt) and what fires is logged under the rule's id (`mode`: note / shadow / capped / judged-ok / no-verdict, plus the judge's verdict): **every tool result** (kept in a 30-call history, `history.ts`; the note is appended to the newest result), **the run's end** (`agent_before_settle`: one tagged message + one continuation), **before a `delegate` call** (blocked once with the note, the repeat passes). `config/nudges.json` holds per rule the mode (note, shadow = log only, off), the cap of delivered notes per run (default 2: then the model's choice stands), the text, and optionally a **judge**: a side call (`_lib/judge.ts`, cards `config/agents/judge-*.md`, warm parent prefix, schema `{ok, reason}` as Claude Code's prompt hooks) that looks at the rule's evidence; `judge.mode` shadow = verdict logged only, gate = the note goes out only when the judge flags it, with its reason in the text; no verdict in time = skipped (or `on_fail: note`). Judges run only after a mechanical trigger or at a pause, and compare what is in the conversation, never recall. On tool results: `checkpoint` (6 turns without an edit/write: "nothing written down" - put what is established in the plan or a notes file under `.agent/tmp/`, then continue; in the main session also: delegate more reading to a scout), `git-streak` (8 git inspections in a row), `no-tests` ("no tests ran" is never a pass), `verified` (the same passing check again with no edit since: report now); in shadow, each with `judge-stuck` annotating: `cycle` (the same 2-5 calls with the same results three times over; Gemini CLI / Qwen Code / OpenHands), `repeat` (the same call and result 4 times in a run, not back to back; back to back is pi-death-loop-guard's), `same-error` (3 different calls ending in the same error, quoted; guard blocks don't count); in shadow: `batch` (3 turns in a row with one lookup each and a 4th starting with one). At the run's end: `unchecked-edit` (files edited after the last passing check: run it again or say it is unchecked; Claude Code's Stop hooks), in shadow `ungrounded-claim` (sources were read and the answer has names/numbers: `judge-grounding` lists the claims no tool result supports). Before a delegate call, in shadow: `brief-check` (`judge-brief`: the user's own words for the subject, no guess stated as fact). Judges live: 13 of 13 constructed cases right at 0.2-1.1 s (`test/bench/judges.py`). Counters start over at every user prompt and after a summary | `NUDGES_DISABLE`; per rule `mode: off` in `config/nudges.json` | nudges-harness |
| `commands-harness` | command, message inject | user commands, 0 always-on tokens: `/review [focus]` (uncommitted diff + untracked files pre-loaded, findings as `file:line - what breaks + trigger` or `(none)`, read-only), `/commit [hint]` (status/diff/log + recipe: named files, Conventional Commit, never push/--no-verify), `/done-when <cmd>\|off` (check runs before the agent stops; failure sends it back with the output tail, max 3 rounds per prompt; Claude Code's Stop-hook idea), `/memory-init` (<= 10 checked facts into `.agent/memory.md`) | `COMMANDS_DISABLE` (old: `CODING_DISABLE`) | commands-harness |
| `pi-guard` | guard, UI | permission prompts: allow / session / this project / everywhere; denies for secrets; children never ask but inherit the parent's session approvals (patch 0011, `pi-guard:inherited-allow`) | `/guard disable` | pi-guard |
| `tags-harness` | shaping, request rewrite, advice note | foreign `[harness:..]` tokens -> `[quoted-harness:..]`; tags pi-guard / loop-guard blocks with a hint | `TAGS_DISABLE` (old: `HARNESS_GUARD_DISABLE`) | tags-harness |
| `shell-archive-harness` | observer | pi-interactive-shell deletes its saved session output after 24 h: each new `session-*`/`snapshot-*` log is copied gzipped (mode 600) to `~/.pi/agent/shell-logs/<date>/` listed in `~/.pi/agent/shell-logs/index.jsonl` (shell id, pi session when known) and logged in the pi session that ran the shell; 30 days / 500 MB, oldest first | `SHELL_ARCHIVE_DISABLE` | shell-archive-harness |
| `remote-harness` | request rewrite, observer | remote models (OpenRouter): every request bound for openrouter.ai gets the `routing` block from `config/agents/models.json` (ZDR endpoints only, no data collection, fp8 or better; `zdr`/`data_collection` always forced) whatever the provider config says; a non-`remote-*` provider on openrouter.ai is logged + shown to you; every remote reply logged (`call`: tokens + billed cost). Second layer: the OpenRouter workspace guardrail | `REMOTE_DISABLE` (old: `REMOTE_GUARD_DISABLE`) | remote-harness |
| `perf-harness` | observer | (was cache-harness) **cache**: logs every prefix-cache break (expected = stub/compaction, else UNEXPECTED). **turns**: one `turn` log per model turn (input, cached, output and thinking tokens, duration, time to the first token = queue + prompt processing, tool calls and their run time, biggest tool-call argument, stop reason) for `sessionstats.py --perf`; not counted under "what fired" | `PERF_DISABLE`; parts `PERF_CACHE_` (old: `CACHE_`, `PREFIX_AUDIT_DISABLE`) / `PERF_TURNS_DISABLE` | perf-harness.* |
| `recap-harness` | UI | "while you were away" line (Claude Code's away summary, its 3 min default): 3 min after the last run ended, with pi idle, a parent-mode side call (card `config/agents/recap.md`; the cached prefix + one question, ~60 output tokens, JSON schema) writes 1-2 sentences (goal, where things stand, next step); a dim widget above the editor, never sent to the model, gone when the next run starts. Skipped: < 3 user messages, < 2 since the last recap, a draft in the editor, spawned helpers running, a cancelled run, not local; never in children. No focus check, no how-to-disable note (user choice) | `RECAP_DISABLE`, `RECAP_IDLE_MS` | recap-harness |
| `skills-harness` | observer, message inject | (listed last: it captures the final request for side calls) skill-load counter (`load`: model read/bash of a SKILL.md, user `/skill:`; `load-unlisted`: the model read a skill not in this session's prompt list - hidden with `disable-model-invocation` or not given to the agent; never blocked); router: on each user prompt in the main session, a **side call** in parent mode (`_lib/side-call.ts`, card `config/agents/router.md` (was skill-judge), `modes: side`, `systemPrompt: append`: the session's last request + one question, so it sees the conversation and doesn't route follow-ups as research; warm ~0.3-0.5 s; lean on the first message; output constrained by a JSON schema (real skill names, scout/answer/none); never skipped when the GPU is busy: "Judging…" + the message preview show in pi's working indicator while it waits, 90 s timeout) picks the one skill to read (or none) and whether to delegate (`scout`/`answer`/`none`), logged as `verdict {skill, delegate}`. Skill: `SKILL_JUDGE_MODE=shadow` (default): logged only (`verdict-followed`/`verdict-missed`); `hint`: a tagged message with the skill's path; `off`: no router call. Delegate: `ROUTER_DELEGATE_MODE=hint` (default): a scout/answer verdict adds one tagged line ("strongly consider a scout, so the reading stays out of your context; lookups that look like 1-2 calls often grow"), without the skill part (the helper has its own skills); none in plan mode (spawning is blocked there; read from pi-plan's mode logs); a run that got it or spawned logs `verdict-delegated`, not a skill miss; `shadow`: logged only. `route {said, did}` at the run's end (did = the spawns the model started). Side calls: `systemPrompt: replace` = card prompt + input; `append` = the session's last final request + one question (warm prefix); thinking off, `maxTokens` cap, JSON answer, local only, each logged as `side-call:call` with tokens and cached tokens | `SKILLS_DISABLE` (old: `SKILL_JUDGE_DISABLE`), `SKILL_JUDGE_MODE=off` | skills-harness |

Cross-cutting, `test/unit/invariants.test.mjs`: the stack loads together; payload rewrites are deterministic and
append-only; every extension logs; every extension has a row above; every off-switch and old alias works.

### Conventions (how new tweaks are added)
- **Prior art first**: before building a mechanism, check how Claude Code (prompt clone in
  `~/models/downloads/2026-11-05-claude-code-system-prompts`), Qwen Code / Gemini CLI (Qwen is trained on their
  conventions) and existing pi packages (`npm search pi-coding-agent <topic>`) do it; borrow, and say from where.
  Third-party code is reviewed before it is installed.
- **Pick the cheapest form that works**, in this order: a harness mechanism (tool shape, limit, guard) > a note at
  the moment it matters > a user command (0 tokens until typed) > a model-invoked skill (description <= ~35 tokens;
  the body loads on demand) > a rule line in AGENTS.md (always on, every request).
- **Notes**: tagged `[harness:xxxx]`, appended to the newest tool result or sent as a message (never a mid-session
  system-prompt change: prefix cache, and the Qwen template allows a system message only at the start). Each says
  what happened and one next move. No exit cues ("report", "handoff", "fresh session") unless it really means
  stop; no "try another way" after a block (say "don't retry or get the same result another way").
- **Skills** (`skills/<name>/SKILL.md`; pi's own docs/skills.md covers the format): the description is trigger
  phrases, <= ~35 tokens (always in the prompt); the body <= ~40 lines with exact calls to copy; scripts sit next to
  SKILL.md, run as `python3 -I <skill dir>/x.py`, read-only where possible, output capped under bash-harness's 12 KB;
  "never" lines only for failures actually seen. The invariant test checks name = folder and description length.
- **Detectors**: mechanical signatures with near-zero false positives; every one has a `*_DISABLE` env and a
  harness-log kind (`tools/sessionstats.py` counts them; `--tokens` lists never-fired extensions).
- **Permissions**: new allow/ask rows come from `sessionstats --propose-allow` data; edit patterns yourself (no
  approval-guessing patches in vendored pi-guard).
- **Always-on budget**: first-request prefix ~7.7K tokens (2026-11-05, `--tokens`): rules 1.7K, skills 0.7K, pi
  sections ~1.2K, tool schemas 4.0K (interactive_shell 1.5K); pi-plan's constant text ~0.35K since 2026-11-08 (+0.27K). Memory adds up to ~400 when its files exist.
- **Backlog**: `BACKLOG.md` is the one live list (next / waiting with triggers / rejected / done).
- **Improving from sessions**: the runbook and failure-mode catalog are in `docs/improvement-loop.md`.
- **Evidence**: items waiting for evidence are in `~/models/plans/cc-steering-backlog-2026-11-05.md` (section 4, each
  with a countable trigger); re-score with `~/Documents/local_llm/.claude/workflows/pi-steering-review.js` after ~10 real sessions.

## Use
```sh
./install.sh                          # settings, models, rules link, harness tag, npm patches (backup first)
./sync.sh && git diff                 # desktop: settings changed through pi -> repo, secret scan
npm test                              # unit tests (also the pre-commit hook: git config core.hooksPath .githooks)
python3 test/integration/exttest.py   # live model, ~2 min (server must run); slow ones by name: ... background_monitor
python3 test/bench/run.py base --repeats 3                      # harness benchmark, ~15 min per repeat; then: --env X_DISABLE=1 arm, --report
python3 test/bench/judges.py                                     # the three judges on constructed cases (verdict vs expected, seconds)
python3 tools/sessionstats.py --since 2026-11-05                # what fired in real sessions, skills loaded, how runs end
python3 tools/sessionstats.py --cache                           # prefix-cache misses per request, by cause
python3 tools/sessionstats.py --details perf-harness:cache-break # cache breaks; also pi-guard, tool-error, <ext>
python3 tools/sessionstats.py --perf                            # where the time goes: split, depth, slow turns, thinking share, batching
python3 tools/sessionstats.py --tokens                          # prefix per section/tool, tool-result + note share, never-fired
python3 tools/sessionstats.py --propose-allow                   # candidate pi-guard allow rows from your approvals
extensions/pi-guard/local/rebuild.sh  # vendored pi-guard == pristine + patches?
npm-patches/pi-prefix-cache-compaction-0.6.0/apply.sh           # installed package == pristine + patches?
npm-patches/pi-interactive-shell-0.18.0/apply.sh                # (spawn.agent description: our agent types only)
```
Commits: Conventional Commits (`feat(scope): ...`, `fix(...)`, `test`, `docs`, `chore`), one logical change each,
test and fix together. Nothing is pushed; other machines pull from the desktop over SSH.
