# Spec: personal pi setup

Agreed with the owner on 2026-12-13 after an independent review. Changes to this file are decisions: make them
deliberately, and keep the tests (`test/unit/install.test.mjs`, `test/unit/invariants.test.mjs`) in step.

## Purpose
One repo that installs and maintains the owner's pi coding agent (pi.dev) with their harness (extensions, skills,
prompts, agent types, rules) and settings, on any machine, the same way each time. A personal project.

## Scope
1. **pi client** (the core): pi at a pinned version; this repo as a pi package; pi config; pinned third-party pi
   packages and our patches to them; `pi-personal` (starts pi).
2. **Inference is outside the project.** pi reaches it through endpoints given as config: a Tabby server (on this
   machine or another one, over LAN or Tailscale), OpenRouter (ZDR routing forced), and/or Featherless (opt-in
   models). Switching endpoint is a URL and a key file. The harness never assumes where a server runs.
3. **Optional host roles**, each with its own installer that the owner runs by hand:
   - **llm-host**: Tabby on the RTX 3090 (`hosts/llm/`).
   - **web-host**: SearXNG and Crawl4AI (`hosts/web/`).
   pi only knows their URLs and works without them (search falls back to Exa, page fetches to plain fetch).

Not in scope: serving Claude Code, other agents, general dotfiles.

## pi installer (`install.sh`)
- Knows no machines: no hostname lookup, no roles, never runs the host installers. Installs only pi.
- Inputs: Tabby URL + key file; OpenRouter key file; Featherless key file; web search URL; Crawl4AI URL + token
  file; default model. Given as flags, environment variables or `--config FILE`; precedence flags > environment >
  file > defaults.
- No input still gives a working pi: OpenRouter models if `~/.config/pi/openrouter.key` exists, Featherless models
  if `~/.config/pi/featherless.key` exists, otherwise a clear message saying what to configure.
- Derived from the inputs, never configured twice: which providers are written, the SSRF allowance for web hosts
  that are not loopback (their resolved addresses), the fallbacks.
- Idempotent. `--check` renders what it would install, compares it with the machine and changes nothing.
- Never silently drops approvals saved through pi-guard; it stops and says to run `./sync.sh` first.
- `machines/*.env` are versioned example configs (templates), no secrets, passed with `--config`.

## Models live in pi, not in launchers
- One `tabby` provider; its context window is read from the server. OpenRouter models are
  `remote-zdr/<model id>`. The default model comes from the config; switch with `/model` or Ctrl+P.
- Featherless adds standalone `/model` choices, `huihui-ai/Huihui-Qwen3.5-4B-abliterated`,
  `huihui-ai/Huihui-Qwen3.5-27B-abliterated` and `llmfan46/G4-MeroMero-26B-A4B-it-uncensored-heretic`
  (32K context, text output). It does not change the default. The
  spawn-only `uncensored` agent card was removed; the presets remain standalone `/model` choices. Side calls, compaction and `subagent` model routing remain Tabby/OpenRouter-only.
- `pi-personal` only sets `PI_OFFLINE=1` and `PI_TELEMETRY=0` and starts pi. No launcher picks an endpoint.
- Presets (`config/agents/models.json`: `local` = the Tabby model, `deepseek-1214`, `deepseek-1017`, `deepseek` = an
  alias of `deepseek-1214`, `glm`, `glm-flash`, `kimi`, `mistral-flash`, `mistral-nano`) name models for agent types
  and per-model hook modes; names are documented, not tied to where a server runs.

## Data leaving the owner's machines
- Means: a request to an OpenRouter or official Featherless endpoint (decided by the model's base URL, not by a
  provider name).
- pi-guard asks, like any permission (once, this session, this project, always), before a session's first prompt to
  OpenRouter or Featherless. It also asks before spawning an OpenRouter helper from a session that is not on
  OpenRouter. A session already on OpenRouter spawns OpenRouter helpers without asking; Featherless does not gain
  that helper-routing exemption.
- Limits on how many helpers run at once stay in agents-harness (resources, not permission).

## Host roles
- **web-host**: separate installer; nothing installed unless the owner runs it (the Steam Deck runs none). Per
  service: `idle` timeout (default `10m`; `never` = keep running once started) and listen addresses (default
  loopback; the desktop adds its LAN and Tailscale addresses). Started by the first request (socket activation),
  never at login or boot. Never listens on 0.0.0.0.
- **llm-host**: separate installer; listen addresses configurable the same way (default loopback). The owner starts
  and stops the server; pi never does.

## Secrets
- Never in the repo; one place each on a machine, mode 600.
- Client side: `~/.config/pi/openrouter.key`, `~/.config/pi/featherless.key`, `~/.config/pi/tabby.key` (a machine
  using another machine's Tabby), `~/.config/pi/crawl4ai.token`. The machine running Tabby points its Tabby key input at the server's own
  `~/.config/llm-serve/api_tokens.yml` (no copy). Key files hold either the bare key or `api_key: <key>`.
- Server side: `~/.config/llm-serve/`, `~/.config/searxng/`, `~/.config/crawl4ai/`.
- `tools/secret-scan.sh` runs before every commit.

## Principles
- One direction: repo to machine (files are linked or rendered). The only exception: settings changed in pi's own
  UI, copied back with `./sync.sh` and reviewed in `git diff`.
- Reproducible: everything pinned (pi in `config/pi-version`, npm packages, container images, Python deps).
  Works on an immutable OS (SteamOS): base tools only, everything under `$HOME`, no sudo.
- Simple over clever: few modes, small scripts; prefer pi's own mechanisms and existing packages; prefer skills and
  hints over harness code; guardrails only for loops, limits and safety; no new local patches to libraries.
- The fork pi-guard lives in `extensions/` with its patch series; `npm-patches/` holds small patches
  to installed packages.
- Practice: unit tests and installer tests before every commit; Conventional Commits; `README.md` is the one
  overview of every active tweak; `BACKLOG.md` is the live list; `docs/history/` is the archive; push only when the
  owner asks; CI later.

## Layout
```
install.sh        pi installer (contract above)
machines/         config templates per machine
config/           pi config templates and pins
extensions/ skills/ prompts/   the pi package (package.json lists them)
npm-patches/      patches to pinned third-party packages
tools/            pi-personal, generators, pi-pin, secret-scan, sessionstats
hosts/llm/  hosts/web/   host roles, each with its own installer
test/             unit (incl. installer), integration (live model), bench (harness benchmark)
docs/             this spec, process docs, research, history/ (archive)
```
