#!/usr/bin/env bash
# The LLM server (host role llm-host, docs/spec.md): run by hand on the machine with the GPU. Links this repo's
# files into place, so the repo is the source (edit here, commit; no copying back):
#   bin/*            -> ~/bin/                    llm-serve.sh, llm-serve-plan.py
#   llm-serve/*.yml  -> ~/.config/llm-serve/      tabby-base.yml, sampling-unsloth.yml (podman bind mounts follow links)
#   systemd/*        -> ~/.config/systemd/user/   llm-serve@.service
#   helpers/*        -> ~/models/llm-helpers/     fair scheduler, kernel warm-up, requirements.lock (+ its .venv)
#
#   hosts/llm/install.sh [--config FILE] [--listen "ADDR ..."]
#     --listen / LLM_LISTEN: addresses the server listens on besides 127.0.0.1, port 8183 (e.g. the LAN and
#     Tailscale addresses; never 0.0.0.0). Written to ~/.config/systemd/user/llm-serve@.service.d/listen.conf;
#     applies from the next start.
# A regular file at a target is replaced only when it is identical; a different one is moved to
# <target>.pre-link-<time> and reported. Links left behind by files removed from this repo are deleted.
# Never touched: secrets (~/.config/llm-serve/api_tokens.yml), flags/, weights, caches. The server is never started.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
. "$H/../config.sh"
LISTEN_FLAG=""; HAS=0
while [ $# -gt 0 ]; do
  case $1 in
    --config) cfg_load "$2"; shift 2 ;;
    --listen) LISTEN_FLAG=$2; HAS=1; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1 (see --help)" >&2; exit 2 ;;
  esac
done
LISTEN=$(cfg LLM_LISTEN "$LISTEN_FLAG" "$HAS" "")
check_listen llm-host "$LISTEN"
U=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
HELPERS=$HOME/models/llm-helpers
STAMP=$(date +%Y%m%dT%H%M%S)
n=0
link() {   # link <file in this repo> <target dir>
  local src=$1 dir=$2 t
  mkdir -p "$dir"; t=$dir/$(basename "$src")
  [ -L "$t" ] && [ "$(readlink "$t")" = "$src" ] && return 0
  if [ -e "$t" ] && [ ! -L "$t" ]; then
    if cmp -s "$src" "$t"; then rm "$t"
    else mv "$t" "$t.pre-link-$STAMP"; echo "llm-host: $t differed from the repo; kept it as $t.pre-link-$STAMP" >&2; fi
  fi
  ln -sfn "$src" "$t"; n=$((n + 1))
}
prune() {   # prune <dir>: delete links into this folder whose file is gone
  local t
  [ -d "$1" ] || return 0
  for t in "$1"/*; do
    [ -L "$t" ] || continue
    case $(readlink "$t") in "$H"/*) [ -e "$t" ] || { rm "$t"; echo "llm-host: removed $t (gone from the repo)"; } ;; esac
  done
}
for f in "$H"/bin/*; do link "$f" "$HOME/bin"; done
for f in "$H"/llm-serve/*.yml; do link "$f" "$HOME/.config/llm-serve"; done
for f in "$H"/systemd/*; do link "$f" "$U"; done
for f in "$H"/helpers/*; do link "$f" "$HELPERS"; done
for d in "$HOME/bin" "$HOME/.config/llm-serve" "$U" "$HELPERS" "$HOME/models/bridge"; do prune "$d"; done

d=$U/llm-serve@.service.d
if [ -n "$LISTEN" ] && [ "$LISTEN" != 127.0.0.1 ]; then
  mkdir -p "$d"
  printf '# written by hosts/llm/install.sh (--listen / LLM_LISTEN)\n[Service]\nEnvironment="LLM_LISTEN=%s"\n' "$LISTEN" > "$d/listen.conf"
else rm -f "$d/listen.conf"; rmdir "$d" 2>/dev/null || true; fi
systemctl --user daemon-reload 2>/dev/null || true

if [ ! -x "$HELPERS/.venv/bin/python" ]; then
  echo "llm-host: creating $HELPERS/.venv from requirements.lock"
  python3 -m venv "$HELPERS/.venv" && "$HELPERS/.venv/bin/pip" install -q -r "$H/helpers/requirements.lock"
fi
echo "llm-host: $n link(s) made; listens on 127.0.0.1${LISTEN:+ $LISTEN} port 8183 from the next start"
echo "  start: systemctl --user start llm-serve@swiftheretic-128k   (specs: ~/bin/llm-serve-plan.py --table)"
