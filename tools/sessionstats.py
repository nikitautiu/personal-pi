#!/usr/bin/env python3
"""Harness stats from pi session files (2026-11-05): what fired, how often, and in which sessions.

Reads ~/.pi/agent/sessions/**/*.jsonl (or the dirs given) and counts:
  - harness-log entries (our extensions: ext/kind, written with pi.appendEntry; never sent to the model)
  - compaction-manager entries (stub batches, idle compactions, pre-warms) and pi compactions
  - loop-guard messages (pi-death-loop-guard), dropped-call notes, aborted replies
  - error tool results by kind: unknown-tool, bad-json, schema (malformed calls), edit-miss, guard-block, harness-block, other
  - pi-guard approvals (pi-guard:decision-<answer>) and blocks; --details pi-guard lists the commands
  - prefix-cache breaks (prefix-audit:cache-break-expected / -UNEXPECTED; --details prefix-audit for index/system/tools)
  - per session: turns, tool calls, peak context (input + cacheRead of the largest request)
  --tokens: first-request prefix breakdown (system sections + each tool schema, from the newest session's system
    message), token share of tool results per tool and of harness notes, and manifest extensions that never fired
  --propose-allow: pi-guard approvals grouped by their first 1-2 words, approved >= 3 times, never interpreters or
    write/upload forms: candidate rows for guard-config.json (you edit it; nothing is written)
  tool-error:other is broken down by the last output line (usually the error).
usage: sessionstats.py [--since 2026-11-05] [--details ext[:kind]] [--tokens] [--propose-allow] [dir ...]
"""
import argparse, collections, json, re, shlex, sys
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--since", default="")
ap.add_argument("--details", default="", help="print each entry of this ext (or ext:kind), e.g. image-zoom:zoom")
ap.add_argument("--tokens", action="store_true")
ap.add_argument("--propose-allow", action="store_true")
ap.add_argument("dirs", nargs="*", default=[str(Path.home() / ".pi/agent/sessions")])
a = ap.parse_args()

# error tool results, by pi's own wording (pi-agent-core agent-loop.js / pi-ai validation.js / edit tool)
ERRORS = [(re.compile(r'Tool \\?"?[\w.:-]+\\?"? not found'), "unknown-tool"),
          (re.compile(r"Invalid arguments for tool"), "bad-json"),
          (re.compile(r"Validation failed for tool"), "schema"),
          (re.compile(r"Could not find the exact text"), "edit-miss"),
          (re.compile(r"\[Blocked by pi-guard: "), "guard-block"),
          (re.compile(r"\[harness:"), "harness-block"),
          (re.compile(r"loop-guard: "), "loop-guard-block")]
kinds = collections.Counter()
per_session = []
details = []
EST = 3.3                                            # chars per token (Qwen, mixed code/prose)
tool_chars = collections.Counter()                   # tool result chars per tool
note_chars = collections.Counter()                   # harness-note chars per note start
other_errors = collections.Counter()                 # tool-error:other by first line
approvals = []                                       # pi-guard one-time/session allows: the command
newest_system = (None, "")                           # (system message, session start)
fired_ext = set()
remote = collections.defaultdict(collections.Counter)  # remote-guard call entries per model
NOTE = re.compile(r"\[harness:[0-9a-z]{4}\][^\n]*")
for d in a.dirs:
    for f in sorted(Path(d).rglob("*.jsonl")):
        s = {"file": str(f), "cwd": "", "start": "", "turns": 0, "tools": 0, "peak": 0, "fired": collections.Counter()}
        legacy = collections.Counter()   # compaction-manager's own entries: counted only for sessions before its harness-log
        try:
            lines = f.read_text(errors="replace").splitlines()
        except OSError:
            continue
        for line in lines:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            t = e.get("type")
            if t == "session":
                s["cwd"], s["start"] = e.get("cwd", ""), e.get("timestamp", "")
            elif t == "custom" and e.get("customType") == "harness-log":
                dd = e.get("data") or {}
                k = f'{dd.get("ext")}:{dd.get("kind")}'
                if dd.get("ext") == "pi-guard" and dd.get("kind") == "decision":   # split by answer: allow/temporarily/always/permanently/reject
                    k += "-" + str(dd.get("choice") or "?").split()[0].strip("()").lower()
                if dd.get("ext") == "prefix-audit":                                 # cache breaks: expected (stub/compaction) or not
                    k += "-expected" if dd.get("expected") else "-UNEXPECTED"
                s["fired"][k] += 1
                fired_ext.add(str(dd.get("ext")))
                if dd.get("ext") == "remote-guard" and dd.get("kind") == "call":    # remote spend per model
                    r = remote[str(dd.get("model"))]
                    r["calls"] += 1; r["cost"] += float(dd.get("cost") or 0); r["billed"] += bool(dd.get("fromProvider"))
                    for fld in ("input", "cacheRead", "output"): r[fld] += int(dd.get(fld) or 0)
                if dd.get("ext") == "pi-guard" and dd.get("kind") == "decision" and "allow" in str(dd.get("choice", "")).lower():
                    approvals.append(str(dd.get("what", "")))
                if a.details and (k == a.details or dd.get("ext") == a.details):
                    details.append((s["start"][:16], Path(s["cwd"]).name, dd))
            elif t == "custom" and e.get("customType") == "compaction-manager":
                dd = e.get("data") or {}
                k = "compaction-manager:" + ("stub" if "stubbed" in dd else "idle-summary" if dd.get("idleCompact") else "prewarm" if dd.get("prewarm") else "other")
                legacy[k] += 1
            elif t == "compaction":
                s["fired"]["pi:compaction"] += 1
            elif t == "message":
                m = e.get("message") or {}
                role = m.get("role")
                text = json.dumps(m.get("content", ""))
                if role == "system" and m.get("sections") and s["start"] >= newest_system[1]:
                    newest_system = (m, s["start"])
                if role == "toolResult":
                    raw = "".join(c.get("text", "") for c in m.get("content") or [] if isinstance(c, dict))
                    tool_chars[m.get("toolName", "?")] += len(raw)
                    for n in NOTE.findall(raw):
                        note_chars[re.sub(r"\d+", "N", n[15:55])] += len(n)
                if role == "assistant":
                    s["turns"] += 1
                    s["tools"] += sum(1 for c in m.get("content") or [] if isinstance(c, dict) and c.get("type") == "toolCall")
                    u = m.get("usage") or {}
                    s["peak"] = max(s["peak"], (u.get("input") or 0) + (u.get("cacheRead") or 0))
                    if m.get("stopReason") == "aborted":
                        s["fired"]["pi:aborted-reply"] += 1
                if role == "toolResult" and m.get("isError"):
                    k = "tool-error:" + next((c for pat, c in ERRORS if pat.search(text)), "other")
                    s["fired"][k] += 1
                    if k == "tool-error:other":
                        lines = [l for l in "".join(c.get("text", "") for c in m.get("content") or [] if isinstance(c, dict)).split("\n")
                                 if l.strip() and not l.startswith("Command exited with code")]
                        last = lines[-1].strip() if lines else "(no output)"    # the error is usually the last line
                        other_errors[f'{m.get("toolName")}: {re.sub(r"[0-9]+", "N", last)[:90]}'] += 1
                    if a.details and (k == a.details or a.details == "tool-error"):
                        details.append((s["start"][:16], Path(s["cwd"]).name, {"tool": m.get("toolName"), "error": text[:240]}))
                if "loop-guard: " in text and role != "assistant":
                    s["fired"]["loop-guard:" + ("blocked" if "blocked" in text else "warning")] += 1
        if not any(k.startswith("compaction-manager:") for k in s["fired"]):
            s["fired"].update(legacy)
        if a.since and s["start"][:10] < a.since:
            continue
        if not s["turns"]:
            continue                      # empty session files (e.g. pi -p runs that never reached the model)
        per_session.append(s)
        kinds.update(s["fired"])

print(f"{len(per_session)} sessions, {sum(x['turns'] for x in per_session)} model turns, "
      f"{sum(x['tools'] for x in per_session)} tool calls\n")
if remote:
    print("| remote model | calls | input | cache read | output | cost (billed calls) |\n|---|---|---|---|---|---|")
    for m, r in sorted(remote.items(), key=lambda x: -x[1]["cost"]):
        print(f"| {m} | {r['calls']} | {r['input']:,} | {r['cacheRead']:,} | {r['output']:,} | ${r['cost']:.4f} ({r['billed']}/{r['calls']}) |")
    print()
print("| what fired | count | sessions |\n|---|---|---|")
for k, n in kinds.most_common():
    print(f"| {k} | {n} | {sum(1 for x in per_session if x['fired'][k])} |")
print("\n| session start | project | turns | tools | peak ctx | fired |\n|---|---|---|---|---|---|")
for x in sorted(per_session, key=lambda x: x["start"])[-25:]:
    top = ", ".join(f"{k} {n}" for k, n in x["fired"].most_common(4))
    print(f"| {x['start'][:16]} | {Path(x['cwd']).name} | {x['turns']} | {x['tools']} | {x['peak']} | {top} |")
if details:
    print(f"\n{a.details} entries:")
    for row in details[-50:]:
        print(" ", *row)

if other_errors:
    print("\ntool-error:other by last output line (numbers -> N):")
    for k, n in other_errors.most_common(12):
        print(f"  {n:4}  {k}")

if a.tokens:
    t = lambda chars: round(chars / EST)
    m = newest_system[0]
    if m:
        print(f"\n## First-request prefix (newest session, {newest_system[1][:16]}; ~{EST} chars/token)\n| part | tokens |\n|---|---|")
        rows = [(f"section <{k}>", len(v)) for k, v in m["sections"].items()]
        rows += [(f"tool {x.get('name')}", len(json.dumps({k: x.get(k) for k in ("name", "description", "parameters")})))
                 for x in m.get("toolsAdded") or []]
        for name, chars in sorted(rows, key=lambda r: -r[1]):
            print(f"| {name} | {t(chars)} |")
        print(f"| **total** | **{t(sum(c for _, c in rows))}** (sections {t(sum(c for n, c in rows if n.startswith('section')))}, "
              f"tools {t(sum(c for n, c in rows if n.startswith('tool')))}) |")
    total = sum(tool_chars.values()) or 1
    print("\n## Tool results by tool\n| tool | tokens | share |\n|---|---|---|")
    for k, c in tool_chars.most_common():
        print(f"| {k} | {t(c)} | {100 * c / total:.0f}% |")
    if note_chars:
        print(f"\n## Harness notes in tool results: {t(sum(note_chars.values()))} tokens ({100 * sum(note_chars.values()) / total:.1f}% of tool results)")
        for k, c in note_chars.most_common(10):
            print(f"  {t(c):6}  {k}...")
    try:
        manifest = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text())["pi"]["extensions"]
        names = [e.split("/")[2] for e in manifest if e.split("/")[2] != "pi-plan"]
        never = [n for n in names if n not in fired_ext]
        print(f"\nNever fired in these sessions: {', '.join(never) or '(none)'}")
    except (OSError, KeyError, ValueError):
        pass

if a.propose_allow:
    NEVER = {"python", "python3", "node", "sh", "bash", "zsh", "eval", "env", "sudo", "xargs", "perl", "ruby", "npx", "deno",
             "rm", "rmdir", "mv", "cp", "dd", "chmod", "chown", "ln", "kill", "pkill", "killall", "truncate", "shred", "tee"}
    WRITE = re.compile(r"(^|\s)(-o|-O|--output|-T|--upload-file|-F|--form|-d|--data\S*|-X|--request|-i|--in-place|>)(\s|=|$)")
    groups = collections.Counter()
    for cmd in approvals:
        try:
            w = shlex.split(cmd, posix=True)
        except ValueError:
            continue
        if not w or w[0] in NEVER or WRITE.search(cmd):
            continue
        key = w[0] if len(w) < 2 or w[1].startswith("-") or "/" in w[1] else f"{w[0]} {w[1]}"
        groups[key] += 1
    print("\n## Candidate allow rows (approved >= 3 times; you edit guard-config.json)")
    rows = [(k, n) for k, n in groups.most_common() if n >= 3]
    for k, n in rows:
        print(f'  "{k}": "allow",   # approved {n}x')
    if not rows:
        print("  (none)")
    print("Never proposed: interpreters/wrappers, file-changing commands (rm, mv, cp, chmod, ...), kill, and commands with\n"
          "write/upload/request-method flags or redirects.")
