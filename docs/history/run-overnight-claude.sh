#!/usr/bin/env bash
# Launch the overnight headless Claude Code run (2026-11-04). Usage:
#   DELETE_KVCACHE=yes GPU_DEADLINE=07:30 MORNING_TIER=heretic-160k ~/models/plans/run-overnight-claude.sh
# Runs detached (survives closing the terminal); log: ~/models/plans/overnight-2026-11-04.log (stream-json).
# Watch:  tail -f ~/models/plans/overnight-2026-11-04.log | jq -r 'select(.type=="assistant") | .message.content[]? | select(.type=="text") | .text'
# Stop:   kill $(cat ~/models/plans/overnight-2026-11-04.pid)
#
# Permissions: MODE=auto (default) lets a safety classifier approve routine actions; risky ones get denied and the
# run records them and moves on (some steps may be skipped). MODE=bypassPermissions approves everything (the prompt's
# hard limits are then the only guard) - more likely to finish everything, your call.
set -euo pipefail
: "${DELETE_KVCACHE:?set DELETE_KVCACHE=yes|no}" "${GPU_DEADLINE:?set GPU_DEADLINE=HH:MM}" "${MORNING_TIER:?set MORNING_TIER=<tier>}"
MODE=${MODE:-auto}
D=$HOME/models/plans
P=$(sed -e "s/{{DELETE_KVCACHE}}/$DELETE_KVCACHE/" -e "s/{{GPU_DEADLINE}}/$GPU_DEADLINE/" -e "s/{{MORNING_TIER}}/$MORNING_TIER/" "$D/overnight-2026-11-04.prompt.md")
cd "$HOME/Documents/local_llm"
setsid nohup claude -p "$P" --model opus --permission-mode "$MODE" --output-format stream-json --verbose \
  > "$D/overnight-2026-11-04.log" 2>&1 < /dev/null &
echo $! > "$D/overnight-2026-11-04.pid"
echo "started (pid $!, mode $MODE). Log: $D/overnight-2026-11-04.log"
