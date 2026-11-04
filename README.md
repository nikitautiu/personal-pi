# pi setup for the local Qwen3.8-27B server

Config for the [pi](https://pi.dev) coding agent: a trimmed set of lazypi packages, a patched
plan mode, and model entries pointing at the TabbyAPI server on the desktop. Pick the provider that matches the
tier the desktop runs (same model id `qwen3.8-27b` in both):

| Provider | Desktop tier | Context | Compacts at |
|---|---|---|---|
| `local-192k` | `llm-serve@192k` (daily: Swift 1.5 + DFlash2 drafter, ~20% faster decode) | 196,608 | ~150K |
| `local-256k` | `llm-serve@256k` (Swift, MTP) or `llm-serve@heretic-256k` (uncensored) | 262,144 | ~200K |

## Install on another machine

```
git clone nikita@192.168.10.238:Documents/local_llm/pi-laptop-bundle && cd pi-laptop-bundle
./install.sh                     # --host <desktop-ip> (default 192.168.10.238), --port 8183, --yes
```

The script installs pi if it's missing, asks for the TabbyAPI `api_key` (from the desktop's
`~/.config/llm-serve/api_tokens.yml`) and stores it in `~/.config/pi-local-llm/api_key` (mode 600),
backs up any existing config, installs everything, downloads the packages and tests the connection.
No key is stored in this repo.

The desktop server must listen on the LAN (`-p 0.0.0.0:8183:5000` in `~/bin/llm-serve.sh`).

Compaction: `settings.json` sets `compaction.modelOverrides` `reserveTokens` to 46608 (local-192k) and 62144
(local-256k), so pi compacts at ~150K / ~200K and keeps room for one large tool result (decode is ~50 tok/s up to ~128K,
~34 tok/s near 256K).

## Update on another machine

```
cd pi-laptop-bundle && git pull && ./install.sh   # backs up the current ~/.pi/agent config first
```

## Update this repo from the desktop

```
./sync.sh && git diff            # pulls ~/.pi/agent settings, models (as template) and extensions
```

## Contents

| Path | What |
|---|---|
| `config/settings.json` | Package list + settings |
| `config/models.json.template` | Both server tiers; `__BASE_URL__` / `__KEY_FILE__` filled in by `install.sh` |
| `config/extensions/pi-plan/` | @devkade/pi-plan 0.2.2 with a fix for pi 1.5 (see its `LOCAL-PATCH.md`) |
| `config/extensions/subagent/config.json` | pi-subagents: max 2 parallel children, fresh context by default (one GPU) |
| `config/AGENTS.md` | Local-model working rules (scope/stop, small images, cheap subagents). pi loads `~/.pi/agent/AGENTS.md` for every session; subagents get it via `inheritGlobalContext` in settings. Source on the desktop: `~/.config/llm-serve/local-agent-rules.md` |

## Packages

Tools the model can call: pi-web-access, pi-ask-user, pi-interactive-shell, pi-memory-md, pi-add-dir.
Commands only (no context cost): pi-plan (local), pi-btw, pi-simplify, plannotator, pi-slopchop,
pi-prompt-template-model, pi-raw-paste, pi-usage-extension, pi-extension-settings.
