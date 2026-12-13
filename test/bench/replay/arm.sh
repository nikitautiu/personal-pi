#!/usr/bin/env bash
# arm.sh <label> [N]: replay two fact questions N times each with `pi -p` against the running llm-serve tier.
# Sessions land under ~/.pi/agent/sessions/<slug of $REPLAY_DIR/replay-<label>-p1|p2>; score them with score.py <label>...
# Compare arms only within one server session (single runs vary a lot); 20 runs per arm is the minimum to see a halving.
set -u
ROOT=${REPLAY_DIR:-${TMPDIR:-/tmp}/pi-replay}; A=$1; N=${2:-10}
P1="Who voices the guy in FMA brootherhood, what's his name?"
P2="Who voices that guy in FMA?"
echo "arm $A on $(tr '\n' ' ' < $XDG_RUNTIME_DIR/llm-serve.state) repo $(git -C ~/Documents/local_llm/pi-config rev-parse --short HEAD)"
for p in 1 2; do d=$ROOT/replay-$A-p$p; mkdir -p "$d"; cd "$d"; q=$P1; [ $p = 2 ] && q=$P2
  for i in $(seq $N); do t=$(date +%s)
    timeout 400 ~/.local/bin/pi-personal --provider tabby --model qwen3.8-27b -p --mode json --thinking medium "$q" < /dev/null > "$d/run$i.json" 2> "$d/run$i.err"
    echo "$A p$p run$i rc=$? $(( $(date +%s) - t ))s"; done; done
