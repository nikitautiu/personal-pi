#!/usr/bin/env bash
# Rootless podman services for pi's web tools, started on first use (podman >= 5; SteamOS ships podman):
#   ./services/install-services.sh searxng crawl4ai
# Per NAME: NAME.container (quadlet) -> ~/.config/containers/systemd/; NAME.socket + NAME-proxy.service ->
# ~/.config/systemd/user/ (links into this repo). Only NAME.socket is enabled: systemd holds the port from login,
# the first connection starts the container, 10 idle minutes stop it. Nothing runs at login.
# Creates the service's settings once (random secret / token, mode 600, never in this repo; existing ones are kept),
# pulls the pinned image (so the first use doesn't wait for a download). An old classic unit
# ~/.config/systemd/user/NAME.service (podman run, started at login) is stopped and moved to NAME.service.old-<time>.
# Remove: systemctl --user disable --now NAME.socket; rm the three links.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
Q=$HOME/.config/containers/systemd
U=$HOME/.config/systemd/user
STAMP=$(date +%Y%m%dT%H%M%S)
command -v podman >/dev/null || { echo "services: podman not found; skipped" >&2; exit 1; }
mkdir -p "$Q" "$U"
rand() { python3 -I -c 'import secrets; print(secrets.token_hex(32))'; }
for name in "$@"; do
  [ -f "$HERE/$name.container" ] || { echo "services: unknown service $name" >&2; exit 2; }
  case $name in
    searxng)
      if [ ! -e "$HOME/.config/searxng/settings.yml" ]; then
        mkdir -p "$HOME/.config/searxng"
        ( umask 077; sed "s/__SECRET_KEY__/$(rand)/" "$HERE/searxng/settings.yml" > "$HOME/.config/searxng/settings.yml" )
        echo "searxng: settings created in ~/.config/searxng/settings.yml"
      fi ;;
    crawl4ai)
      if [ ! -e "$HOME/.config/crawl4ai/env" ]; then
        mkdir -p "$HOME/.config/crawl4ai"
        ( umask 077; printf 'CRAWL4AI_API_TOKEN=%s\nCRAWL4AI_NO_CLOUD_NOTICE=1\n' "$(rand)" > "$HOME/.config/crawl4ai/env" )
        echo "crawl4ai: token created in ~/.config/crawl4ai/env"
      fi ;;
  esac
  old=$U/$name.service
  if [ -f "$old" ] && [ ! -L "$old" ]; then
    systemctl --user disable --now "$name.service" 2>/dev/null || true
    mv "$old" "$old.old-$STAMP"; echo "$name: old unit moved to $old.old-$STAMP"
  fi
  rm -rf "$Q/$name.container.d"     # autostart drop-in of an earlier version
  ln -sfn "$HERE/$name.container" "$Q/$name.container"
  ln -sfn "$HERE/$name.socket" "$U/$name.socket"
  ln -sfn "$HERE/$name-proxy.service" "$U/$name-proxy.service"
  img=$(sed -n 's/^Image=//p' "$HERE/$name.container")
  podman image exists "$img" || { echo "$name: pulling $img ..."; podman pull -q "$img" >/dev/null; }
done
systemctl --user daemon-reload
for name in "$@"; do
  systemctl --user stop "$name-proxy.service" "$name.service" 2>/dev/null || true   # free the port for the socket
  systemctl --user enable --now "$name.socket" >/dev/null
  echo "$name: on demand ($(sed -n 's/^ListenStream=//p' "$HERE/$name.socket")), nothing runs until first use"
done
