# Machine profiles

One file per machine, `<name>.env`, shell syntax, **no secrets** (keys live in `~/.config/...` on each machine).
`./install.sh` picks the profile whose `MACHINE_HOSTNAME` equals `uname -n`; `./install.sh <name>` picks one by name.
It installs the roles in `ROLES`:

| Role | Installer | What |
|---|---|---|
| `pi` | `install.sh` | pi + this repo as its package, settings/models/web-search for this machine |
| `llm-host` | `hosts/llm/install.sh` | the local LLM server (llm-serve tiers, bridge, wrappers) |
| `web-host` | `hosts/web/install.sh` | SearXNG + Crawl4AI, started on first use; sockets on 127.0.0.1 + `WEB_LISTEN` |

Keys: `LLM_URL` (empty = remote-only), `LLM_KEY` (`server-file` | `stored`), `DEFAULT_PRESET`, `WEB_HOST` (empty =
no self-hosted web services), `WEB_ALLOW` (ssrf ranges for a non-loopback `WEB_HOST`), `WEB_SERVICES`, `WEB_LISTEN`.

New machine: copy the closest profile, set `MACHINE_HOSTNAME` and the keys, put the secrets in place (README,
"Secrets"), run `./install.sh`.
