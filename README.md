# pi setup for the local Qwen3.8-27B server

Versioned config for the [pi](https://pi.dev) coding agent against the TabbyAPI server on the desktop, plus a
snapshot of the desktop's server config. **Overview of every tweak (server, pi config, rules, extensions):
`pi-ext/README.md`.**

| Path | What | Installed by `install.sh` |
|---|---|---|
| `config/` | pi client config: `settings.json` (packages, compaction, pi-guard rules), `models.json.template`, `AGENTS.md` (local rules), `web-search.json`, `pi-prefix-cache-compaction.json`, `extensions/pi-plan` (fixed for pi 1.5) | yes |
| `pi-ext/` | **git submodule**: the harness extensions (`~/models/pi-ext` on the desktop), tests, vendored pi-guard, npm patches | yes (linked) |
| `desktop/` | desktop-only snapshot: llm-serve tier configs + rules, `~/bin` wrappers, systemd user units, scheduler/bridge scripts, `interactive-shell.json` | no |
| `sync.sh` | refreshes `config/` and `desktop/` from the desktop, then runs the secret scan | - |
| `tools/secret-scan.sh` | aborts if the API key value or key-like strings appear in the tree (prints file:line only) | - |

No key or secret is stored here: models use `__KEY_FILE__` placeholders, and `sync.sh` never copies
`api_tokens.yml`, `auth.json`, `harness-tag`, backups or the SearXNG settings.

## Providers (same model id `qwen3.8-27b`)
| Provider | Desktop tier (`systemctl --user start llm-serve@<tier>`) | Context | Compacts at |
|---|---|---|---|
| `local-128k` | `swift-128k` / `swiftheretic-128k` (daily) | 131,072 | ~100K |
| `local-224k` | `224k` / `swiftheretic-224k` | 229,376 | ~160K |
| `local-child` | spawned agents (`/spawn`, via `pi-child` on the desktop) | 65,536 | ~49K |

## Install on another machine
```
git clone --recurse-submodules nikita@192.168.10.238:Documents/local_llm/pi-laptop-bundle && cd pi-laptop-bundle
./install.sh                     # --host <desktop-ip> (default 192.168.10.238), --port 8183, --yes
```
The submodule URL is relative (`../../../models/pi-ext`), so it resolves to the desktop's `~/models/pi-ext` over the
same SSH remote. `install.sh`:
1. installs pi if missing;
2. asks for the TabbyAPI `api_key` and stores it in `~/.config/pi-local-llm/api_key` (mode 600);
3. backs up the existing config and keeps this machine's pi-guard "always allow in this project" approvals;
4. installs the config and links `~/.pi/agent/extensions/pi-ext` to the submodule, with its own random harness tag;
5. installs the packages, re-applies the npm patches and tests the connection.

Differences from the desktop:
- Web search uses pi-web-access's own providers (the desktop's SearXNG only listens on localhost).
- compaction-manager can't check the GPU queue (the key path is desktop-only), so it skips idle work.
- `/spawn` children use plain `pi`, without `PI_GUARD_NO_ASK`.

## Update
- **Another machine:** `git pull && git submodule update --init && ./install.sh`.
- **This repo, from the desktop:**
  ```
  ./sync.sh && git diff                      # config + desktop snapshot, secret scan
  git -C pi-ext pull && git add pi-ext        # after committing in ~/models/pi-ext
  git commit -m "chore(config): ..."          # Conventional Commits; nothing is pushed anywhere
  ```
