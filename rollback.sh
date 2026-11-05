#!/usr/bin/env bash
# Undo install.sh: restore pi settings/models/interactive-shell, rules, pi-local/claude-local from the backup,
# remove the extension symlinks and web-search.json (if there was none before). Tier files are not touched.
set -euo pipefail
A=$HOME/.pi/agent; C=$HOME/.config/llm-serve; X=$HOME/models/pi-ext
BK=$C/old-2026-11-05/overnight2
[ -e "$BK/.installed" ] || { echo "nothing installed"; exit 1; }
cp -a "$BK/settings.json" "$BK/models.json" "$BK/interactive-shell.json" "$A/"
cp -a "$BK/local-agent-rules.md" "$C/"
cp -a "$BK/pi-local" "$BK/claude-local" "$HOME/bin/"
if [ -e "$BK/web-search.json" ]; then cp -a "$BK/web-search.json" "$A/"; else rm -f "$A/web-search.json"; fi
rm -f "$A/extensions/pi-ext"
for d in "$X"/skills/*/; do [ -L "$A/skills/$(basename "$d")" ] && rm "$A/skills/$(basename "$d")"; done
for d in "$X"/*/; do n=$(basename "$d"); [ -L "$A/extensions/$n" ] && rm "$A/extensions/$n"; done   # old layout
rm "$BK/.installed"
echo "rolled back (pi-plan constant-prompt patch stays; its backup: $C/old-2026-11-04/pi-plan-index.ts.before-overnight2.bak)"
