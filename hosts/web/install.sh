#!/usr/bin/env bash
# Web services for pi's web tools (host role web-host, docs/spec.md): rootless podman (>= 5), run by hand on the
# machine that serves them; not part of the pi install, and nothing is installed unless named here.
#   hosts/web/install.sh [--config FILE] [--listen "ADDR ..."] [--searxng-idle T] [--crawl4ai-idle T] searxng crawl4ai
# Per NAME: NAME.container (quadlet) -> ~/.config/containers/systemd/; NAME.socket + NAME-proxy.service ->
# ~/.config/systemd/user/ (links into this repo). Only NAME.socket is enabled: systemd holds the port from login
# (no process), the first connection starts the container. Nothing runs at login.
#   --listen / WEB_LISTEN: extra addresses for the sockets (LAN, Tailscale; default 127.0.0.1 only; never 0.0.0.0),
#     written to ~/.config/systemd/user/NAME.socket.d/listen.conf (FreeBind: an address that appears later still binds).
#   --NAME-idle / SEARXNG_IDLE, CRAWL4AI_IDLE: idle time before the container stops: 10m (default), a systemd time
#     span (30s, 10m, 2h) or never; other than 10m written to ~/.config/systemd/user/NAME-proxy.service.d/idle.conf.
# Creates the service's settings once (random secret / token, mode 600, never in this repo; existing ones are kept),
# pulls the pinned image (so the first use doesn't wait for a download). An old classic unit
# ~/.config/systemd/user/NAME.service (podman run, started at login) is stopped and moved to NAME.service.old-<time>.
# Remove: systemctl --user disable --now NAME.socket; rm the three links, NAME.socket.d and NAME-proxy.service.d.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../config.sh"
Q=$HOME/.config/containers/systemd
U=$HOME/.config/systemd/user
declare -A FL=() HASF=()
SERVICES=()
while [ $# -gt 0 ]; do
  case $1 in
    --config) cfg_load "$2"; shift 2 ;;
    --listen) FL[WEB_LISTEN]=$2; HASF[WEB_LISTEN]=1; shift 2 ;;
    --searxng-idle|--crawl4ai-idle) k=${1#--}; k=${k//-/_}; FL[${k^^}]=$2; HASF[${k^^}]=1; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    -*) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
    *) SERVICES+=("$1"); shift ;;
  esac
done
[ ${#SERVICES[@]} -gt 0 ] || { sed -n '2,17p' "$0"; exit 2; }
set -- "${SERVICES[@]}"
WEB_LISTEN=$(cfg WEB_LISTEN "${FL[WEB_LISTEN]:-}" "${HASF[WEB_LISTEN]:-0}" "")
check_listen web-host "$WEB_LISTEN"
idle_of() {   # idle_of NAME -> the idle setting, checked
  local k=${1^^}_IDLE v
  v=$(cfg "$k" "${FL[$k]:-}" "${HASF[$k]:-0}" 10m)
  [[ $v =~ ^(never|[0-9]+(s|sec|m|min|h))$ ]] || { echo "$1: idle must be never or a time like 10m, 2h (got '$v')" >&2; exit 2; }
  printf '%s' "$v"
}
for name in "$@"; do idle_of "$name" >/dev/null; done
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
  if [ -n "$WEB_LISTEN" ]; then
    mkdir -p "$d"
    { printf '# written by hosts/web/install.sh (--listen / WEB_LISTEN)\n[Socket]\nFreeBind=true\n'
      for a in $WEB_LISTEN; do printf 'ListenStream=%s:%s\n' "$a" "$port"; done; } > "$d/listen.conf"
  else rm -f "$d/listen.conf"; rmdir "$d" 2>/dev/null || true; fi
  idle=$(idle_of "$name"); p=$U/$name-proxy.service.d
  if [ "$idle" != 10m ]; then
    target=$(sed -n 's/^ExecStart=.* //p' "$HERE/$name-proxy.service")      # the container's address
    mkdir -p "$p"
    { printf '# written by hosts/web/install.sh (--%s-idle / %s_IDLE)\n[Service]\nExecStart=\n' "$name" "${name^^}"
      if [ "$idle" = never ]; then printf 'ExecStart=/usr/lib/systemd/systemd-socket-proxyd %s\n' "$target"
      else printf 'ExecStart=/usr/lib/systemd/systemd-socket-proxyd --exit-idle-time=%s %s\n' "$idle" "$target"; fi; } > "$p/idle.conf"
  else rm -f "$p/idle.conf"; rmdir "$p" 2>/dev/null || true; fi
done
systemctl --user daemon-reload
for name in "$@"; do
  systemctl --user stop "$name-proxy.service" "$name.service" 2>/dev/null || true   # free the port for the socket
  systemctl --user enable "$name.socket" >/dev/null
  systemctl --user restart "$name.socket"
  echo "$name: on demand ($(systemctl --user show -p Listen --value "$name.socket" | sed 's/ (Stream)//g' | tr '\n' ' ' | sed 's/ $//')), idle stop: $(idle_of "$name"); nothing runs until first use"
done
