"""Agent types for spawned pi helpers: config/agents/<name>.md (frontmatter + role prompt) and models.json.

Frontmatter follows Claude Code's agent fields where one exists (name, description, model, effort, tools,
disallowedTools, skills, isolation, maxTurns) plus ours (modes, spawn, nudge, systemPrompt: append|replace, agentsMd: true|false;
replace or agentsMd false = a lean type: minimal prompt, spawn only; maxTokens = output cap of a side call;
remote: false = the type can't be started on a remote model; remoteModel = the preset used when the parent session is
remote: a remote preset or `inherit` (the session's), absent = `model`; remoteMaxTurns = the cap when the helper runs
remote, absent = maxTurns).
`modes: side` = an in-process side call (extensions/_lib/side-call.ts), never a spawned process: replace = lean
(card prompt + input only), append = the parent's last request + one question. Side cards are not spawnable. Flat `key: value` lines (no YAML library),
lists comma-separated. `model` names a preset in models.json (location; remote: provider) or `inherit`.
A start may name another model: the key `<name>.<preset>` (delegate's `model` option) runs the card on that remote
preset, always with the user's approval; everything else stays the card's.
Shared by tools/gen-agents.py (generated pi-subagents agent files and AGENTS.md block); extensions/_lib/agents.ts reads
the same files.
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
AGENTS = os.environ.get("PI_AGENTS_DIR") or os.path.join(ROOT, "config", "agents")
LIST_FIELDS = {"tools", "disallowedTools", "skills", "modes"}
DEFAULTS = {"model": "inherit", "effort": "inherit", "tools": None, "disallowedTools": [], "skills": None,
            "isolation": None, "modes": ["spawn", "fork"], "spawn": "allow", "nudge": False,
            "systemPrompt": "append", "agentsMd": True, "maxTurns": None, "maxTokens": None, "remote": True,
            "remoteModel": None, "remoteMaxTurns": None}
EFFORTS = {"off", "low", "medium", "high", "inherit"}
KNOWN = set(DEFAULTS) | {"name", "description"}
SEP = "."     # <name>.<preset>; pi-guard keeps only [A-Za-z0-9._-] of a spawn key


def models():
    return json.load(open(os.path.join(AGENTS, "models.json"), encoding="utf-8"))


def parse(path, presets=None):
    text = open(path, encoding="utf-8").read()
    if not text.startswith("---\n"):
        raise ValueError(f"{path}: no frontmatter")
    head, _, body = text[4:].partition("\n---\n")
    meta = dict(DEFAULTS)
    for line in head.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        k, sep, v = line.partition(":")
        if not sep:
            raise ValueError(f"{path}: bad line {line!r}")
        k, v = k.strip(), v.strip()
        if k not in KNOWN:
            raise ValueError(f"{path}: unknown field {k!r}")
        if k in LIST_FIELDS:
            v = [x.strip() for x in v.split(",") if x.strip()]
        elif v in ("true", "false"):
            v = v == "true"
        meta[k] = v
    for k in ("name", "description"):
        if not meta.get(k):
            raise ValueError(f"{path}: missing {k}")
    presets = presets if presets is not None else models()["models"]
    if meta["model"] != "inherit" and meta["model"] not in presets:
        raise ValueError(f"{path}: model {meta['model']!r} is not a preset in models.json")
    if meta["effort"] not in EFFORTS:
        raise ValueError(f"{path}: effort must be one of {sorted(EFFORTS)}")
    if not meta["modes"] or set(meta["modes"]) - {"spawn", "fork", "side"}:
        raise ValueError(f"{path}: modes must be spawn and/or fork, or side")
    if "side" in meta["modes"] and len(meta["modes"]) > 1:
        raise ValueError(f"{path}: side is a mode of its own (an in-process call, not a process)")
    if meta["maxTokens"] is not None:
        if not str(meta["maxTokens"]).isdigit() or int(meta["maxTokens"]) < 1:
            raise ValueError(f"{path}: maxTokens must be a positive whole number")
        meta["maxTokens"] = int(meta["maxTokens"])
    if meta["isolation"] not in (None, "worktree"):
        raise ValueError(f"{path}: isolation must be worktree")
    if meta["isolation"] and "fork" in meta["modes"]:
        raise ValueError(f"{path}: isolation: worktree can't be combined with fork (the changed cwd reads cold)")
    if meta["systemPrompt"] not in ("append", "replace"):
        raise ValueError(f"{path}: systemPrompt must be append or replace")
    if meta["agentsMd"] not in (True, False):
        raise ValueError(f"{path}: agentsMd must be true or false")
    if meta["remote"] not in (True, False):
        raise ValueError(f"{path}: remote must be true or false")
    if meta["remoteModel"] is not None:
        remotes = [k for k, v in presets.items() if v.get("location") == "remote"]
        if meta["remoteModel"] != "inherit" and meta["remoteModel"] not in remotes:
            raise ValueError(f"{path}: remoteModel must be inherit or a remote preset ({', '.join(remotes)})")
        if meta["remote"] is False:
            raise ValueError(f"{path}: remoteModel on a type with remote: false")
    if SEP in meta["name"]:
        raise ValueError(f"{path}: no {SEP!r} in a name (it separates the model of a start)")
    meta["lean"] = meta["systemPrompt"] == "replace" or meta["agentsMd"] is False
    if meta["lean"] and "fork" in meta["modes"]:   # a side call's parent mode is append, so side is fine
        raise ValueError(f"{path}: a lean type (systemPrompt replace / agentsMd false) can't fork: a fork keeps the parent's prompt")
    for k in ("maxTurns", "remoteMaxTurns"):
        if meta[k] is not None:
            if not str(meta[k]).isdigit():
                raise ValueError(f"{path}: {k} must be a whole number (0 = no cap)")
            meta[k] = int(meta[k])
    if meta["spawn"] not in ("allow", "ask"):
        raise ValueError(f"{path}: spawn must be allow or ask")
    meta["location"] = presets.get(meta["model"], {}).get("location", "local") if meta["model"] != "inherit" else "local"
    if meta["location"] != "local":
        meta["spawn"] = "ask"            # remote is always a permissioned operation
    meta["body"] = body.strip()
    return meta


def load_all():
    presets = models()["models"]
    out = {}
    for f in sorted(os.listdir(AGENTS)):
        if f.endswith(".md"):
            a = parse(os.path.join(AGENTS, f), presets)
            if a["name"] != f[:-3]:
                raise ValueError(f"{f}: name {a['name']!r} must match the file name")
            out[a["name"]] = a
    return out


def spawnable(defs):
    """Types that run as spawned pi processes (side-call cards are in-process only)."""
    return {n: a for n, a in defs.items() if "side" not in a["modes"]}


def tabby_model():
    """The model id of the `tabby` provider (the `local` preset)."""
    with open(os.path.join(ROOT, "config", "models.json.template"), encoding="utf-8") as f:
        return json.load(f)["providers"]["tabby"]["models"][0]["id"]


def remote_presets(presets=None):
    presets = presets if presets is not None else models()["models"]
    return [k for k, v in presets.items() if v.get("location") == "remote"]


def split(key):
    """`scout.deepseek` -> ("scout", "deepseek"); `scout` -> ("scout", None)."""
    name, _, preset = key.partition(SEP)
    return name, preset or None


def variants(defs, presets=None):
    """Start keys for a type on another model: {"<name>.<preset>": (name, preset)} for every remote preset."""
    return {f"{n}{SEP}{p}": (n, p) for n, a in defs.items() if a["remote"] for p in remote_presets(presets)
            if "side" not in a["modes"]}


def limits():
    return models()["limits"]
