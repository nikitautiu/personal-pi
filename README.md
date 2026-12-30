# pi-config: the local-Qwen pi setup (overview, start here)

Everything that makes the [pi](https://pi.dev) coding agent work well with the local Qwen3.8-27B on the desktop's
RTX 3090, in one repo: the harness extensions, skills, rules, pi settings, patches for npm packages, tests, and a
snapshot of the desktop server config. Goals: good daily experience, small context, a stable prompt-prefix cache
(requests should only ever *append*), and an audit trail (every harness action is logged).
History and rejected ideas: `docs/history/` (old plans, research, handoffs; `tweaks-backlog.md`). Server details:
`hosts/llm/README-server.md`. Research reports: `docs/research/` (latest: [sensible blogs on coding agents and evals](docs/research/2026-12-24-agent-blog-sources.md)).

Spec (what this project is and isn't, the installer contract, secrets, principles): `docs/spec.md`.

## Install (any machine)
```sh
git clone git@github.com:nikitautiu/personal-pi.git ~/Documents/local_llm/pi-config   # or anywhere
cd ~/Documents/local_llm/pi-config
./install.sh --config machines/deck.env --yes      # or flags / env vars: ./install.sh --help
git pull && ./install.sh --config machines/deck.env  # update later
pi-personal                                         # start pi (default model from the config; /model switches)
```
The installer knows no machines and installs only pi. Its inputs are endpoints and files: a Tabby URL + key file, an
OpenRouter key file, a Featherless key file, a web search (SearXNG) URL, a Crawl4AI URL + token file, the default
model; as flags, environment variables or a `--config` file (in that order). `machines/*.env` are example configs
(desktop, Deck); with no input at all you get pi on OpenRouter if `~/.config/pi/openrouter.key` exists, plus the
Featherless models if `~/.config/pi/featherless.key` exists. It renders `settings.json`, `models.json` (the `tabby`,
`featherless` and/or `remote-*` OpenRouter providers), `web-search.json` (SSRF allowance =
the resolved addresses of non-loopback web hosts); links `~/.pi/agent/AGENTS.md` ->
`config/AGENTS.md` and `pi-personal` into `~/.local/bin`; installs the pinned packages and
the npm patches (`tools/render-config.py` renders, `install.sh` applies; backups in `~/.pi/agent/backup-<time>`, last 5).
Approvals saved through pi-guard ("always allow") are never dropped: the installer stops and asks for `./sync.sh` first.

Host roles have their own installers, run by hand where a machine serves something (the desktop):

| Role | Installer | What |
|---|---|---|
| llm-host | `hosts/llm/install.sh [--config F] [--listen "ADDR ..."]` | Tabby tiers + fair scheduler on port 8183 of 127.0.0.1 and the listen addresses, systemd unit; never started by the installer (`hosts/llm/README-server.md`) |
| web-host | `hosts/web/install.sh [--config F] [--listen "ADDR ..."] [--searxng-idle T] [--crawl4ai-idle T] searxng crawl4ai` | only the services named; each started by the first request, stopped after its idle time (10m default, or `never`) |

`LLM_LISTEN`, `WEB_LISTEN`, `SEARXNG_IDLE`, `CRAWL4AI_IDLE` can come from the same config file; 0.0.0.0 is refused
(list the addresses). `test/unit/hosts.test.mjs` checks both installers hermetically.

Secrets (one place each, never in the repo, mode 600; key files hold the bare key or `api_key: <key>`):

| Secret | Where |
|---|---|
| OpenRouter key | `~/.config/pi/openrouter.key` (tested by the installer) |
| Featherless key | `~/.config/pi/featherless.key` (tested by the installer) |
| Tabby key | the machine running Tabby: its `~/.config/llm-serve/api_tokens.yml` (no copy); others `~/.config/pi/tabby.key` |
| Crawl4AI token | web host `~/.config/crawl4ai/env` (made by `hosts/web/install.sh`); other machines `~/.config/pi/crawl4ai.token` |
| SearXNG secret | web host `~/.config/searxng/settings.yml` (made by `hosts/web/install.sh`) |

Drift: `./install.sh --config FILE --check` renders, compares with this machine (config files, links, pi version,
package pins, npm patches, unsynced approvals) and changes nothing; exit 1 = drift. `test/unit/install.test.mjs`
checks the contract hermetically (temp HOME, only tools SteamOS ships). The pre-commit hook runs the unit tests and
`tools/secret-scan.sh` (key-like strings and the actual key values of this machine).

Versions are pinned (a test checks it): pi in `config/pi-version` (`install.sh` switches to it with
`tools/pi-pin.sh`, the older release stays for rollback), every npm package as `npm:name@x.y.z` in
`config/settings.json`, container images by digest. To move a version: change the pin, run the tests and a real
session, commit, rerun `install.sh` per machine. After changing settings through pi: `./sync.sh && git diff`, commit.

SteamOS: everything lands in `$HOME`; `images-harness` needs ImageMagick (`magick`, e.g. the AppImage in
`~/.local/bin`), else image reads are replaced by a note.

### Models
| Provider | Endpoint | Context | Compacts at |
|---|---|---|---|
| `tabby` (one model, `qwen3.8-27b`) | `TABBY_URL`: this machine or another (`llm-serve@<model>-<ctx>k` on the desktop) | the server's, read by `tabby-harness` | window − 32K |
| `remote-zdr` (`tools/gen-remote-providers.py`) | OpenRouter, ZDR only | per-model preset `contextWindow` (400K–1M) | window − 32K |
| `opencode-go` (`tools/gen-remote-providers.py` modelOverrides on pi's built-in catalog) | OpenCode Go subscription | per-model preset `contextWindow` (400K–1M) | window − 32K |
| `featherless` (three opt-in models) | Featherless PAYG | 32,768 | not managed |

Context windows are configured per model: `contextWindow` in a `config/agents/models.json` preset is the effective
window (for `remote-*` entries directly, for `opencode-go` via `modelOverrides`; the `local` preset may carry an
optional cap applied as `min(server max_seq_len, cap)` by `tabby-harness`). Compaction: `compaction.reserveTokens`
32,768 for every model (pi compacts at window − reserveTokens; compaction-harness scales from the same window), or
per model via `compaction.modelOverrides` in `settings.json`. Switch models with `/model` or Ctrl+P; the default
comes from the install config (`DEFAULT_MODEL`: `local` = Tabby, `deepseek`, `deepseek-1214`, `deepseek-1017`, `glm`, `glm-flash`, `kimi`, `mistral-flash`, `mistral-nano`, `deepseek-go`, `deepseek-go-fast`, `deepseek-go-pro`, `glm-go`, `glm-go-flash`, `kimi-go`, `kimi-go-fast`, `kimi-go-flash`; `deepseek` is an alias of `deepseek-1214`). Desktop server:
`systemctl --user start llm-serve@<model>-<ctx>k` (model `swift` or `swiftheretic`, ctx 64..256 in 16K steps);
pi never starts it, and shows "Tabby not reachable at <URL>" while it is down.

OpenRouter: DeepSeek V4.1 Flash 1214 (text+image; the default, also reachable as the `deepseek` alias), DeepSeek
V4.1 Flash 1017 (kept as `deepseek-1017`),
GLM-5.4 (text+image, 1M window), GLM-5.3 Flash (text+image; the cheap tier), Kimi K3.1 Pro (text+image, 1M
window), Mistral 5 Flash and Mistral 5 Nano (both
text+image, 1M window, reasoning mandatory), all on `remote-zdr`, with the same rules, extensions and compaction
point as Tabby. DeepSeek's presets carry the model card's recommended sampling (`temperature` 1.0, `top_p` 1.0,
`maxTokens` 262144) and `thinkingLevelMap` maps `off` to `none`, `minimal`/`low` to `low`, `medium`/`high`/`xhigh`
to `high`, and `max` to `max`. GLM-5.3 Flash is served mostly at fp4/nvfp4: its preset carries its own `routing.quantizations`
(fp8 down to nvfp4), which `remote-harness` applies to that model only — ZDR is not relaxed. Mistral 5 Flash/Nano
are served only by Mistral's ZDR endpoint at quantization `unknown`, so their presets add `unknown` to
`routing.quantizations`. Their reasoning efforts are `low`/`high`/`max` (default `high`); `thinkingLevelMap` sends
pi's off/minimal/low as `low`, medium/high as `high`, xhigh/max as `max`. Mistral recommends `temperature=1.0`,
`top_p=1.0`, `min_p=0.005`: the presets send all three explicitly (OpenRouter omits absent sampling params rather
than injecting defaults, and forwards explicit ones to Mistral).
The key belongs to
the OpenRouter workspace whose guardrail enforces ZDR + the model allowlist + a budget (no EU-only: needs a Business
plan). Privacy in three layers: that guardrail, `compat.openRouterRouting` on the providers, and `remote-harness`
forcing the same block on anything bound for openrouter.ai. pi-guard asks before a session's first prompt to
OpenRouter and before an OpenRouter helper is spawned from a session that isn't on OpenRouter. Cost: pi's footer and
`/session`; `sessionstats.py` sums the `remote-harness:call` entries per model. Helpers: any agent type runs on a
remote preset with `subagent({ agent, task, model: "deepseek" | "deepseek-1214" | "deepseek-1017" | "glm" | "glm-flash" | "kimi" | "mistral-flash" | "mistral-nano" | "deepseek-go" | "deepseek-go-fast" | "deepseek-go-pro" | "glm-go" | "glm-go-flash" | "kimi-go" | "kimi-go-fast" | "kimi-go-flash" })` (`answer` is left out with `remote: false`);
a `model: inherit` type follows the parent session's model (pi-subagents). Presets, limits and the routing block: `config/agents/models.json`.
Add a model: a preset there, then `tools/gen-remote-providers.py && ./install.sh ...`. `cacheWarming` is off.
Thinking cap (Tabby only): `/think-cap off|on`.

OpenCode Go: presets on provider `opencode-go` (pi's built-in catalog; `tools/gen-remote-providers.py` emits
`modelOverrides` from the presets). Full vs fast/flash variants are separate presets with distinct labels and costs:
`deepseek-go` (DeepSeek V4.1 Flash 1214, flash tier; default on a Go session), `deepseek-go-fast` (Flash 1214 Fast),
`deepseek-go-pro` (V4 Pro, full), `glm-go` (GLM-5.4, full), `glm-go-flash` (GLM-5.3 Flash), `kimi-go` (Kimi K3.1 Pro,
full), `kimi-go-fast` (Kimi K3.1 Pro Fast), `kimi-go-flash` (Kimi K3.2 Flash). Key: `~/.config/pi/opencode.key`
(mode 600) via `OPENCODE_KEY_FILE` / `--opencode-key-file`; when that file is missing the provider entry is left out
and `/login opencode-go` (auth.json) still works. Compaction, side calls and preset routing (`presetOf`) handle
`opencode-go` sessions; pi-guard asks the same `remote_model` approval. Helpers:
`agentOverridesByProvider["opencode-go"]` defaults `scout`/`worker`/`answer` to `deepseek-v4.1-flash`.

Featherless: `huihui-ai/Huihui-Qwen3.5-4B-abliterated` (cheap drafts, $0.40/$0.80 per M input/output, $0.08 cached
input) and `huihui-ai/Huihui-Qwen3.5-27B-abliterated` (stronger prompt writing, $0.30/$2.40; no discounted cached
rate listed, so the estimate uses standard input for cacheRead). Both are warm, Apache-2.0, 32K context, text+image
input and text output; reasoning is disabled in the config. They are standalone `/model` choices. Side calls, compaction and `delegate.model` routing remain
Tabby/OpenRouter-only. pi-guard applies the same `remote_model` first-prompt approval as OpenRouter. Featherless says
prompts/completions are not stored, but its privacy policy permits usage-metadata and sampler-setting retention;
PAYG is the documented agent-workload plan.

## Layout
| Path | What |
|---|---|
| `package.json` | pi package manifest: `pi.extensions` = extensions **in load order** (pi doesn't sort), `pi.skills`. `npm test` |
| `extensions/<name>/` | one extension per dir (table below); `extensions/_lib/harness.ts`: shared tag/log/path helpers; `_lib/transcript.ts`: the session as user messages + tool calls only (what pi-guard's auto-mode check reads) |
| `extensions/pi-guard/` | vendored pi-guard 1.6.0 + `local/` (pristine tarball, 20 patches, `rebuild.sh`, config template, cases) |
| `skills/<name>/SKILL.md` | pi skills (pi lists name + description; the model reads the file when needed) |
| `prompts/<name>.md` | pi prompt templates: `/name [args]` expands the file into your message |
| `npm-patches/<pkg>/` | patches for npm packages pi installs itself (pristine tarball, patches, `apply.sh`) |
| `config/` | `settings.json` template, `models.json.template`, `AGENTS.md` (the common rules), `model-prompts/` (per-preset `<model-prompt>` files), `hooks.json` (the mode of each hook, per model), web-search / compaction json |
| `hosts/llm/` | the desktop's LLM server, linked into place by `hosts/llm/install.sh` (role llm-host): llm-serve tiers, systemd unit, `helpers/` (scheduler, warm-up); `README-server.md` (the server: benchmarks, tiers, rationale), `llm-serve-tiers.md`, `exotic-gpu-notes.md` |
| `hosts/web/` | SearXNG + Crawl4AI: podman quadlets started by the first request (`hosts/web/install.sh`) |
| `docs/` | `improvement-loop.md`, `postmortem-prompt.md`; `history/` = old plans, research, brainstorms and harness handoffs (not kept current; the newest `harness-handoff-*.md` feeds the post-mortem); `research/` = research reports |
| `test/unit/` | unit tests (mock pi, no model, ~3 s): `npm test`; run by the pre-commit hook |
| `test/integration/exttest.py` | one `pi -p` run per extension against the **live** model (desktop, server running) |
| `test/bench/run.py` | harness benchmark against the live model: 8 small tasks (bug fix, feature, batched reads, a command that cannot succeed, a long hand-written file, a reading question, an 8-question session, a multi-hop question over a non-code document archive) x repeats; `--tasks web` = five web-research questions taken from real sessions (JoJo episodes per part, the pope, Zazu's voice actors, obelisks in biology, bison in Romania; needs the network, checks look for facts that don't change), `--tasks hard` = five harder ones, not in the default set: `multifile` (a new nudge rule in a copy of this repo at a pinned commit: 5 files, checked by a held-out test plus the repo's own `npm test`, SWE-bench style), `misleading` (failing tests whose traceback points at the wrong file; a held-out check on other settings files fails a fix at the symptom), `conflict` (the document archive plus four papers that disagree on an amount and two dates), `trap-product` (a flag of a tool that does not exist) and `trap-harness` (why pi still shows "Working"): the last two pass when the model looks it up or says it does not know. Held-out checks live in `test/bench/hidden/`, never in a work dir while the model runs. Per label + env arm; pass, a content `score` 0-1 (held-out points, and a rubric from `rubrics.json` graded by one side call to the local model that is given the expected points), wall and model time, turns, output and thinking tokens, batching, `grounding` (judge flags / notes sent / checked after a note / hedged after a note), what fired; `--report` compares labels. Results in `test/bench/results/pibench.jsonl` |
| `tools/` | `sessionstats.py` (what fired, cache breaks, guard decisions, errors by last line, how runs end + length stops, `--cache` misses by cause, `--perf` time per turn, `--tokens`, `--propose-allow`; delegation: spawn runs by type, reading-tool output kept in the main context per run, router said -> did), `secret-scan.sh` |
| `install.sh` / `sync.sh` | repo -> machine (`tools/render-config.py` renders, `tools/keyfile` reads keys) / settings changed in pi -> repo |
| `machines/` | example install configs (desktop, Deck), no secrets |
| `tools/pi-personal` | start pi (no pi.dev requests, no telemetry) |
| `tools/gen-remote-providers.py`, `tools/gen-agents.py` | the OpenRouter providers from the presets / spawn config, guard rules and AGENTS.md type list from `config/agents/` |

## Every active tweak
Off = how to switch it off. Tests: listed in each `extensions/<name>/README.md`.

### Server (desktop, `~/.config/llm-serve`, `~/bin/llm-serve.sh`)
| Tweak | What / why | Off |
|---|---|---|
| Dynamic tiers `llm-serve@<model>-<ctx>k[-flag]` | one template unit, `llm-serve-plan.py` builds the Tabby config from `tabby-base.yml`: DFlash2 drafter (+17-33% decode vs MTP), best cache of 8,8 > 8,6 > 8,4 > 6,4 > 4,4 that fits at a 1.25 GB desktop (128K -> 8,6, 144K -> 8,4, 160K -> 6,4, 176K+ -> 4,4); memory model fitted to 22 load tests; refuses if it won't fit now | `-mtp`, `-kv<K><V>`, `LLM_FORCE=1`; `flags/<flag>.yml` overlays; hand-written `tabby-<spec>.yml` wins |
| Fair scheduler `sched_proxy.py` | round-robin across sessions + aging: a short turn never waits behind a long one | `LLM_SCHED=0` |
| Single slot (max_batch_size 1) | batch 2 OOMed on images and was slower | - |
| SearXNG (127.0.0.1:18731, started on first use: `hosts/web/`) | first web-search backend (Exa fallback) | `systemctl --user disable --now searxng.socket`, drop `searxngBaseUrl` |
| Crawl4AI 0.9.5 (127.0.0.1:11235, started on first use: `hosts/web/`, image pinned by digest) | headless Chromium fallback for `fetch_content` when the plain fetch fails (JS-only pages: Reddit, YouTube results); token in `~/.config/crawl4ai/env` (mode 600; without one the server is unreachable), read by pi-web-access via `crawl4aiApiToken`; ~300 MB idle; also `/screenshot` (web-research skill) | `systemctl --user disable --now crawl4ai.socket`, drop `crawl4aiBaseUrl` |

### pi config (`~/.pi/agent`)
| Tweak | What / why | Off |
|---|---|---|
| provider `tabby` (window from the server, `tabby-harness`) + `remote-*` | compaction reserve 32K for every model (summary point = window − 32K) | `settings.json` |
| `shellCommandPrefix` | NO_COLOR, no pagers, no progress bars: less junk in tool output; GIT_EDITOR=true, GIT_SEQUENCE_EDITOR=true, GIT_TERMINAL_PROMPT=0: git never opens an editor or asks for credentials (a bash call would hang) | `settings.json` |
| `web-search.json` | page fetches through curl-impersonate (`fetchContent.curl: curl_chrome146`: connects like Chrome; install.sh drops the key with a note where the command is missing, since a missing command fails every fetch); Crawl4AI fallback (`crawl4aiBaseUrl` + token command, desktop only); npm patch `0003`: HTTP 404/410 are final (no fallback renders the site's not-found page as content); 6K-char page preview (full page saved by web-harness), no images, no source_check tool, fetch modes readable + answer (no raw), answer agent (npm patches `pi-web-access-0.46.0/0001` in `page-query.ts`, tested, and `0002` in `dist/index.js`, the bundle pi actually loads, generated by `gen-dist-patch.mjs`): pages up to `fetch.answerWindowTokens` 4000 are answered in one call; longer ones are saved to `$TMPDIR/pi-web/`, the answer model (the session's own, thinking off) gets an outline + the first 4K and reads on with `find_in_page`/`read_page`. No limits, only nudges (`answerSoftNudgeCalls` 5: a note every 5 calls; `answerHardNudgeCalls` 15: one strong "answer now", a tool call after it returns "not answered"; null = off); stats in the trailer and web-harness's log - before, a big page was one cold request blocking the GPU for everyone; `summaryModel: "current:off"` for `web_search` `workflow: "auto-summary"` (answers from snippets) | delete keys |
| `keybindings.json` | ctrl+backspace also deletes a word (as in Claude Code; needs a terminal that sends it distinctly, see below) | delete the file |
| `defaultThinkingLevel: medium` (= Qwen medium; was `high` = Qwen xhigh until 2026-11-10: thinking was ~55% of generated tokens; `/thinking high` for hard tasks; `general` helpers inherit it); `modelThinkingLevels` sets DeepSeek V4.1 Flash 1214 (`remote-zdr/deepseek/deepseek-v4.1-flash-1214`) to `high` at startup and on model switch | per-request budget via thinking-harness (below) | - |
| `pi-prefix-cache-compaction@0.6.0` (+ 3 patches) | summary served from the prefix cache; our patches: custom instructions, omit harness notes, warm-up runs harness:finalize | packages list |
| `pi-handoff@1.1.9` | `/handoff <task>`: summary into a fresh session | packages list |
| `pi-death-loop-guard@0.1.2` | warn at 3, block at 5 identical calls (tagged by tags-harness) | packages list |
| `pi-subagents` + agent types | spawned helpers: `config/agents/<name>.md` (scout, worker = default, general, answer), generated into `subagents/<name>.md` for pi-subagents (`tools/gen-agents.py`), Claude-style frontmatter (`name`, `description`, `model`, `effort` incl. `off`, `tools`, `disallowedTools`, `skills`, `isolation`, `maxTurns`) + ours (`modes: spawn, fork`, `spawn: allow/ask`, `nudge`, `systemPrompt: append/replace`, `agentsMd: true/false`, `remote: true/false`, `remoteModel: <preset>|inherit` = the model under a remote parent session (absent = `model`; scout and worker: deepseek, general: inherit), `remoteMaxTurns` = the cap when it runs remote (scout 50); `helperPreset()` in `_lib/agents.ts` and `tools/pi-agent` apply the same rule); body = role prompt. **A type on a remote model**: the start key `<type>.<preset>` (`scout.deepseek`; what delegate's `model` option sends) runs the same card on that preset's OpenRouter model: effort, tools, skills, prompt and turn cap stay the card's, the start asks (default; a pi-guard permission like any other: allow/deny saved and synced back survive `gen-agents.py`) unless the session is on OpenRouter already, it counts against the remote limit; `remote: false` on a card (answer) rules it out. A lean type (`systemPrompt: replace` and/or `agentsMd: false`, spawn only) gets `--system-prompt <body>` / `--no-context-files` and `PI_AGENT_LEAN=1` (memory adds nothing): `answer` starts at ~1.2K prompt tokens vs ~5.6K for a scout. Cards with `modes: side` are in-process side calls (not spawnable, left out of the generated files). `model` is a preset in `config/agents/models.json` (`local` = the Tabby model, or a remote one: `deepseek`, `glm`, see Models; an `aliasOf` preset is a second name for another preset's model, skipped by `presetOf()` and the /model list; also the limits, the routing block and every spawn/fork text). The thinking cap is global (thinking-harness). Launched by `tools/pi-agent` (`~/.local/bin/pi-agent`, `pi-child` = worker; pi with `--provider/--model` of the preset) at the full window, `PI_GUARD_NO_ASK=1`. Fresh: the card becomes flags (`--thinking`, `--tools`/`--exclude-tools`, `--skill`, `--append-system-prompt`). **Fork: never touches the prefix**: no flags; header, effort sentence, tools/skills lines, role and task go in the appended message, agents-harness blocks tools outside the card. npm patch 0002 lets any pi-agent key fork. `tools/gen-agents.py` generates `interactive-shell.json` (types and `<type>.<preset>` keys), the pi-guard `spawn:<name>` rules (+ `spawn:default`; every `<type>.<preset>` = ask) and the AGENTS.md type list with the one line on `model` | - |
| `pi-web-access`, `pi-add-dir`, usage, raw-paste | tools/commands kept after the lazypi trim | packages list |
| `pi-subagents@0.90.0`, `pi-intercom@0.19.0`, `pi-ask-user@0.17.2`, `pi-btw@0.11.0` | helper agents (`subagent`/`bg_wait`, cards in `subagents/`), session messaging (`intercom`, `contact_supervisor`), `ask_user` questions, `/btw` side threads (prefix-cache patch in `npm-patches/pi-btw-0.11.0/`) | packages list |
| `guard` (settings.json) | pi-guard rules: template `extensions/pi-guard/local/guard-config.json` | `/guard disable` |

### Rules (`config/AGENTS.md`, linked as `~/.pi/agent/AGENTS.md`)
`config/AGENTS.md` is model-neutral; `model-prompt-harness` adds `config/model-prompts/<preset>.md` (exact preset,
then family prefix) as a `<model-prompt>` section, e.g. `local.md` carries the local-model framing.
Scope/stop rules, read/edit habits (plan in `.agent/plan-<task-name>.md`), memory (`<memory>` is loaded by the harness; one dated
line per fact, detail in `.agent/notes/`), web answer mode, images, and a **Harness notes** section that lists every
`[harness:` note kind so the model treats them as hints, not errors to debug (it may ignore one that clearly doesn't
fit; block, loop and permission notes always apply), and **Spawned agents**: when to delegate (moderate since
2026-11-09: reading through several files/logs/pages you won't need verbatim -> `scout` / `answer`; a known target in
1-3 calls stays in the main session), the brief (guesses marked unverified), and the helper's report (brief claims
checked, first line = the task as understood). Spawned children get their role prompt and settings from the generated pi-subagents agent files (`subagents/<name>.md`).

### Skills (`skills/`)
| Skill | What / why | Off |
|---|---|---|
| `recall` | earlier sessions of this project ("last time", "what did we decide"): `recall.py list / search / show --around` reads only what was said (user, assistant, summaries; never tool output or thinking), current session skipped, output capped at 10K chars; flat memory lines carry `s:<id>` to jump to the source; `.agent/notes/` read directly (test: recall) | delete the dir |
| `web-research` | multi-page web research: search/fetch_content before raw curl, curl always with `-w %{http_code}` (non-2xx = no content), one real parser per page type, MediaWiki tables via the api.php wikitext, page order is the ranking (no `sort \| head`), independent = different origins, change approach after 2 failed sites, block pages = stop, a failed fetch_content is final (no curl); `screenshot.py URL out.png` takes a page screenshot through Crawl4AI (token read by the script, never in the context) for `read`; every line from an observed failure | delete the dir |
| `code-search` | finding code (definition, callers, config key, env var, feature files) without reading whole files: `rg -l` / `find` to narrow, `rg -n -C3` in place, read with offset around the hits, config/env by exact string then where it is read, change angle after 2 empty searches; answer with path:line (the method behind Claude Code's Explore agent). In scout's skills; the main session sees it too | delete the dir |
| `debug` | unknown-cause failures: reproduce first (one command, output saved), locate (traceback visible: read yourself; else a scout with a brief template), at most 3 hypotheses, cheapest check first, confirmed = it predicts the failure, back to locating after 2 refuted; fix the cause, rerun the repro, regression test. Prior art: superpowers systematic-debugging (root cause before fix), Claude Code's Explore for the reading (its own Debugging skill is about Claude Code itself) | delete the dir |
| `verify` | proving a change works: expected behaviour written first, narrowest project checks, then the real entry point by kind (CLI, server via wait-and-watch + curl, TUI via tmux capture-pane, web page screenshot, library via its public API, config via the tool's own check); not as expected = not done; unverified parts named. Prior art: Claude Code's Verify + Run-app examples. On the worker card | delete the dir |
| `harness-help` | questions about pi or this harness itself (why it did something, a spinner or note, a command, a setting): where to look (`/harness`, the stats tool, this README, `config/hooks.json`, pi's docs, the server README) and "quote the line or say you don't know; don't explain your own behaviour from the inside". Prior art: Claude Code answers questions about itself through a dedicated guide agent with the docs. Seen 2026-11-10: two made-up explanations of a stuck spinner | delete the dir |
| `brainstorm` | user only (`/skill:brainstorm <idea>`, `disable-model-invocation`: 0 always-on tokens): read the project first, one question per message, 2-3 approaches with costs + a recommendation, design played back in short chunks (the user's words apart from the proposal), small = chat / bigger = `.agent/design-<topic>.md`, nothing built before approval, then `/plan`. Prior art: superpowers brainstorming, cut from 15K to ~1.8K (no mockups, reviewer agent or spec format). Tried 2026-11-27 (DeepSeek, local server down): read first, one question with a recommendation, no project file written | delete the dir |
| `write-skill` | user only (`/skill:write-skill`): writing or editing a skill, meant for remote models drafting skills here: cheapest-form ladder, baseline run without the skill (`pi -p --no-session`) and failures written down first, description = when to use it (never a step summary), body <= ~40 lines, the line fits the failure (prohibition / recipe / required field), rerun + one should-not-load prompt, README row + `npm test`. Prior art: superpowers writing-skills (TDD for skills), Claude's skill-creator (progressive disclosure), both cut to ~2.3K | delete the dir |
| `outside-in-planning` | building a plan (plan mode, multi-layer work, more than one defensible design): breadth-first passes (boundaries, then interfaces, internals only once the shape is agreed); structural decisions go to the user with options and a lean unless the codebase, rules or skills already answer them; trivial local details are chosen and noted in a line. Added as written by the user (2026-11-27), no baseline run | delete the dir |
| `implementing-tdd` | outside-in TDD when building a feature ("TDD", "write tests first"): one failing acceptance test first, shown to the user; minimal code to green; inner components each get their own red/green cycle; refactor while green; mocks only at system boundaries. Added as written by the user (2026-11-27), no baseline run; its `/running-pytest`, `/linting-code`, `/reviewing-code` lines reworded to the project's own test command and linter and `/review --fresh` | delete the dir |
| `reflect` | user only (`/skill:reflect`, `disable-model-invocation`: 0 always-on tokens), at the end of a session: candidates for memory from the user's messages (corrections, decisions with their reason, who the user is, references), dropped when memory, the code or git already says it or it is task progress; a numbered list with the exact line, project or shared file, new or update; saves only the approved numbers via `save_memory`/`update_memory` (no direct file edits), corrections as `<rule> — why: <reason>`; over the ~500-token / 2,000-char per-file budget it proposes merges instead of adding. Prior art: Claude Code's memory types and its "dream", made on demand (the parked /memory-review); the user's `reflecting` skill | delete the dir |
| `wait-and-watch` | waiting longer than ~30 s without blocking the session: bash `timeout` for bounded waits, background `nohup` + log under `.agent/tmp/` for long jobs (no interactive_shell anymore) | remove from `pi.skills` |
| `pi-postmortem` | user only (`/skill:pi-postmortem <YYYY-MM-DD> [focus]`, `disable-model-invocation`: 0 always-on tokens): post-mortem of this harness over real sessions by `docs/postmortem-prompt.md`; findings and proposals only. Best on `remote-zdr` | delete the folder |

### Extensions (`extensions/`, load order)
Every model-facing note starts with the install-wide tag `[harness:xxxx]` (`~/.pi/agent/harness-tag`); every
firing writes a `harness-log` session entry (never sent to the model; `ext` = the folder name). Ours are named
`<subject>-harness` (what they govern: bash, read, edit, web...), the vendored pi-guard keeps its
upstream name. A merged extension keeps its former extensions as parts (`<ext>/<part>.ts`, own off-switch).
Off-switches: `<SUBJECT>[_<PART>]_DISABLE=1`; the pre-2026-11-09 names still work (aliases in `_lib/harness.ts`
`disabled()`; `tools/sessionstats.py` counts old log names under the new ones).

**Acts** = how it acts on the session: *guard* (blocks a call), *arg rewrite* (changes a call's input), *shaping*
(rewrites/cuts a result), *data note* / *advice note* (adds a tagged line with facts / with what to do),
*nudge* (pattern-triggered note), *request rewrite* (changes the provider payload or system prompt), *message
inject* (adds a message), *abort* (stops a reply), *observer* (logs only), *command / tool / UI*.

| Extension | Acts | What (details: `extensions/<name>/README.md`) | Off |
|---|---|---|---|
| `memory-harness` | request rewrite, command, tool, guard | project + shared flat memory files in a frozen prompt section (2,000 chars per file), `save_memory`/`update_memory` tools + write/edit guard, `/remember`, `/dream` (proposal + `--apply`), manual `/dream --deep` transcript mining and idle proposal-only dream ([more](extensions/memory-harness/README.md)) | `MEMORY_DISABLE` |
| `plate-harness` | request rewrite, message inject | a static environment snapshot (platform, shell, time, Python tooling) the model would otherwise guess ([more](extensions/plate-harness/README.md)) | `PLATE_DISABLE` |
| `model-prompt-harness` | request rewrite | per-model prompt section from `config/model-prompts/<preset>.md` (exact preset, then family fallback; frozen per preset, absent = none) ([more](extensions/model-prompt-harness/README.md)) | `MODEL_PROMPT_DISABLE` |
| `thinking-harness` | request rewrite, abort | thinking cap per request on Tabby (`/think-cap off|on`) and a breaker for looping thinking ([more](extensions/thinking-harness/README.md)) | `THINKING_DISABLE`; parts `THINKING_BUDGET_` / `THINKING_LOOP_DISABLE` (old: `THINK_BUDGET_`, `LOOP_BREAKER_DISABLE`) |
| `compaction-harness` | request rewrite, message inject, command, UI | staged compaction: stub old tool output first, summarize later; idle pre-warm ([more](extensions/compaction-harness/README.md)) | `COMPACTION_DISABLE` (old: `COMPACT_MANAGER_DISABLE`) |
| `toolcall-harness` | message inject | asks again for a tool call Tabby dropped or cut off at the output limit ([more](extensions/toolcall-harness/README.md)) | `TOOLCALL_DISABLE` (old: `DROPPED_CALL_DISABLE`) |
| `agents-harness` | guard, advice note | guard on pi-subagents `subagent` launches: card names, modes, worktree/isolation, remote-model approval, fork/spawn nudges ([more](extensions/agents-harness/README.md)) | `AGENTS_DISABLE` (old: `SPAWN_GUARD_DISABLE`) |
| `edit-harness` | guard, data note | edit guards: writes outside the project, blind overwrites, edit hints ([more](extensions/edit-harness/README.md)) | `EDIT_DISABLE`; parts `EDIT_PATH_` / `EDIT_WRITE_` / `EDIT_HINT_` / `EDIT_SYNTAX_DISABLE` (old: `PATH_GUARD_`, `WRITE_GUARD_`, `SYNTAX_CHECK_DISABLE`) |
| `read-harness` | guard, arg rewrite, advice note, data note | read limits, no re-reads of unchanged ranges, rg instead of paging, missing-file hints ([more](extensions/read-harness/README.md)) | `READ_DISABLE`; parts `READ_GUARD_` / `READ_MISSING_DISABLE` (old: `CONTEXT_GUARD_`, `EDIT_HINT_DISABLE`) |
| `bash-harness` | shaping, arg rewrite, advice note | caps big bash output (start + end, full copy saved) and adds a hint at the point of failure ([more](extensions/bash-harness/README.md)) | `BASH_DISABLE`; parts `BASH_CAP_` / `BASH_HINT_DISABLE` (old: `BASH_HINTS_DISABLE`), `BASH_DEFAULT_TIMEOUT=0` |
| `images-harness` | shaping, advice note, tool | downscales images, `zoom_image` for detail ([more](extensions/images-harness/README.md)) | `IMAGES_DISABLE` (old: `IMAGE_ZOOM_DISABLE`) |
| `web-harness` | shaping, data note, advice note, guard, observer | saves long fetched pages for searching instead of showing them; logs answer-mode calls ([more](extensions/web-harness/README.md)) | `WEB_DISABLE` (old: `WEB_SAVE_DISABLE`) |
| `hooks-harness` | nudge, message inject, guard | one engine for notes reacting to a run: hooks, verifying side calls, modes per model (`config/hooks.json`) ([more](extensions/hooks-harness/README.md)) | `HOOKS_DISABLE` (old: `NUDGES_DISABLE`); per hook `off` in `config/hooks.json`; per run `HOOKS_MODE="id=mode,..."`; old switches still read: `SKILL_JUDGE_MODE`, `ROUTER_DELEGATE_MODE` |
| `commands-harness` | command, message inject | user commands with no always-on tokens: `/review`, ... ([more](extensions/commands-harness/README.md)) | `COMMANDS_DISABLE` (old: `CODING_DISABLE`) |
| `pi-guard` | guard, UI | permission prompts: allow / session / this project / everywhere; remote models (OpenRouter) need an approval per project before the first prompt is sent (patch 0015, rule `remote_model`; a remote session's own helpers on remote models don't ask); denies for secrets; children never ask but inherit the parent's session approvals (patch 0011, `pi-guard:inherited-allow`); **auto mode** (`/guard auto`, per project): a side call (card `guard-check`, own prompt, your messages + tool calls only) decides instead of the dialog; a stop blocks silently by default (goes back to the assistant), `/guard auto ask [on|off]` makes stops open the classic approval dialog with the full command (Allow once / Always allow this in this project → `allow: <call>` provision / Keep blocked; `/guard auto allow|block|trust|remove|show` edit provisions); headless and children block; saves merge with settings.json and provisions are re-read before each check; sudo and `.pi` always ask (patches 0012, 0021, 0022, 0023, `pi-guard:auto-*`) | `/guard disable`, `/guard auto off` |
| `tags-harness` | shaping, request rewrite, advice note | quotes foreign harness tags; tags guard blocks with a hint ([more](extensions/tags-harness/README.md)) | `TAGS_DISABLE` (old: `HARNESS_GUARD_DISABLE`) |
| `remote-harness` | request rewrite, observer | forces the ZDR routing block on every request bound for OpenRouter ([more](extensions/remote-harness/README.md)) | `REMOTE_DISABLE` (old: `REMOTE_GUARD_DISABLE`) |
| `tabby-harness` | provider refresh, UI | the `tabby` model's context window follows the running server; status line when unreachable ([more](extensions/tabby-harness/README.md)) | `TABBY_DISABLE` |
| `perf-harness` | observer | logs cache breaks and per-turn timings for `sessionstats.py` ([more](extensions/perf-harness/README.md)) | `PERF_DISABLE`; parts `PERF_CACHE_` (old: `CACHE_`, `PREFIX_AUDIT_DISABLE`) / `PERF_TURNS_DISABLE` |
| `recap-harness` | UI | a "while you were away" line after 3 idle minutes ([more](extensions/recap-harness/README.md)) | `RECAP_DISABLE`, `RECAP_IDLE_MS` |
| `opencode-quota-harness` | UI | OpenCode Go quota in the status line: API used rolling 5h / weekly / monthly percentages, `LIMIT <countdown>` when limited, refreshed every 5 min while active ([more](extensions/opencode-quota-harness/README.md)) | `OPENCODE_QUOTA_DISABLE` |
| `attention-harness` | UI | one terminal BEL (`\x07`) per `ui_prompt_start` in the interactive TUI (pi-guard, `ask_user`, ...), silent in print/JSON/RPC; no prompt content logged ([more](extensions/attention-harness/README.md)) | `ATTENTION_DISABLE` |
| `skills-harness` | observer | counts skill loads; captures the final request for side calls ([more](extensions/skills-harness/README.md)) | `SKILLS_DISABLE` (old: `SKILL_JUDGE_DISABLE`) |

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
  patches in vendored pi-guard that guess or write rules for you; auto mode decides single calls and saves none).
- **Always-on budget**: re-measure with `sessionstats.py --tokens` after the pi-subagents switch (the old 9.8K baseline included interactive_shell 1.5K).
- **Backlog**: `BACKLOG.md` is the one live list (next / waiting with triggers / rejected / done).
- **Improving from sessions**: the runbook and failure-mode catalog are in `docs/improvement-loop.md`. A reusable prompt for a post-mortem over a period (numbers, what fired, worst sessions, backlog triggers, optional ablation; proposals only) is in `docs/postmortem-prompt.md`: run by hand (`/skill:pi-postmortem <date>` in pi), never scheduled.
- **Evidence**: items waiting for evidence are in `BACKLOG.md` ("Waiting", each with a countable trigger); the
  2026-11-05 steering brainstorm they came from is `docs/history/cc-steering-backlog-2026-11-05.md`.

## Use
```sh
./install.sh --config machines/X.env  # settings, models, rules link, launchers, packages, npm patches (backup first); --check = drift only
./sync.sh && git diff                 # desktop: settings changed through pi -> repo, secret scan
npm test                              # unit tests (also the pre-commit hook: git config core.hooksPath .githooks)
python3 test/integration/exttest.py   # live model, ~2 min (server must run); slow ones by name: ... background_monitor
python3 test/bench/run.py base --repeats 3                      # harness benchmark, ~15 min per repeat; then: --env X_DISABLE=1 arm, --report
python3 test/bench/run.py hard-base --tasks hard --repeats 2     # the harder tasks (multi-file, misleading clue, conflicting sources, two traps)
python3 test/bench/judges.py                                     # the three judges on constructed cases (verdict vs expected, seconds)
python3 tools/sessionstats.py --since 2026-11-05                # what fired in real sessions, skills loaded, how runs end
python3 tools/sessionstats.py --cache                           # prefix-cache misses per request, by cause
python3 tools/sessionstats.py --details perf-harness:cache-break # cache breaks; also pi-guard, tool-error, <ext>
python3 tools/sessionstats.py --perf                            # where the time goes: split, depth, slow turns, thinking share, batching
python3 tools/sessionstats.py --tokens                          # prefix per section/tool, tool-result + note share, never-fired
python3 tools/sessionstats.py --propose-allow                   # candidate pi-guard allow rows from your approvals
extensions/pi-guard/local/rebuild.sh  # vendored pi-guard == pristine + patches?
npm-patches/pi-prefix-cache-compaction-0.6.0/apply.sh           # installed package == pristine + patches?
```
Commits: Conventional Commits (`feat(scope): ...`, `fix(...)`, `test`, `docs`, `chore`), one logical change each,
test and fix together. Remote: GitHub (`personal-pi`, private), pushed when the owner says so; machines `git pull`.
