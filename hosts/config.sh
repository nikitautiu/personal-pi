# Sourced by hosts/*/install.sh. Inputs come from a flag, then the environment, then a --config file (KEY=value
# lines, read, never sourced), then the default, as in ../install.sh. A config file may hold keys for other
# installers (machines/*.env serve all three); each installer reads only its own.
declare -A CFG=()
cfg_load() {   # cfg_load FILE: every KEY=value line into CFG
  local line k v
  [ -f "$1" ] || { echo "no config file $1" >&2; exit 2; }
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%%[[:space:]]#*}; [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^([A-Z0-9_]+)=(.*)$ ]] || { echo "$1: not KEY=value: $line" >&2; exit 2; }
    k=${BASH_REMATCH[1]}; v=${BASH_REMATCH[2]}; v=${v#\"}; v=${v%\"}; CFG[$k]=$v
  done < "$1"
}
cfg() {   # cfg KEY FLAG_VALUE_OR_EMPTY_IF_UNSET HAS_FLAG(0|1) DEFAULT -> prints the value
  local k=$1 flag=$2 has=$3 def=$4
  if [ "$has" = 1 ]; then printf '%s' "$flag"
  elif [ -n "${!k+x}" ]; then printf '%s' "${!k}"
  elif [ -n "${CFG[$k]+x}" ]; then printf '%s' "${CFG[$k]}"
  else printf '%s' "$def"; fi
}
check_listen() {   # check_listen WHO "ADDR ...": addresses only, never all interfaces
  local a
  for a in $2; do
    case $a in 0.0.0.0|::|'*'|'[::]') echo "$1: refusing to listen on $a (list the addresses)" >&2; exit 2 ;; esac
  done
}
