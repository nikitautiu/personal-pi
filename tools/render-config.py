#!/usr/bin/env python3
"""Render this machine's pi config from the repo templates and the install inputs (docs/spec.md, "pi installer").

    tools/render-config.py render OUT_DIR      write settings.json, models.json, web-search.json,
                                               keybindings.json, pi-prefix-cache-compaction.json
    tools/render-config.py approvals           exit 3 (and list them) when pi-guard approvals saved on this machine
                                               are not in the repo yet
    tools/render-config.py compare OUT_DIR     exit 1 (and list the files and keys) when the live config differs

Pure: reads the repo, the inputs and the live pi config (pi's own state and approvals to keep); writes only OUT_DIR.
Inputs come from the environment, already resolved by install.sh (flags > environment > --config file > defaults):
  TABBY_URL, TABBY_KEY_FILE            a Tabby endpoint (empty URL = none)
  OPENROUTER_KEY_FILE                  OpenRouter models when this file exists
  OPENCODE_KEY_FILE                    OpenCode Go models when this file exists (or auth.json has an opencode-go
                                       credential from /login: then the provider entry carries only modelOverrides)
  FEATHERLESS_KEY_FILE                 Featherless models when this file exists
  WEB_SEARCH_URL                       SearXNG (empty = none: Exa)
  CRAWL4AI_URL, CRAWL4AI_TOKEN_FILE    Crawl4AI (needs the token file)
  DEFAULT_MODEL                        a preset of config/agents/models.json (empty = the first available)
  PI_AGENT_DIR                         the live pi config dir; REPO_REF the repo path as pi should see it (~/...)
Derived: providers, key commands (tools/keyfile), default model, SSRF allowance (resolved addresses of web hosts
that are not loopback).
"""
import ipaddress, json, os, re, shlex, shutil, socket, sys, urllib.parse

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import agents  # noqa: E402

ROOT = agents.ROOT
CONFIG = os.path.join(ROOT, "config")
PI_STATE = ("lastChangelogVersion", "extensionChangelogVersions")   # pi's own per-machine state
RENDERED = ".pi-config/rendered-settings.json"                       # in the live dir: what the last install wrote
HELPER_ROLES = ("scout", "worker", "answer")
HELPER_MODEL_OPENROUTER = "remote-zdr/deepseek/deepseek-v4.1-flash-1214"
HELPER_MODEL_OPENCODE = "opencode-go/deepseek-v4.1-flash"
env = lambda k: os.environ.get(k, "").strip()
notes = []


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump(path, data, mode=None):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2); f.write("\n")
    if mode: os.chmod(path, mode)


def exists(path):
    p = os.path.expanduser(path) if path else ""
    return bool(p) and os.path.isfile(p) and os.path.getsize(p) > 0


def shell_path(path):
    """A path for a `!command`: ~ stays expandable, the rest is quoted when needed."""
    return "~/" + shlex.quote(path[2:]) if path.startswith("~/") else shlex.quote(path)


def key_command(path, name=""):
    keyfile = f"{env('REPO_REF') or ROOT}/tools/keyfile"
    return f"!{shell_path(keyfile)} {shell_path(path)}" + (f" {name}" if name else "")


def live_settings():
    try: return load(os.path.join(env("PI_AGENT_DIR"), "settings.json"))
    except (OSError, ValueError): return {}


def presets():
    return agents.models()["models"]


def auth_providers():
    """Provider ids with a stored credential in the live pi dir's auth.json (/login); empty when none."""
    try:
        d = load(os.path.join(env("PI_AGENT_DIR"), "auth.json"))
        return set(d.keys()) if isinstance(d, dict) else set()
    except Exception:
        return set()


def models(tabby, openrouter, featherless, opencode):
    m = load(os.path.join(CONFIG, "models.json.template"))
    provs = {}
    for name, p in m["providers"].items():
        if name == "tabby":
            if not tabby: continue
            p["baseUrl"] = env("TABBY_URL")
            p["apiKey"] = key_command(env("TABBY_KEY_FILE"), "api_key")
        elif name == "featherless":
            if not featherless: continue
            p["apiKey"] = key_command(env("FEATHERLESS_KEY_FILE"))
        elif name == "opencode-go":
            if not opencode: continue
            if exists(env("OPENCODE_KEY_FILE")):
                p["apiKey"] = key_command(env("OPENCODE_KEY_FILE"))
            else:
                p.pop("apiKey", None)   # /login opencode-go: auth.json credential, keep only modelOverrides
        elif name.startswith("remote-"):
            if not openrouter: continue
            p["apiKey"] = key_command(env("OPENROUTER_KEY_FILE"))
        provs[name] = p
    m["providers"] = provs
    return m


def preset_model(name, tabby, openrouter, opencode):
    p = presets().get(name)
    if not p: return None
    if p.get("location") == "local":                         # the Tabby provider's model
        return ("tabby", load(os.path.join(CONFIG, "models.json.template"))["providers"]["tabby"]["models"][0]["id"]) if tabby else None
    if p.get("provider") == "opencode-go":
        return (p["provider"], p["model"]) if opencode else None
    return (p["provider"], p["model"]) if openrouter else None


def default_model(tabby, openrouter, opencode):
    want = env("DEFAULT_MODEL")
    if want:
        got = preset_model(want, tabby, openrouter, opencode)
        if got: return got
        notes.append(f"default model {want!r} is not available here; using the first available one")
    for name in presets():
        got = preset_model(name, tabby, openrouter, opencode)
        if got: return got
    return None


def helper_overrides(openrouter, opencode):
    """Global scout/worker/answer default: OpenRouter DeepSeek Flash, else Go DeepSeek Flash, else frontmatter."""
    if openrouter:
        model = HELPER_MODEL_OPENROUTER
    elif opencode:
        model = HELPER_MODEL_OPENCODE
    else:
        return None
    return {name: {"model": model} for name in HELPER_ROLES}


def settings(tabby, openrouter, opencode):
    s = load(os.path.join(CONFIG, "settings.json"))
    old = live_settings()
    for k in PI_STATE:
        if k in old: s[k] = old[k]
    for k in ("projects", "autoProjects"):                   # per-project approvals and auto mode stay per machine
        v = old.get("guard", {}).get(k)
        if v: s.setdefault("guard", {})[k] = v
    local = lambda p: isinstance(p, str) and not p.startswith(("npm:", "git:", "github:", "http:", "https:", "ssh:"))
    s["packages"] = [env("REPO_REF") or ROOT] + [p for p in s.get("packages", []) if not local(p)]
    sub = s.setdefault("subagents", {})
    ov = helper_overrides(openrouter, opencode)
    if ov: sub["agentOverrides"] = ov
    else: sub.pop("agentOverrides", None)                 # no hosted provider: keep frontmatter local model
    d = default_model(tabby, openrouter, opencode)
    if d: s["defaultProvider"], s["defaultModel"] = d
    return s


def resolved(url):
    """Addresses pi-web-access must be allowed to reach for this URL ([] for loopback); None when unresolvable."""
    host = urllib.parse.urlsplit(url).hostname or ""
    if host in ("localhost", ""): return []
    try:
        ip = ipaddress.ip_address(host)
        return [] if ip.is_loopback else [f"{ip}/{ip.max_prefixlen}"]
    except ValueError:
        pass
    try:
        ips = sorted({ipaddress.ip_address(a[4][0]) for a in socket.getaddrinfo(host, None)}, key=str)
    except OSError:
        return None
    return [f"{ip}/{ip.max_prefixlen}" for ip in ips if not ip.is_loopback]


def web_search():
    d = load(os.path.join(CONFIG, "web-search.json"))
    for k in ("searxngBaseUrl", "crawl4aiBaseUrl", "crawl4aiApiToken", "ssrf"):
        d.pop(k, None)
    urls = []
    if env("WEB_SEARCH_URL"):
        d["searxngBaseUrl"] = env("WEB_SEARCH_URL").rstrip("/"); urls.append(d["searxngBaseUrl"])
    if env("CRAWL4AI_URL"):
        if exists(env("CRAWL4AI_TOKEN_FILE")):
            d["crawl4aiBaseUrl"] = env("CRAWL4AI_URL").rstrip("/"); urls.append(d["crawl4aiBaseUrl"])
            d["crawl4aiApiToken"] = key_command(env("CRAWL4AI_TOKEN_FILE"), "CRAWL4AI_API_TOKEN")
        else:
            notes.append(f"Crawl4AI left out: no token file {env('CRAWL4AI_TOKEN_FILE')}")
    allow = []
    for u in urls:
        r = resolved(u)
        if r is None: notes.append(f"cannot resolve {urllib.parse.urlsplit(u).hostname}; pi will fall back (Exa / plain fetch)")
        else: allow += [a for a in r if a not in allow]
    if allow: d["ssrf"] = {"allowRanges": allow}
    cmd = (d.get("fetchContent") or {}).get("curl")
    if cmd and not shutil.which(cmd if isinstance(cmd, str) else cmd[0]):
        d["fetchContent"].pop("curl")                            # a missing command would fail every page fetch
        notes.append(f"{cmd} not found (curl-impersonate); page fetches use Node's fetch")
    return d



def render(out):
    os.makedirs(out, exist_ok=True)
    tabby = bool(env("TABBY_URL"))
    if tabby and not exists(env("TABBY_KEY_FILE")):
        notes.append(f"Tabby key file {env('TABBY_KEY_FILE') or '(none given)'} is missing; requests to Tabby will fail")
    openrouter = exists(env("OPENROUTER_KEY_FILE"))
    featherless = exists(env("FEATHERLESS_KEY_FILE"))
    opencode = exists(env("OPENCODE_KEY_FILE")) or bool({"opencode-go", "opencode"} & auth_providers())
    if not tabby and not openrouter and not featherless and not opencode:
        notes.append("no models configured: put an OpenRouter key in ~/.config/pi/openrouter.key (mode 600), "
                     "an OpenCode Go key in ~/.config/pi/opencode.key, a Featherless key in "
                     "~/.config/pi/featherless.key, or pass --tabby-url / --tabby-key-file, then rerun")
    dump(f"{out}/settings.json", settings(tabby, openrouter, opencode), 0o600)
    dump(f"{out}/models.json", models(tabby, openrouter, featherless, opencode), 0o600)
    dump(f"{out}/web-search.json", web_search())
    for f in ("keybindings.json", "pi-prefix-cache-compaction.json"):
        shutil.copy(os.path.join(CONFIG, f), f"{out}/{f}")
    for n in notes: print(f"note: {n}")


def flatten(rules):
    return {(tool, pat): act for tool, r in (rules or {}).items() if isinstance(r, dict) for pat, act in r.items()}


def approvals():
    """Rules saved through pi-guard ("always", user scope) land in the live settings.json guard.rules; installing
    would replace them with the repo's. Compare with what the last install wrote (else with the repo)."""
    live = flatten(live_settings().get("guard", {}).get("rules"))
    try: base = flatten(load(os.path.join(env("PI_AGENT_DIR"), RENDERED)).get("guard", {}).get("rules"))
    except (OSError, ValueError): base = flatten(load(os.path.join(CONFIG, "settings.json")).get("guard", {}).get("rules"))
    new = sorted(f"{t}: {p!r} = {a}" for (t, p), a in live.items() if base.get((t, p)) != a)
    for n in new: print(f"  {n}")
    sys.exit(3 if new else 0)


def compare(out):
    live, bad = env("PI_AGENT_DIR"), 0
    for f in sorted(os.listdir(out)):
        want, have = load(f"{out}/{f}"), None
        try: have = load(f"{live}/{f}")
        except (OSError, ValueError): pass
        if have is None:
            bad = 1; print(f"DRIFT: {f} (missing)"); continue
        if isinstance(want, dict) and isinstance(have, dict):
            for k in PI_STATE: want.pop(k, None); have.pop(k, None)
        if want != have:
            bad = 1
            keys = sorted(k for k in set(want) | set(have) if want.get(k) != have.get(k)) \
                if isinstance(want, dict) and isinstance(have, dict) else []
            print(f"DRIFT: {f}" + (f" (keys: {', '.join(keys[:8])})" if keys else ""))
    sys.exit(bad)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "render": render(sys.argv[2])
    elif len(sys.argv) == 2 and sys.argv[1] == "approvals": approvals()
    elif len(sys.argv) == 3 and sys.argv[1] == "compare": compare(sys.argv[2])
    else: sys.exit(__doc__)
