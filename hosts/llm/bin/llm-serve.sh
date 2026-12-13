#!/usr/bin/env bash
# Serve Qwen3.8-27B-family models (EXL3) on the RTX 3090 via TabbyAPI, behind a fair scheduler.
#   llm-serve.sh <spec>   (or: systemctl --user start llm-serve@<spec>), spec = <swift|swiftheretic>-<ctx>k[-flag...]
#   e.g. swift-208k, swiftheretic-128k, swift-256k (headless). ctx 64..256 in 16K steps. Always the DFlash2 drafter
#   (flag -mtp for the built-in MTP head); the K/V cache is picked from the context by llm-serve-plan.py, which also
#   refuses a spec that won't fit next to the desktop right now (LLM_FORCE=1 overrides). Shared settings:
#   ~/.config/llm-serve/tabby-base.yml; extra flags: ~/.config/llm-serve/flags/<flag>.yml; a hand-written
#   ~/.config/llm-serve/tabby-<spec>.yml is used as-is. swift = Swift 1.5 SC 5.0 bpw, swiftheretic = uncensored Swift-heretic 5.0.
#   `llm-serve-plan.py --table [desktop MiB]` shows what each context gets.
# Sampling: LLM_SAMPLING=unsloth (default) forces Unsloth's Qwen3.8 thinking-mode settings and ignores the
#   client's values (sampling-unsloth.yml); LLM_SAMPLING=client uses what the client sends, with Tabby's
#   safe_defaults filling in anything it omits. Under systemd:
#   systemctl --user set-environment LLM_SAMPLING=client   (then restart; unset-environment to go back)
# Endpoint: OpenAI /v1/chat/completions on port 8183 of 127.0.0.1 and of every address in LLM_LISTEN (LAN, Tailscale;
#   set by hosts/llm/install.sh --listen as a drop-in of the unit; never 0.0.0.0), with the api_key from
#   ~/.config/llm-serve/api_tokens.yml. The scheduler (helpers/sched_proxy.py) owns 8183, Tabby sits on 127.0.0.1:8184.
#   LLM_SCHED=0: no scheduler, Tabby published on the LLM_LISTEN addresses directly.
# Disk cache tier: /mnt/data/models/kvcache -> /app/kvcache (disk_cache_dir in the tier configs). LLM_EXTRA_MOUNT=host:container adds one more volume.
# Benchmark numbers and rationale: pi-config/hosts/llm/README-server.md
set -euo pipefail

TIER=${1:?usage: llm-serve.sh <swift|swiftheretic>-<ctx>k[-mtp][-kv<K><V>][-flag]   e.g. swift-208k}

# Official image pinned by digest (tag 'latest' as pulled 2026-11-01; exllamav3 1.6.6, torch 2.9.0)
IMAGE=ghcr.io/theroyallab/tabbyapi@sha256:220ecf15f202e42db16e893303ebb814f60a40267a7fba66d2f969eb28a75af1
CONF=$HOME/.config/llm-serve
TOKENS=$CONF/api_tokens.yml               # api_key/admin_key (mode 600)
SAMPLING=${LLM_SAMPLING:-unsloth}
case $SAMPLING in
  unsloth) PRESET=unsloth ;;
  client)  PRESET=safe_defaults ;;     # Tabby's stock fallbacks: temp 0.8, top_k 40, top_p 0.95, min_p 0.05 if omitted
  *) echo "LLM_SAMPLING must be unsloth or client" >&2; exit 2 ;;
esac
# runtime config = tier config + the sampling preset choice (kept in the per-user tmpfs)
RUNCFG=${XDG_RUNTIME_DIR:-/tmp}/llm-serve-tabby.yml
STATE=${XDG_RUNTIME_DIR:-/tmp}/llm-serve.state   # what is running (spec, context), for the bench scripts
LISTEN=127.0.0.1; for a in ${LLM_LISTEN:-}; do [ "$a" = 127.0.0.1 ] || LISTEN="$LISTEN $a"; done   # loopback always
for a in $LISTEN; do case $a in 0.0.0.0|::|'*') echo "LLM_LISTEN: refusing to listen on $a (list addresses)" >&2; exit 2 ;; esac; done
# the GPU check below reads the desktop's memory use, so refuse first if a server is already on the GPU
for c in llmbench llm-serve; do
  podman container exists $c 2>/dev/null && { echo "container '$c' is running - stop it first: systemctl --user stop 'llm-serve@*'" >&2; exit 1; }
done
if [ -f "$CONF/tabby-$TIER.yml" ]; then   # hand-written config wins (experiments)
  CFG=$CONF/tabby-$TIER.yml
  LLM_CTX=$(grep -oP '^\s*max_seq_len:\s*\K[0-9]+' "$CFG"); LLM_PLAN="$TIER from tabby-$TIER.yml"
else
  CFG=${XDG_RUNTIME_DIR:-/tmp}/llm-serve-plan.yml
  PLAN=$(python3 -I "$HOME/bin/llm-serve-plan.py" "$TIER" "$CFG") || exit 2
  eval "$PLAN"
fi
echo "plan: $LLM_PLAN"
( umask 077; { cat "$CFG"; printf '\nsampling:\n  override_preset: %s\n' "$PRESET"; } > "$RUNCFG" )
WEIGHTS=/mnt/data/models/exl3             # model dirs named by model_name in the tier config
HELPERS=$HOME/models/llm-helpers            # scheduler + warm-up, linked from this repo's hosts/llm/helpers
PY=$HELPERS/.venv/bin/python                # venv from helpers/requirements.lock (a pinned httpx only)
NAME=llm-serve
# Triton JIT kernel cache, kept across restarts (~80 MB). Without it every restart recompiles kernels
# on first use, which showed up as 3-14 s stalls on ~20% of Claude Code turns.
TRITON=$HOME/.cache/llm-serve/triton
mkdir -p "$TRITON"
OAI_PORT=8183
# LLM_SCHED=1: fair scheduler owns 8183; Tabby moves to 127.0.0.1:8184 (2026-11-05)
SCHED=${LLM_SCHED:-1}   # default ON since 2026-11-05 (A/B: worst wait -24%, total wait -25%); LLM_SCHED=0 to bypass
PUBLISH=()
if [ "$SCHED" = 1 ]; then TABBY_PORT=8184; PUBLISH=(-p 127.0.0.1:8184:5000)
else TABBY_PORT=$OAI_PORT; for a in $LISTEN; do PUBLISH+=(-p "$a:$OAI_PORT:5000"); done; fi

if podman container exists llmbench 2>/dev/null; then
  echo "benchmark container 'llmbench' is running - GPU busy" >&2; exit 1
fi
if podman container exists "$NAME" 2>/dev/null; then
  echo "'$NAME' already running (other tier?) - stop it first: systemctl --user stop 'llm-serve@*'" >&2; exit 1
fi

podman run -d --rm --name "$NAME" \
  --device nvidia.com/gpu=0 \
  "${PUBLISH[@]}" \
  -v "$WEIGHTS":/app/models:ro \
  -v "$RUNCFG":/app/config.yml:ro \
  -v "$CONF/sampling-unsloth.yml":/app/sampler_overrides/unsloth.yml:ro \
  -v "$TOKENS":/app/api_tokens.yml:ro \
  -v "$TRITON":/root/.triton \
  -v /mnt/data/models/kvcache:/app/kvcache \
  ${LLM_EXTRA_MOUNT:+-v "$LLM_EXTRA_MOUNT"} \
  "$IMAGE" >/dev/null
# stop the container whenever this script exits (Ctrl-C, systemctl stop, scheduler crash), keeping the exit status:
# a stop (SIGTERM) ends with 143, which the unit counts as success
SCHED_PID=
cleanup() {
  local rc=$?
  rm -f "$STATE"
  [ -n "$SCHED_PID" ] && kill "$SCHED_PID" 2>/dev/null
  podman stop -t 20 "$NAME" >/dev/null 2>&1 || true
  exit "$rc"
}
trap cleanup EXIT
printf 'LLM_SPEC=%s\nLLM_CTX=%s\n' "$TIER" "$LLM_CTX" > "$STATE"
trap 'exit 143' INT TERM

KEY=$(sed -n 's/^api_key: *//p' "$TOKENS")
echo "loading model ($TIER, sampling: $SAMPLING)..."
for _ in $(seq 600); do
  curl -sf -H "Authorization: Bearer $KEY" http://127.0.0.1:$TABBY_PORT/v1/model >/dev/null && break
  podman container exists "$NAME" || { echo "container exited during load" >&2; exit 1; }
  sleep 1
done
# warm-up: the first request pays a ~20 s kernel JIT compile; do it now, not on the user's first turn
curl -sf -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"model":"qwen3.8-27b","max_tokens":8,"messages":[{"role":"user","content":"hi"}]}' \
  http://127.0.0.1:$TABBY_PORT/v1/chat/completions >/dev/null
# Pre-run every short prompt "tail" length (tokens past the last 256-token cache page) once:
# ExLlamaV3 compiles a kernel / captures a CUDA graph per tail shape on first use. ~1-2 min.
echo "warming kernel shapes..."
"$PY" -I "$HELPERS/warm_tails.py" http://127.0.0.1:$TABBY_PORT 64
SLOTS=$(grep -oP '^\s*max_batch_size:\s*\K[0-9]+' "$CFG" || echo 1)   # scheduler releases as many requests as Tabby batches
if [ "$SCHED" = 1 ]; then
  L=(); for a in $LISTEN; do L+=(--listen "$a:$OAI_PORT"); done
  "$PY" -I "$HELPERS/sched_proxy.py" "${L[@]}" --upstream http://127.0.0.1:$TABBY_PORT --slots "$SLOTS" --aging "${LLM_SCHED_AGING:-8}" &
  SCHED_PID=$!
  for _ in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:$OAI_PORT/v1/model && break; sleep 0.2; done
  echo "ready: scheduler on $LISTEN port $OAI_PORT -> Tabby 127.0.0.1:$TABBY_PORT"
  wait "$SCHED_PID"          # returns at once on SIGTERM (trap above); otherwise the scheduler died
  echo "scheduler exited" >&2; exit 1
else
  echo "ready: Tabby on $LISTEN port $OAI_PORT (no scheduler)"
  podman wait "$NAME" >/dev/null & SCHED_PID=$!
  wait "$SCHED_PID"
  echo "container exited" >&2; exit 1
fi
