#!/usr/bin/env bash
# Install this repo as the local pi setup. Clone it anywhere, run ./install.sh; after `git pull`, run it again.
#
#   ./install.sh [machine] [--yes]          machine = machines/<machine>.env; default: the profile whose
#   ./install.sh [machine] --check          report drift (installed pi config vs what this would write, pi
#                                           version, package pins, npm patches) without changing anything
#                                           MACHINE_HOSTNAME is `uname -n` (machines/README.md)
#   overrides (one release, then profiles only): [--host H] [--port P] [--desktop|--remote|--remote-only]
#                                                [--services searxng,crawl4ai]
#
# The profile's ROLES say what this machine is: pi (this script), llm-host (hosts/llm/install.sh), web-host
# (hosts/web/install.sh). LLM_URL empty = remote-only; WEB_HOST = where pi's SearXNG/Crawl4AI are.
#
# The repo is one pi package (package.json: extensions in load order + skills). settings.json lists it as a local
# package ("~/<path to this repo>"), so pi loads it in place: no copies, no extension links. What it does:
#   1. installs pi if missing (asks first unless --yes)
#   2. backs up ~/.pi/agent config files into ~/.pi/agent/backup-<time>/
#   3. settings.json = config/settings.json + this repo as the FIRST package (its request hooks must run before the
#      npm packages', e.g. pi-prefix-cache-compaction captures the final request); keeps this machine's pi-guard
#      project approvals and pi's changelog state
#   4. models.json from config/models.json.template: server address + API key command for this machine
#   5. ~/.pi/agent/AGENTS.md -> config/AGENTS.md (the rules; one link, edits are live), web-search.json,
#      pi-prefix-cache-compaction.json, interactive-shell.json (desktop), harness tag, git hooks
#   6. removes the old layout (extension/skill links, the copied pi-plan), installs packages, applies npm patches,
#      tests the connection
# Desktop = the machine running llm-serve (has ~/.config/llm-serve/api_tokens.yml): server 127.0.0.1, key read from
# that file at request time, SearXNG on, /spawn children via ~/bin/pi-child. Other machines: --host, key stored once
# in ~/.config/pi-local-llm/api_key (mode 600; asked for, or $LLM_API_KEY). No key is ever written into this repo.
# --remote-only (a machine without the desktop's Tabby, e.g. the Deck): no Tabby key, no local-* providers, the
# default model is the `deepseek` preset (config/agents/models.json); the OpenRouter key goes in
# ~/.config/llm-serve/openrouter.key (only the key, chmod 600) and is tested at the end.
# --services: rootless podman services for the web tools, started on first use, never at login
# (hosts/web/install.sh: SearXNG 127.0.0.1:18731, Crawl4AI 127.0.0.1:11235; 10 idle minutes stop them).
# web-search.json gets a service's URL when it is installed (~/.config/containers/systemd/NAME.container).
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
AGENT=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}
SERVER_KEYS=$HOME/.config/llm-serve/api_tokens.yml
HOST=""; PORT=8183; YES=0; MODE=auto; SERVICES=""; PROFILE=""; CHECK=0
while [ $# -gt 0 ]; do
  case $1 in
    --host) HOST=$2; shift 2 ;;
    --port) PORT=$2; shift 2 ;;
    --desktop) MODE=desktop; shift ;;
    --remote) MODE=remote; shift ;;
    --remote-only) MODE=remote-only; shift ;;
    --services) SERVICES=$2; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --check) CHECK=1; YES=1; shift ;;
    -h|--help) sed -n '2,37p' "$0"; exit 0 ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) PROFILE=$1; shift ;;
  esac
done
# machine profile (machines/<name>.env, no secrets); the flags above override it
PROFILE_FILE=""
if [ -n "$PROFILE" ]; then
  PROFILE_FILE=$HERE/machines/$PROFILE.env
  [ -f "$PROFILE_FILE" ] || { echo "no profile $PROFILE_FILE (see machines/README.md)" >&2; exit 2; }
else
  for f in "$HERE"/machines/*.env; do
    [ "$(sed -n 's/^MACHINE_HOSTNAME=\([^ #]*\).*/\1/p' "$f")" = "$(uname -n)" ] && PROFILE_FILE=$f
  done
fi
ROLES="pi"; LLM_URL=""; LLM_KEY=""; DEFAULT_PRESET=""; WEB_HOST=""; WEB_ALLOW=""; WEB_SERVICES=""; WEB_LISTEN=""
PROFILE_URL=""
if [ -n "$PROFILE_FILE" ]; then
  # shellcheck source=/dev/null
  . "$PROFILE_FILE"
  if [ "$MODE" = auto ] && [ -z "$HOST" ]; then
    if [ -z "$LLM_URL" ]; then MODE=remote-only
    elif [ "$LLM_KEY" = server-file ]; then MODE=desktop; PROFILE_URL=$LLM_URL
    else MODE=remote; PROFILE_URL=$LLM_URL; fi
  fi
  case " $ROLES " in *" web-host "*) [ -n "$SERVICES" ] || SERVICES=${WEB_SERVICES// /,} ;; esac
  echo "profile: $(basename "$PROFILE_FILE" .env) (roles: $ROLES)"
else
  echo "note: no machine profile for $(uname -n) (machines/README.md); using flags / auto-detection" >&2
fi
if [ "$MODE" = auto ]; then
  if [ -z "$HOST" ] && [ -f "$SERVER_KEYS" ]; then MODE=desktop; else MODE=remote; fi
fi
[ "$MODE" = desktop ] && HOST=${HOST:-127.0.0.1} || HOST=${HOST:-192.168.10.238}
BASE_URL=${PROFILE_URL:-http://$HOST:$PORT/v1}
STAMP=$(date +%Y%m%dT%H%M%S)
confirm() { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " a; [[ $a =~ ^[Yy] ]]; }
ORKEY=$HOME/.config/llm-serve/openrouter.key
if [ "$MODE" = remote-only ]; then echo "mode: remote-only (OpenRouter), repo: $HERE"; else echo "mode: $MODE, server: $BASE_URL, repo: $HERE"; fi

# 1. pi
export PATH=$HOME/.local/bin:$PATH
if [ "$CHECK" = 1 ] && ! command -v pi >/dev/null 2>&1; then echo "DRIFT: pi is not installed"; exit 1; fi
if ! command -v pi >/dev/null 2>&1; then
  if confirm "pi is not installed. Install it now (curl -fsSL https://pi.dev/install.sh | sh)?"; then
    curl -fsSL https://pi.dev/install.sh | sh
    export PATH=$HOME/.local/bin:$PATH
    command -v pi >/dev/null || { echo "pi still not on PATH; open a new shell and rerun" >&2; exit 1; }
  else
    echo "pi is required; aborting" >&2; exit 1
  fi
fi
DRIFT=0
PIN=$(tr -d ' \n' < "$HERE/config/pi-version")
if [ "$(pi --version)" != "$PIN" ] && [ "$CHECK" = 1 ]; then echo "DRIFT: pi $(pi --version) != pinned $PIN"; DRIFT=1
elif [ "$(pi --version)" != "$PIN" ]; then
  if confirm "pi $(pi --version) is installed; this repo is tested on $PIN. Switch to $PIN (tools/pi-pin.sh)?"; then
    "$HERE/tools/pi-pin.sh" "$PIN" || echo "warning: could not switch to pi $PIN" >&2
  else echo "warning: pi $(pi --version) != tested $PIN (config/pi-version)" >&2; fi
fi
echo "pi $(pi --version)"

# 2. API key: desktop reads the server's key file at request time; elsewhere it's stored once
if [ "$MODE" = remote-only ]; then
  KEY=""; KEY_CMD=""
elif [ "$MODE" = desktop ]; then
  KEY_CMD="!sed -n 's/^api_key: *//p' $SERVER_KEYS"
  KEY=$(sed -n 's/^api_key: *//p' "$SERVER_KEYS")
else
  KEYDIR=$HOME/.config/pi-local-llm; KEYFILE=$KEYDIR/api_key
  if [ "$CHECK" = 1 ]; then KEY=""; KEY_CMD="!cat $KEYFILE"; [ -s "$KEYFILE" ] || { echo "DRIFT: no stored key $KEYFILE"; DRIFT=1; }; fi
fi
if [ "$MODE" = remote ] && [ "$CHECK" = 0 ]; then
  mkdir -p "$KEYDIR"; chmod 700 "$KEYDIR"
  if [ -n "${LLM_API_KEY:-}" ]; then KEY=$LLM_API_KEY
  elif [ -s "$KEYFILE" ] && ! { [ "$YES" = 0 ] && confirm "API key already stored in $KEYFILE. Replace it?"; }; then KEY=$(cat "$KEYFILE")
  else read -r -s -p "TabbyAPI api_key (from ~/.config/llm-serve/api_tokens.yml on the desktop): " KEY; echo; fi
  [ -n "$KEY" ] || { echo "empty key; aborting" >&2; exit 1; }
  ( umask 077; printf '%s\n' "$KEY" > "$KEYFILE" )
  KEY_CMD="!cat $KEYFILE"
fi

# 3. backup (check mode: no backup; files are written to a temp dir OUT and compared with $AGENT)
if [ "$CHECK" = 1 ]; then BK=$AGENT
  if [ -n "${PI_INSTALL_OUT:-}" ]; then OUT=$PI_INSTALL_OUT; mkdir -p "$OUT"   # tests: keep what would be written
  else OUT=$(mktemp -d); trap 'rm -rf "$OUT"' EXIT; fi
else
OUT=$AGENT
mkdir -p "$AGENT"
BK=$AGENT/backup-$STAMP; mkdir -p "$BK"
for f in settings.json models.json AGENTS.md web-search.json pi-prefix-cache-compaction.json interactive-shell.json keybindings.json; do
  [ -e "$AGENT/$f" ] || [ -L "$AGENT/$f" ] && cp -P "$AGENT/$f" "$BK/" || true
done
echo "backup: $BK"
fi

# 4. settings.json + models.json
REPO_REF=$HERE; case $HERE in "$HOME"/*) REPO_REF="~/${HERE#"$HOME"/}" ;; esac
python3 -I - "$HERE" "$OUT" "$BK" "$REPO_REF" "$BASE_URL" "$KEY_CMD" "$MODE" "$DEFAULT_PRESET" <<'PY'
import json, os, sys
here, agent, bk, repo_ref, base_url, key_cmd, mode, preset = sys.argv[1:9]
s = json.load(open(f"{here}/config/settings.json"))
old = {}
try: old = json.load(open(f"{bk}/settings.json"))
except (OSError, ValueError): pass
for k in ("lastChangelogVersion", "extensionChangelogVersions"):          # pi's own state on this machine
    if k in old: s[k] = old[k]
projects = old.get("guard", {}).get("projects")                         # "always allow in this project"
if projects: s.setdefault("guard", {})["projects"] = projects
auto = old.get("guard", {}).get("autoProjects")                         # auto mode per project (/guard auto)
if auto: s.setdefault("guard", {})["autoProjects"] = auto
local = lambda p: isinstance(p, str) and not p.startswith(("npm:", "git:", "github:", "http:", "https:", "ssh:"))
s["packages"] = [repo_ref] + [p for p in s.get("packages", []) if not local(p)]
preset = preset or ("deepseek" if mode == "remote-only" else "")   # no local server: a remote preset
if preset and preset != "local":
    ds = json.load(open(f"{here}/config/agents/models.json"))["models"][preset]
    s["defaultProvider"], s["defaultModel"] = ds["provider"], ds["model"]
json.dump(s, open(f"{agent}/settings.json", "w"), indent=2); open(f"{agent}/settings.json", "a").write("\n")
m = json.load(open(f"{here}/config/models.json.template"))
if mode == "remote-only":
    m["providers"] = {k: v for k, v in m["providers"].items() if not k.startswith("local-")}
for name, p in m["providers"].items():
    if name.startswith("local-"):          # remote-* (OpenRouter) keep their own URL and key command
        p["baseUrl"] = base_url; p["apiKey"] = key_cmd
json.dump(m, open(f"{agent}/models.json", "w"), indent=2); open(f"{agent}/models.json", "a").write("\n")
os.chmod(f"{agent}/settings.json", 0o600); os.chmod(f"{agent}/models.json", 0o600)
print(f"settings: package {repo_ref} first; kept {len(projects or {})} project approval set(s)")
PY

# 5. rules link, other config, harness tag, hooks
[ "$CHECK" = 1 ] || ln -sfn "$HERE/config/AGENTS.md" "$AGENT/AGENTS.md"
cp "$HERE/config/pi-prefix-cache-compaction.json" "$OUT/"
cp "$HERE/config/keybindings.json" "$OUT/"   # ctrl+backspace deletes a word, as in Claude Code
# host roles of this machine (profile ROLES), before web-search.json below
[ "$CHECK" = 1 ] || case " $ROLES " in *" llm-host "*)
  if [ -x "$HERE/hosts/llm/install.sh" ]; then "$HERE/hosts/llm/install.sh" || echo "warning: llm host not installed" >&2; fi ;;
esac
if [ -n "$SERVICES" ] && [ "$CHECK" = 0 ]; then
  WEB_LISTEN="$WEB_LISTEN" "$HERE/hosts/web/install.sh" ${SERVICES//,/ } || echo "warning: web services not installed" >&2
fi
# web-search.json: with a profile, SearXNG/Crawl4AI at WEB_HOST (none when empty); without one, only services
# installed on this machine. fetchContent.curl needs curl-impersonate
python3 -I - "$HERE/config/web-search.json" "$OUT/web-search.json" "$PROFILE_FILE" "$WEB_HOST" "$WEB_ALLOW" <<'PY'
import json, os, shutil, sys, urllib.parse
d = json.load(open(sys.argv[1]))
profile, web_host, allow = sys.argv[3], sys.argv[4], sys.argv[5].split()
def drop(*keys):
    for k in keys: d.pop(k, None)
if profile:
    if not web_host:
        drop("searxngBaseUrl", "crawl4aiBaseUrl", "crawl4aiApiToken")
    else:
        for k in ("searxngBaseUrl", "crawl4aiBaseUrl"):
            if k in d: d[k] = f"http://{web_host}:{urllib.parse.urlsplit(d[k]).port}"
        if not os.path.exists(os.path.expanduser("~/.config/crawl4ai/env")):
            drop("crawl4aiBaseUrl", "crawl4aiApiToken")
            print(f"note: no Crawl4AI token (~/.config/crawl4ai/env); copy it from {web_host} to use its Crawl4AI")
        if allow: d.setdefault("ssrf", {})["allowRanges"] = allow   # non-loopback WEB_HOST: narrow ranges only
else:
    q = os.path.expanduser("~/.config/containers/systemd")
    if not os.path.exists(f"{q}/searxng.container"): drop("searxngBaseUrl")
    if not os.path.exists(f"{q}/crawl4ai.container"): drop("crawl4aiBaseUrl", "crawl4aiApiToken")
cmd = (d.get("fetchContent") or {}).get("curl")
if cmd and not shutil.which(cmd if isinstance(cmd, str) else cmd[0]):
    d["fetchContent"].pop("curl")   # a missing command would fail every page fetch
    print(f"note: {cmd} not found (install curl-impersonate, e.g. pacman -S curl-impersonate); page fetches use Node's fetch")
json.dump(d, open(sys.argv[2], "w"), indent=2); open(sys.argv[2], "a").write("\n")
PY
if [ "$MODE" = desktop ]; then
  # agent types (config/agents/): launcher + old pi-child alias, generated spawn config
  if [ -x "$HOME/bin/pi-local" ]; then
    if [ "$CHECK" = 0 ]; then ln -sfn "$HERE/tools/pi-agent" "$HOME/bin/pi-agent"; ln -sfn "$HERE/tools/pi-agent" "$HOME/bin/pi-child"; fi
    cp "$HERE/config/interactive-shell.json" "$OUT/interactive-shell.json"
  fi
fi
if [ "$CHECK" = 1 ]; then
  python3 -I - "$OUT" "$AGENT" <<'PY' || DRIFT=1
import json, os, sys
out, agent = sys.argv[1:3]
PI_STATE = {"lastChangelogVersion", "extensionChangelogVersions"}   # pi's own per-machine state
bad = 0
for f in sorted(os.listdir(out)):
    want, have = json.load(open(f"{out}/{f}")), None
    try: have = json.load(open(f"{agent}/{f}"))
    except (OSError, ValueError): pass
    if isinstance(want, dict) and isinstance(have, dict):
        for k in PI_STATE: want.pop(k, None); have.pop(k, None)
    if have is None:
        bad = 1; print(f"DRIFT: {f} (missing)")
    elif want != have:
        bad = 1; keys = sorted(k for k in set(want) | set(have) if want.get(k) != have.get(k)) if isinstance(want, dict) and isinstance(have, dict) else []
        print(f"DRIFT: {f}" + (f" (keys: {', '.join(keys[:8])})" if keys else ""))
sys.exit(bad)
PY
  [ "$(readlink "$AGENT/AGENTS.md")" = "$HERE/config/AGENTS.md" ] || { echo "DRIFT: $AGENT/AGENTS.md is not the link to config/AGENTS.md"; DRIFT=1; }
  CHECK_PACKAGES=1
fi
if [ "$CHECK" = 0 ]; then
# remote models (OpenRouter, any machine): ~/bin/pi-remote; the key file is yours to create (see README)
if [ -d "$HOME/bin" ]; then ln -sfn "$HERE/tools/pi-remote" "$HOME/bin/pi-remote"
else echo "note: no ~/bin, start remote sessions with $HERE/tools/pi-remote"; fi
[ -s "$AGENT/harness-tag" ] || python3 -I -c "import secrets,string;print(''.join(secrets.choice(string.digits+string.ascii_lowercase) for _ in range(4)))" > "$AGENT/harness-tag"
[ -d "$HERE/.git" ] && git -C "$HERE" config core.hooksPath .githooks

# 6. old layout: extension/skill links and the copied pi-plan (all now inside the package)
for l in "$AGENT"/extensions/* "$AGENT"/skills/*; do
  [ -L "$l" ] || continue
  case $(readlink "$l") in */pi-ext|*/pi-ext/*|"$HERE"|"$HERE"/*) rm "$l"; echo "removed old link $l" ;; esac
done
if [ -d "$AGENT/extensions/pi-plan" ] && [ ! -L "$AGENT/extensions/pi-plan" ]; then
  mv "$AGENT/extensions/pi-plan" "$BK/extensions-pi-plan"; echo "moved the old pi-plan copy to $BK"
fi
fi   # CHECK = 0

# packages: every entry is pinned (npm:name@version); a missing one, or one at another version, is installed at its pin
MISSING=$(python3 -I - "$AGENT" "$OUT" <<'PY'
import json, os, re, sys
agent, out = sys.argv[1:3]
for p in json.load(open(f"{out}/settings.json")).get("packages", []):
    if isinstance(p, str) and p.startswith("npm:"):
        name = re.sub(r"(?<=.)@[^/@]*$", "", p[4:])
        pin = p[4 + len(name) + 1:] if p[4 + len(name):].startswith("@") else ""
        f = f"{agent}/npm/node_modules/{name}/package.json"
        if not os.path.exists(f) or (pin and json.load(open(f)).get("version") != pin): print(p)
PY
)
if [ "$CHECK" = 1 ]; then
  for src in $MISSING; do echo "DRIFT: package $src missing or not at its pin"; DRIFT=1; done
  for d in "$HERE"/npm-patches/*/; do
    r=$(PI_NPM_DIR="$AGENT/npm/node_modules" "$d/apply.sh" 2>&1 | tail -1 || true); case $r in OK:*) ;; *) echo "DRIFT: $(basename "$d"): $r"; DRIFT=1 ;; esac
  done
  [ "$DRIFT" = 0 ] && echo "check: no drift ($(basename "${PROFILE_FILE:-none}" .env), pi $(pi --version))"
  exit "$DRIFT"
fi
if [ -n "$MISSING" ]; then
  echo "installing packages (missing or not at their pinned version): $(echo $MISSING)"
  # pinned (npm:x@1.2.3) one by one with pi install (pi update skips pinned versions: a fresh machine got them only
  # at first start, after the npm patches below had been skipped); unpinned ones with pi update
  for src in $MISSING; do
    case $src in npm:?*@*) pi install "$src" </dev/null >/dev/null || echo "warning: pi install $src failed" >&2 ;; esac
  done
  pi update --extensions </dev/null >/dev/null || echo "warning: 'pi update' failed; packages will install on first start" >&2
else
  echo "packages: all at their pinned versions (to update one: change its pin in config/settings.json, rerun)"
fi
for d in "$HERE"/npm-patches/*/; do
  PI_NPM_DIR="$AGENT/npm/node_modules" "$d/apply.sh" --apply || echo "warning: $(basename "$d") patches not applied" >&2
done

if [ "$MODE" = remote-only ]; then
  if [ ! -s "$ORKEY" ]; then echo "WARNING: no OpenRouter key: put it in $ORKEY (only the key, chmod 600)" >&2
  elif printf "Authorization: Bearer %s\n" "$(tr -d ' \n' < "$ORKEY")" | curl -fsS -m 10 -H @- https://openrouter.ai/api/v1/key >/dev/null; then
    echo "OK: OpenRouter key accepted."
  else echo "WARNING: OpenRouter did not accept the key in $ORKEY (or is unreachable)" >&2; fi
  cat <<EOF

Done. Start pi with: pi   (DeepSeek, the default here; pi-remote --preset glm for GLM)
The first prompt in a project asks before anything is sent to OpenRouter (pi-guard remote_model).
Update: git -C $HERE pull && $HERE/install.sh
EOF
  exit 0
fi
echo "testing $BASE_URL ..."
if curl -fsS -m 5 -H "Authorization: Bearer $KEY" "$BASE_URL/models" >/dev/null; then
  echo "OK: server reachable and key accepted."
else
  echo "WARNING: could not reach $BASE_URL with that key (server running? LAN address? key?)" >&2
fi
cat <<EOF

Done. Start pi with:
  pi --provider local-128k --model qwen3.8-27b    # matches the desktop server llm-serve@<model>-128k (daily)
  pi --provider local-<ctx>k --model qwen3.8-27b  # any other server size, 64k..256k in 16K steps
Update: git -C $HERE pull && $HERE/install.sh
EOF
