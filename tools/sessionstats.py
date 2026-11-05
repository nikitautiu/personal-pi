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
usage: sessionstats.py [--since 2026-11-05] [--details ext[:kind]] [dir ...]
"""
import argparse, collections, json, re, sys
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--since", default="")
ap.add_argument("--details", default="", help="print each entry of this ext (or ext:kind), e.g. image-zoom:zoom")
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
