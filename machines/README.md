# Machine config templates

Example config files for `--config`, one per machine, versioned, **no secrets**. The installers know no machines:
everything machine-specific is in the file you pass (or in flags / environment variables, see `--help`).

| File | Use |
|---|---|
| `desktop.env` | Tabby and the web services on this machine (plus their LAN + Tailscale listen addresses), OpenRouter |
| `deck.env` | pi only: OpenRouter, the desktop's web services |

Each installer reads its own keys and ignores the others':
- `./install.sh` (pi): `TABBY_URL`, `TABBY_KEY_FILE`, `OPENROUTER_KEY_FILE`, `FEATHERLESS_KEY_FILE`, `WEB_SEARCH_URL`,
  `CRAWL4AI_URL`, `CRAWL4AI_TOKEN_FILE`, `DEFAULT_MODEL`.
- `hosts/llm/install.sh`: `LLM_LISTEN`.
- `hosts/web/install.sh`: `WEB_LISTEN`, `SEARXNG_IDLE`, `CRAWL4AI_IDLE`.

New machine: copy the closest file, adjust it, put the secrets in place (docs/spec.md, "Secrets"), then
`./install.sh --config machines/<name>.env` (and a host installer if the machine serves something).
A machine using another machine's Tabby: `TABBY_URL=http://<that host>:8183/v1`, key in `~/.config/pi/tabby.key`.
