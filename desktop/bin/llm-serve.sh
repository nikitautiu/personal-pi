#!/usr/bin/env bash
# Serve Qwen3.8-27B-family models (EXL3) on the RTX 3090 via TabbyAPI + a small Anthropic bridge for Claude Code.
#   llm-serve.sh swift|swiftheretic-128k|192k|224k   (or: systemctl --user start llm-serve@swiftheretic-128k)
#   Tiers = ~/.config/llm-serve/tabby-<tier>.yml. swift-* = Swift 1.5 SC 5.0 bpw, swiftheretic-* = uncensored Swift-heretic 5.0 (128k daily); 128k/192k use the DFlash2 drafter, 224k MTP (heretic-ara retired 2026-11-05).
# Sampling: LLM_SAMPLING=unsloth (default) forces Unsloth's Qwen3.8 thinking-mode settings and ignores the
#   client's values (sampling-unsloth.yml); LLM_SAMPLING=client uses what the client sends, with Tabby's
#   safe_defaults filling in anything it omits. Under systemd:
#   systemctl --user set-environment LLM_SAMPLING=client   (then restart; unset-environment to go back)
# Reasoning effort: LLM_EFFORT=map (default: Claude high->Qwen medium, xhigh/max->xhigh, low->low, unset->medium;
#   medium is what turboderp evaluated the quant with) | low | medium | xhigh (force) | passthrough. Claude Code always sends "high",
#   which Qwen's template maps to xhigh ("validate key assumptions, consider plausible alternatives").
# Endpoints (TabbyAPI on all interfaces for LAN clients; bridge 127.0.0.1 only; both need the api_key from ~/.config/llm-serve/api_tokens.yml):
#   http://127.0.0.1:8181  Anthropic /v1/messages (Claude Code)   <- anthropic_bridge.py
#   http://<host>:8183     OpenAI /v1/chat/completions             <- TabbyAPI
# Disk cache tier: /mnt/data/models/kvcache -> /app/kvcache (disk_cache_dir in the tier configs). LLM_EXTRA_MOUNT=host:container adds one more volume.
# Benchmark numbers and rationale: ~/models/README.md
set -euo pipefail

TIER=${1:?usage: llm-serve.sh swift-128k|swiftheretic-224k|<name>   (any ~/.config/llm-serve/tabby-<name>.yml)}
[ -f "$HOME/.config/llm-serve/tabby-$TIER.yml" ] || { echo "no config ~/.config/llm-serve/tabby-$TIER.yml" >&2; exit 2; }

# Official image pinned by digest (tag 'latest' as pulled 2026-11-01; exllamav3 1.6.6, torch 2.9.0)
IMAGE=ghcr.io/theroyallab/tabbyapi@sha256:220ecf15f202e42db16e893303ebb814f60a40267a7fba66d2f969eb28a75af1
CONF=$HOME/.config/llm-serve
CFG=$CONF/tabby-$TIER.yml                 # tier config: context, KV cache mode, vision, MTP
TOKENS=$CONF/api_tokens.yml               # api_key/admin_key (mode 600)
SAMPLING=${LLM_SAMPLING:-unsloth}
case $SAMPLING in
  unsloth) PRESET=unsloth ;;
  client)  PRESET=safe_defaults ;;     # Tabby's stock fallbacks: temp 0.8, top_k 40, top_p 0.95, min_p 0.05 if omitted
  *) echo "LLM_SAMPLING must be unsloth or client" >&2; exit 2 ;;
esac
# runtime config = tier config + the sampling preset choice (kept in the per-user tmpfs)
RUNCFG=${XDG_RUNTIME_DIR:-/tmp}/llm-serve-tabby.yml
( umask 077; { cat "$CFG"; printf '\nsampling:\n  override_preset: %s\n' "$PRESET"; } > "$RUNCFG" )
WEIGHTS=/mnt/data/models/exl3             # model dirs named by model_name in the tier config
BRIDGE=$HOME/models/bridge/anthropic_bridge.py
BRIDGE_PY=$HOME/models/bridge/.venv/bin/python   # venv with a pinned httpx only
NAME=llm-serve
# Triton JIT kernel cache, kept across restarts (~80 MB). Without it every restart recompiles kernels
# on first use, which showed up as 3-14 s stalls on ~20% of Claude Code turns.
TRITON=$HOME/.cache/llm-serve/triton
mkdir -p "$TRITON"
OAI_PORT=8183
# LLM_SCHED=1: fair scheduler (~/models/bridge/sched_proxy.py) owns 8183; Tabby moves to 127.0.0.1:8184 (2026-11-05)
SCHED=${LLM_SCHED:-1}   # default ON since 2026-11-05 (A/B: worst wait -24%, total wait -25%); LLM_SCHED=0 to bypass
if [ "$SCHED" = 1 ]; then TABBY_PORT=8184; PUBLISH=127.0.0.1:8184:5000; else TABBY_PORT=$OAI_PORT; PUBLISH=0.0.0.0:$OAI_PORT:5000; fi
ANTH_PORT=8181                            # 8080 is taken by Steam's CEF debugger on this machine

if podman container exists llmbench 2>/dev/null; then
  echo "benchmark container 'llmbench' is running - GPU busy" >&2; exit 1
fi
if podman container exists "$NAME" 2>/dev/null; then
  echo "'$NAME' already running (other tier?) - stop it first: systemctl --user stop 'llm-serve@*'" >&2; exit 1
fi

podman run -d --rm --name "$NAME" \
  --device nvidia.com/gpu=0 \
  -p "$PUBLISH" \
  -v "$WEIGHTS":/app/models:ro \
  -v "$RUNCFG":/app/config.yml:ro \
  -v "$CONF/sampling-unsloth.yml":/app/sampler_overrides/unsloth.yml:ro \
  -v "$TOKENS":/app/api_tokens.yml:ro \
  -v "$TRITON":/root/.triton \
  -v /mnt/data/models/kvcache:/app/kvcache \
  ${LLM_EXTRA_MOUNT:+-v "$LLM_EXTRA_MOUNT"} \
  "$IMAGE" >/dev/null
# stop the container whenever this script exits (Ctrl-C, systemctl stop, bridge crash)
SCHED_PID=
trap '[ -n "$SCHED_PID" ] && kill "$SCHED_PID" 2>/dev/null; podman stop -t 20 "$NAME" >/dev/null 2>&1 || true' EXIT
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
"$BRIDGE_PY" -I "$HOME/models/bridge/warm_tails.py" http://127.0.0.1:$TABBY_PORT 64
SLOTS=$(grep -oP '^\s*max_batch_size:\s*\K[0-9]+' "$CFG" || echo 1)   # scheduler releases as many requests as Tabby batches
if [ "$SCHED" = 1 ]; then
  "$BRIDGE_PY" -I "$HOME/models/bridge/sched_proxy.py" --listen 0.0.0.0:$OAI_PORT --upstream http://127.0.0.1:$TABBY_PORT --slots "$SLOTS" --aging "${LLM_SCHED_AGING:-8}" &
  SCHED_PID=$!
  for _ in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:$OAI_PORT/v1/model && break; sleep 0.2; done
  echo "scheduler: 0.0.0.0:$OAI_PORT -> Tabby 127.0.0.1:$TABBY_PORT"
fi
echo "ready: OpenAI http://127.0.0.1:$OAI_PORT  Anthropic http://127.0.0.1:$ANTH_PORT"

"$BRIDGE_PY" -I "$BRIDGE" --listen 127.0.0.1:$ANTH_PORT --upstream http://127.0.0.1:$OAI_PORT --key-file "$TOKENS" --effort "${LLM_EFFORT:-map}"
