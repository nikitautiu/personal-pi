#!/usr/bin/env bash
# The desktop's LLM server (machine role llm-host): links this repo's files into place, so the repo is the source
# (edit here, commit; no copying back).
#   bin/*            -> ~/bin/                    llm-serve.sh, llm-serve-plan.py, pi-local, claude-local, claude-remote
#   llm-serve/*.yml  -> ~/.config/llm-serve/      tabby-base.yml, sampling-unsloth.yml (podman bind mounts follow links)
#   systemd/*        -> ~/.config/systemd/user/   llm-serve@.service
#   bridge/*         -> ~/models/bridge/          scheduler, Anthropic bridge, warm tails (+ requirements.lock)
# A regular file at a target is replaced only when it is identical; a different one is moved to
# <target>.pre-link-<time> and reported (compare, take what is newer into the repo, delete the copy).
# Never touched: secrets (~/.config/llm-serve/api_tokens.yml, openrouter.key), flags/, the bridge venv, weights,
# caches. Usage: hosts/llm/install.sh   (also run by ./install.sh on a machine whose profile has role llm-host)
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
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
for f in "$H"/bin/*; do link "$f" "$HOME/bin"; done
for f in "$H"/llm-serve/*.yml; do link "$f" "$HOME/.config/llm-serve"; done
for f in "$H"/systemd/*; do link "$f" "$HOME/.config/systemd/user"; done
for f in "$H"/bridge/*; do link "$f" "$HOME/models/bridge"; done
[ "$n" -gt 0 ] && systemctl --user daemon-reload 2>/dev/null || true
echo "llm-host: $n link(s) made; files in ~/bin, ~/.config/llm-serve, ~/.config/systemd/user, ~/models/bridge point into $H"
[ -x "$HOME/models/bridge/.venv/bin/python" ] || echo "note: no bridge venv: python3 -m venv ~/models/bridge/.venv && ~/models/bridge/.venv/bin/pip install -r $H/bridge/requirements.lock" >&2
