"""Agent types for spawned pi helpers: config/agents/<type>.md (frontmatter + role prompt) and limits.json.

Frontmatter is flat `key: value` lines (no YAML library). Lists are comma-separated. Shared by tools/pi-agent
(launcher) and tools/gen-agents.py (generated config); extensions/_lib/agents.ts reads the same files.
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.realpath(__file__)))
AGENTS = os.path.join(ROOT, "config", "agents")
LIST_FIELDS = {"tools", "skills"}


def parse(path):
    text = open(path, encoding="utf-8").read()
    if not text.startswith("---\n"):
        raise ValueError(f"{path}: no frontmatter")
    head, _, body = text[4:].partition("\n---\n")
    meta = {}
    for line in head.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        k, sep, v = line.partition(":")
        if not sep:
            raise ValueError(f"{path}: bad line {line!r}")
        k, v = k.strip(), v.strip()
        if k in LIST_FIELDS and v not in ("all", "inherit", "none"):
            v = [x.strip() for x in v.split(",") if x.strip()]
        elif v in ("true", "false"):
            v = v == "true"
        meta[k] = v
    for k in ("name", "key", "description", "location", "thinking", "budget", "tools", "skills", "spawn"):
        if k not in meta:
            raise ValueError(f"{path}: missing {k}")
    meta["body"] = body.strip()
    return meta


def load_all():
    out = {}
    for f in sorted(os.listdir(AGENTS)):
        if f.endswith(".md"):
            a = parse(os.path.join(AGENTS, f))
            out[a["name"]] = a
    return out


def by_key():
    return {a["key"]: a for a in load_all().values()}


def limits():
    return json.load(open(os.path.join(AGENTS, "limits.json")))
