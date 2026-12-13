#!/usr/bin/env bash
# Abort (exit 1) if a secret appears in a directory tree (default: this repo, without .git and submodules):
#   - the desktop's TabbyAPI key value (read from ~/.config/llm-serve/api_tokens.yml here, compared in Python,
#     never printed; skipped when that file doesn't exist, e.g. on the laptop); likewise the values of the
#     OpenRouter key (~/.config/pi/openrouter.key) and the Crawl4AI token (~/.config/pi/crawl4ai.token or the web
#     host's ~/.config/crawl4ai/env)
#   - key-like assignments: api_key: <20+ chars>, secret_key: <16+ hex>, Bearer <20+ chars>, sk-<20+ chars>
# Prints only file:line and the kind of match, never the matched text.
# Usage: tools/secret-scan.sh [dir] ; SECRET_SCAN_KEYFILE overrides the key file (tests).
set -euo pipefail
DIR=${1:-$(cd "$(dirname "$0")/.." && pwd)}
python3 -I - "$DIR" "${SECRET_SCAN_KEYFILE:-$HOME/.config/llm-serve/api_tokens.yml}" <<'PY'
import os, re, sys
root, keyfile = sys.argv[1], sys.argv[2]
key = None
try:
    m = re.search(r"^api_key:\s*(\S+)", open(keyfile).read(), re.M)
    key = m.group(1) if m else None
except OSError:
    pass
values = {"THE API KEY": key}
def value(kind, path, rx=None):
    try: t = open(os.path.expanduser(path)).read()
    except OSError: return
    v = (re.search(rx, t, re.M).group(1) if rx and re.search(rx, t, re.M) else t.strip()) if t.strip() else None
    if v and len(v) >= 12: values[kind] = v
if not os.environ.get("SECRET_SCAN_KEYFILE"):   # tests point the scan at a fake key file only
    value("THE OPENROUTER KEY", "~/.config/pi/openrouter.key")
    value("THE CRAWL4AI TOKEN COPY", "~/.config/pi/crawl4ai.token")
    value("THE CRAWL4AI TOKEN", "~/.config/crawl4ai/env", r"^CRAWL4AI_API_TOKEN=(\S+)")
PATTERNS = [("api_key value", re.compile(r"api_key\s*[:=]\s*['\"]?[A-Za-z0-9_\-]{20,}")),
            ("secret_key value", re.compile(r"secret_key\s*[:=]\s*['\"]?[0-9a-fA-F]{16,}")),
            ("bearer token", re.compile(r"Bearer [A-Za-z0-9_\-\.]{20,}")),
            ("sk- token", re.compile(r"\bsk-[A-Za-z0-9_\-]{20,}"))]
hits = 0
for dp, dirs, files in os.walk(root):
    dirs[:] = [d for d in dirs if d != ".git" and not os.path.exists(os.path.join(dp, d, ".git"))]
    for f in files:
        p = os.path.join(dp, f)
        try:
            text = open(p, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        for n, line in enumerate(text.splitlines(), 1):
            kinds = [k for k, rx in PATTERNS if rx.search(line)]
            kinds += [k for k, v in values.items() if v and v in line]
            for k in kinds:
                hits += 1
                print(f"secret-scan: {os.path.relpath(p, root)}:{n}: {k}", file=sys.stderr)
if hits:
    print(f"secret-scan: {hits} hit(s) - not safe to commit", file=sys.stderr); sys.exit(1)
print("secret-scan: clean")
PY
