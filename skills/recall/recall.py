#!/usr/bin/env python3
"""Search earlier pi sessions of this project without reading raw session files (recall skill).

Reads only what was SAID: user messages, assistant replies, compaction/branch summaries and session names. Never tool
output or thinking. Read-only; output is capped so it fits one tool result.
  recall.py list   [--days N] [--limit 20] [--all]
  recall.py search <term> [term ...] [--all]        (all terms must match, case-insensitive)
  recall.py show   <id> [--around <term>] [--all]   (id: the s:xxxxxxxx shown by list/search, or any part of it)
  recall.py recent [--since-ms MS] [--days N] [--limit 5] [--max-chars 10000] [--all]
                                                   (user messages + summaries only, for /dream --deep)
Sessions: $PI_CODING_AGENT_SESSION_DIR or ~/.pi/agent/sessions. "This project" = sessions started in the current
directory (--all: every project). The current session ($PI_SESSION_ID, set by the memory extension) is skipped.
"""
import argparse, json, os, re, sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ENTRY_CAP, SHOW_CAP, SNIP, HITS = 1500, 10000, 200, 20
TAG = re.compile(r"\[harness:", re.I)
SUBAGENT = re.compile(r"^(?:subagent-|(?:scout|worker|general|answer):)")


def quote(s):
    return TAG.sub("[quoted-harness:", s)


def when(ts):
    try:
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).astimezone()
    except ValueError:
        return datetime.fromtimestamp(0, timezone.utc)


def text_of(content):
    if isinstance(content, str):
        return content
    out = []
    for c in content or []:
        if isinstance(c, dict) and c.get("type") == "text":
            out.append(str(c.get("text", "")))
    return "\n".join(out)


def load(path):
    """-> dict(id, cwd, start, name, entries=[(role, text)]) or None."""
    s = {"file": path, "id": "", "cwd": "", "start": when(0), "name": "", "entries": []}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                t = e.get("type")
                if t == "session":
                    s["id"], s["cwd"], s["start"] = str(e.get("id", "")), str(e.get("cwd", "")), when(e.get("timestamp"))
                elif t == "message":
                    m = e.get("message") or {}
                    role = m.get("role")
                    if role in ("user", "assistant"):
                        txt = text_of(m.get("content")).strip()
                        if txt:
                            s["entries"].append((role, quote(txt)))
                elif t in ("compaction", "branch_summary") and e.get("summary"):
                    s["entries"].append(("summary", quote(str(e["summary"]).strip())))
                elif t == "session_info" and e.get("name"):
                    s["name"] = quote(str(e["name"]))
    except OSError:
        return None
    return s if s["id"] else None


def sessions(all_projects):
    root = Path(os.environ.get("PI_CODING_AGENT_SESSION_DIR") or Path.home() / ".pi/agent/sessions")
    here = os.path.realpath(os.getcwd())
    current = os.environ.get("PI_SESSION_ID", "")
    out = []
    for p in root.rglob("*.jsonl"):
        s = load(p)
        if not s or (current and s["id"] == current):
            continue
        if not all_projects and os.path.realpath(s["cwd"] or "/nonexistent") != here:
            continue
        out.append(s)
    return sorted(out, key=lambda s: s["start"], reverse=True)


def sid(s):
    return "s:" + s["id"][-8:]


def head(s, all_projects):
    name = f' "{s["name"]}"' if s["name"] else ""
    where = f"  ({s['cwd']})" if all_projects else ""
    return f'{s["start"]:%Y-%m-%d %H:%M}  {sid(s)}{name}{where}'


def one_line(t):
    return re.sub(r"\s+", " ", t).strip()


def cmd_list(a, ss):
    if a.days:
        cut = datetime.now().astimezone() - timedelta(days=a.days)
        ss = [s for s in ss if s["start"] >= cut]
    for s in ss[: a.limit]:
        users = [t for r, t in s["entries"] if r == "user"]
        summ = "  [summary]" if any(r == "summary" for r, _ in s["entries"]) else ""
        first = one_line(users[0])[:100] if users else "(no user message)"
        print(f"{head(s, a.all)}  {len(users)} user msgs{summ}\n    first: {first}")
    if len(ss) > a.limit:
        print(f"... {len(ss) - a.limit} older sessions (--limit, --days)")
    print("next: recall.py search <terms>  or  recall.py show <id>")


def snippet(t, terms):
    flat = one_line(t)
    i = min((flat.lower().find(x) for x in terms if x in flat.lower()), default=0)
    a = max(0, i - SNIP // 2)
    return ("..." if a else "") + flat[a:a + SNIP] + ("..." if a + SNIP < len(flat) else "")


def cmd_search(a, ss):
    terms = [t.lower() for t in a.terms]
    hits = []
    for s in ss:
        for role, t in s["entries"]:
            low = t.lower()
            if all(x in low for x in terms):
                hits.append(f'{s["start"]:%Y-%m-%d %H:%M} {sid(s)} {role}: {snippet(t, terms)}')
    for h in hits[:HITS]:
        print(h)
    if len(hits) > HITS:
        print(f"... {len(hits) - HITS} more hits; add a term to narrow")
    if hits:
        print(f"next: recall.py show <id> --around {a.terms[0]}")
    else:
        scope = "any project" if a.all else "this project (--all searches every project)"
        print(f"no matches for {' + '.join(a.terms)} in {len(ss)} earlier sessions of {scope}")


def cut(t):
    return t if len(t) <= ENTRY_CAP else t[:ENTRY_CAP] + f" ...[{len(t) - ENTRY_CAP} chars cut]"


def cmd_show(a, ss):
    want = a.id.lower().removeprefix("s:")
    found = [s for s in ss if want and want in s["id"].lower()]
    if not found:
        print(f"no earlier session matching {a.id}" + ("" if a.all else " in this project (--all for every project)"))
        return
    if len(found) > 1:
        print(f"{len(found)} sessions match {a.id}; use a longer id:")
        for s in found[:10]:
            print("  " + head(s, a.all))
        return
    s = found[0]
    out = [head(s, a.all) + f"  ({len(s['entries'])} entries)"]
    ents = s["entries"]
    keep = range(len(ents))
    if a.around:
        term = a.around.lower()
        idx = {i for i, (_, t) in enumerate(ents) if term in t.lower()}
        keep = sorted({j for i in idx for j in (i - 1, i, i + 1) if 0 <= j < len(ents)})
        if not keep:
            out.append(f"(no entry mentions {a.around})")
    ordered = [i for i in keep if ents[i][0] == "summary"] + [i for i in keep if ents[i][0] != "summary"]
    used, prev = len(out[0]), None
    for i in ordered:
        if prev is not None and i != prev + 1 and ents[i][0] != "summary":
            out.append("  ...")
        line = f"{ents[i][0]}: {cut(ents[i][1])}"
        if used + len(line) > SHOW_CAP:
            out.append(f"... output capped at {SHOW_CAP} chars; use --around <term> to narrow")
            break
        out.append(line)
        used += len(line) + 1
        prev = i
    print("\n".join(out))


def cmd_recent(a, ss):
    cut = None
    if a.since_ms:
        cut = datetime.fromtimestamp(a.since_ms / 1000, timezone.utc).astimezone()
    elif a.days:
        cut = datetime.now().astimezone() - timedelta(days=a.days)
    if cut:
        ss = [s for s in ss if s["start"] >= cut]
    out, used = [], 0
    ss = [s for s in ss if not SUBAGENT.match(s["name"] or "")]   # skip helper/subagent task sessions
    for s in ss[: a.limit]:
        name = f' "{s["name"]}"' if s["name"] else ""
        lines = [f'== {sid(s)} {s["start"]:%Y-%m-%d %H:%M}{name} ==']
        for role, t in s["entries"]:
            if role not in ("user", "summary"):
                continue
            txt = one_line(t)
            if role == "user" and len(txt) > 800:
                txt = txt[:800] + " ...[cut]"
            lines.append(f"{role}: {txt}")
        block = "\n".join(lines)
        if used + len(block) + 1 > a.max_chars:
            if not out:
                out.append(block[: a.max_chars] + "\n... capped")
            break
        out.append(block)
        used += len(block) + 1
    if out:
        print("\n\n".join(out))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--all", action="store_true", help="every project, not just this directory")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("list", parents=[common]); p.add_argument("--days", type=int, default=0); p.add_argument("--limit", type=int, default=20)
    p = sub.add_parser("search", parents=[common]); p.add_argument("terms", nargs="+")
    p = sub.add_parser("show", parents=[common]); p.add_argument("id"); p.add_argument("--around", default="")
    p = sub.add_parser("recent", parents=[common]); p.add_argument("--since-ms", type=int, default=0); p.add_argument("--days", type=int, default=0)
    p.add_argument("--limit", type=int, default=5); p.add_argument("--max-chars", type=int, default=10000)
    a = ap.parse_args()
    ss = sessions(a.all)
    {"list": cmd_list, "search": cmd_search, "show": cmd_show, "recent": cmd_recent}[a.cmd](a, ss)


if __name__ == "__main__":
    sys.exit(main())
