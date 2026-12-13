#!/usr/bin/env bash
# Rootless podman services for pi's web tools, started on first use (podman >= 5; SteamOS ships podman):
#   ./hosts/web/install.sh searxng crawl4ai
# Per NAME: NAME.container (quadlet) -> ~/.config/containers/systemd/; NAME.socket + NAME-proxy.service ->
# ~/.config/systemd/user/ (links into this repo). Only NAME.socket is enabled: systemd holds the port from login,
# the first connection starts the container, 10 idle minutes stop it. Nothing runs at login.
# Creates the service's settings once (random secret / token, mode 600, never in this repo; existing ones are kept),
# pulls the pinned image (so the first use doesn't wait for a download). An old classic unit
# ~/.config/systemd/user/NAME.service (podman run, started at login) is stopped and moved to NAME.service.old-<time>.
# WEB_LISTEN="addr ..." (env; the machine profile's WEB_LISTEN via ../../install.sh): the sockets also listen on
# these addresses (LAN, Tailscale), written to ~/.config/systemd/user/NAME.socket.d/listen.conf (FreeBind: an
# address that appears later, e.g. Tailscale's, still binds). Empty = 127.0.0.1 only. Never 0.0.0.0.
# Remove: systemctl --user disable --now NAME.socket; rm the three links and NAME.socket.d.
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
  port=$(sed -n 's/^ListenStream=.*://p' "$HERE/$name.socket")
  d=$U/$name.socket.d
  if [ -n "${WEB_LISTEN:-}" ]; then
    mkdir -p "$d"
    { printf '# written by hosts/web/install.sh from WEB_LISTEN (machine profile)\n[Socket]\nFreeBind=true\n'
      for a in $WEB_LISTEN; do
        case $a in 0.0.0.0|::|'*') echo "$name: refusing to listen on $a" >&2; exit 2 ;; esac
        printf 'ListenStream=%s:%s\n' "$a" "$port"
      done; } > "$d/listen.conf"
  else rm -f "$d/listen.conf"; fi
done
systemctl --user daemon-reload
for name in "$@"; do
  systemctl --user stop "$name-proxy.service" "$name.service" 2>/dev/null || true   # free the port for the socket
  systemctl --user enable "$name.socket" >/dev/null
  systemctl --user restart "$name.socket"
  echo "$name: on demand ($(systemctl --user show -p Listen --value "$name.socket" | sed 's/ (Stream)//g' | tr '\n' ' ' | sed 's/ $//')), nothing runs until first use"
done
