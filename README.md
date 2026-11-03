# pi setup for the local Qwen3.8-27B server

Config for the [pi](https://pi.dev) coding agent: a trimmed set of lazypi packages, a patched
plan mode, and model entries pointing at the TabbyAPI server on the desktop (Qwen3.8-27B,
100k and 200k context tiers).

## Install on another machine

```
git clone <this repo> && cd pi-laptop-bundle
./install.sh                     # --host <desktop-ip> (default 192.168.10.238), --port 8183, --yes
```

The script installs pi if it's missing, asks for the TabbyAPI `api_key` (from the desktop's
`~/.config/llm-serve/api_tokens.yml`) and stores it in `~/.config/pi-local-llm/api_key` (mode 600),
backs up any existing config, installs everything, downloads the packages and tests the connection.
No key is stored in this repo.

The desktop server must listen on the LAN (`-p 0.0.0.0:8183:5000` in `~/bin/llm-serve.sh`), and
`--model local-100k/...` vs `local-200k/...` must match the tier the desktop is serving.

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

## Packages

Tools the model can call: pi-web-access, pi-ask-user, pi-interactive-shell, pi-memory-md, pi-add-dir.
Commands only (no context cost): pi-plan (local), pi-btw, pi-simplify, plannotator, pi-slopchop,
pi-prompt-template-model, pi-raw-paste, pi-usage-extension, pi-extension-settings.
