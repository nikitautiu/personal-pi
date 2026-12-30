#!/usr/bin/env python3
"""Harness stats from pi session files (2026-11-05): what fired, how often, and in which sessions.

Reads ~/.pi/agent/sessions/**/*.jsonl (or the dirs given) and counts:
  - harness-log entries (our extensions: ext/kind, written with pi.appendEntry; never sent to the model)
  - compaction-harness entries (stub batches, idle compactions, pre-warms) and pi compactions
  - loop-guard messages (pi-death-loop-guard), toolcall-harness notes, aborted replies
  - error tool results by kind: unknown-tool, bad-json, schema (malformed calls), edit-miss, guard-block, harness-block, other
  - pi-guard approvals (pi-guard:decision-<answer>) and blocks; --details pi-guard lists the commands
  - prefix-cache breaks (perf-harness:cache-break-expected / -UNEXPECTED; --details perf-harness:cache-break for index/system/tools)
  - per session: turns, tool calls, peak context (input + cacheRead of the largest request)
  --tokens: first-request prefix breakdown (system sections + each tool schema, from the newest session's system
    message), token share of tool results per tool and of harness notes, and manifest extensions that never fired
  --propose-allow: pi-guard approvals grouped by their first 1-2 words, approved >= 3 times, never interpreters or
    write/upload forms: candidate rows for guard-config.json (you edit it; nothing is written)
  tool-error:other is broken down by the last output line (usually the error).
  - how runs end (user message -> last reply before the next one): completed, cut-off (length), aborted, error,
    dropped-call (toolUse without a call), turn-limit (agents-harness), unfinished (ends on tool results); length stops
    and how many pi recovered with a compaction (backlog trigger for the cut-off note)
  - delegation (main sessions, not spawned children): runs that started a spawn (by type, `fork:<type>` for forks),
    runs that only read (no edit/write, no spawn) and how much tool output they kept in the main context (median,
    p90, runs over 20K tokens = candidates for a scout); the router's shadow verdicts (skills-harness:route said ->
    did). Backlog check for the delegation threshold (moderate since 2026-11-09): too sparse or too much.
  --cache: prefix-cache misses per request. Expected reuse = the previous request on the same branch (input +
    cacheRead + output); miss = expected - cacheRead (>= 1024: Tabby caches in 512-token blocks). Cause = what lies
    between the two requests: compaction, stub batch, prefix break (perf-harness), model/thinking change, idle gap > 10 min,
    previous reply re-read (miss <= its output: generated tokens are re-rendered by the template, normal), else
    on a remote provider "provider-side miss" (perf-harness saw no break: OpenRouter routed to a cold endpoint),
    else unexplained. Session starts are counted apart (cold by nature; forks marked). Local and remote apart.
  --perf: where the time goes, per model turn (usage + durationMs from the session; time to first token, tool
    time and biggest tool-call argument from perf-harness:turn when logged): time split (prompt processing + queue /
    generation / tools), turns by context depth, slow turns (> 60 s) by cause, thinking share, calls per turn,
    replies at the output limit, big writes. Local and remote apart.
usage: sessionstats.py [--since 2026-11-05] [--details ext[:kind]] [--tokens] [--propose-allow] [--cache] [--perf] [dir ...]
"""
import argparse, collections, json, re, shlex, sys
from pathlib import Path

ap = argparse.ArgumentParser()
ap.add_argument("--since", default="")
ap.add_argument("--details", default="", help="print each entry of this ext (or ext:kind), e.g. image-zoom:zoom")
ap.add_argument("--tokens", action="store_true")
ap.add_argument("--propose-allow", action="store_true")
ap.add_argument("--cache", action="store_true")
ap.add_argument("--perf", action="store_true")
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
precheck = collections.defaultdict(collections.Counter)     # grounding rule -> found / missing, split by what the judge said
side_calls = collections.defaultdict(collections.Counter)   # card -> calls, ok, ms, prompt, cached, completion, remote
by_model = collections.Counter()      # (model preset, hook, mode): hooks-harness firings under each per-model profile
side_cost = collections.Counter()                           # card -> what OpenRouter billed for its remote calls
# Old log names count under the current ones. Extensions were renamed/merged to <subject>-harness on 2026-11-09:
# RENAMED_EXT maps whole extensions; MOVED_LOGS maps single (ext, kind) pairs that moved elsewhere or changed kind.
RENAMED_EXT = {"bash-cap": "bash-harness", "bash-hints": "bash-harness", "context-guard": "read-harness",
               "path-guard": "edit-harness", "write-guard": "edit-harness", "edit-hint": "edit-harness",
               "syntax-check": "edit-harness", "web-save": "web-harness", "harness-guard": "tags-harness",
               "thinking-budget": "thinking-harness", "loop-breaker": "thinking-harness", "nudges": "hooks-harness", "nudges-harness": "hooks-harness",
               "dropped-call": "toolcall-harness", "image-zoom": "images-harness", "spawn-guard": "agents-harness",
               "remote-guard": "remote-harness", "compaction-manager": "compaction-harness",
               "prefix-audit": "perf-harness", "cache-harness": "perf-harness", "memory": "memory-harness", "skill-judge": "skills-harness",
               "coding": "commands-harness"}
MOVED_LOGS = {("harness-guard", "fetch-failed"): ("web-harness", None),   # web notes moved to web-save (2026-11-09)
              ("harness-guard", "fetch-curl-after-fail"): ("web-harness", None),
              ("edit-hint", "missing-file"): ("read-harness", None),       # the read part of edit-hint
              ("path-guard", "block"): ("edit-harness", "path-block"),    # both were "block"; merged into edit-harness
              ("write-guard", "block"): ("edit-harness", "write-block")}


def norm_log(d):
    """A harness-log entry's data with the current ext/kind names."""
    d = dict(d)
    ext, kind = d.get("ext"), d.get("kind")
    if (ext, kind) in MOVED_LOGS:
        d["ext"], new_kind = MOVED_LOGS[(ext, kind)]
        d["kind"] = new_kind or kind
    else:
        d["ext"] = RENAMED_EXT.get(ext, ext)
    return d


if a.details:                                        # --details accepts old names too
    _e, _, _k = a.details.partition(":")
    _n = norm_log({"ext": _e, "kind": _k or None})
    a.details = _n["ext"] + (":" + _n["kind"] if _k else "")
skill_loads = collections.Counter()                  # (skill, how): model read / bash / user /skill:
skill_sessions = collections.defaultdict(set)        # skill -> session files that loaded it
SKILL_PATH = re.compile(r"([\w.-]+)/SKILL\.md")
SKILL_TAG = re.compile(r'<skill name=\\?"([\w.-]+)\\?"')
newest_system = (None, "")                           # (system message, session start)
fired_ext = set()
remote = collections.defaultdict(collections.Counter)  # remote-harness call entries per model
NOTE = re.compile(r"\[harness:[0-9a-z]{4}\][^\n]*")
ends = collections.Counter()                         # how runs end
length_stops = [0, 0]                                # [length stops, not recovered by a compaction]
misses = []                                          # --cache: one row per request with usage
perf = []                                            # --perf: one row per model turn
MIN_MISS, IDLE_GAP_S = 1024, 600
READING = {"read", "grep", "find", "ls", "bash", "fetch_content", "web_search", "get_search_content"}
EDITING = {"edit", "write"}
BIG_READ = 20000                                     # tokens of tool output kept in one reading-only run
deleg = {"runs": 0, "spawn_runs": 0, "spawns": collections.Counter(), "reading": [], "editing": []}
routes = collections.Counter()                       # (hook, said, did): submit hooks (and the old skills-harness:route)
looked_run = None                                    # (said, did) of the run's lookup-first, until its grounding verdict
judged = collections.defaultdict(collections.Counter)  # nudge rule -> (mode, judge verdict) counts, ms
deleg_log = collections.Counter()                    # delegate tool: started per lane, finished, reports sent per way


def ts(x):
    from datetime import datetime
    try:
        return datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def run_ends(ents):
    """Classify how each run (user message -> last assistant message before the next user message) ended."""
    out, last, capped = collections.Counter(), None, False
    def close():
        if last is None:
            return
        m = last["message"]
        r = m.get("stopReason")
        calls = any(isinstance(c, dict) and c.get("type") == "toolCall" for c in m.get("content") or [])
        k = ("turn-limit" if capped else "completed" if r == "stop" else "cut-off" if r == "length" else
             "aborted" if r == "aborted" else "error" if r == "error" else
             "dropped-call" if r == "toolUse" and not calls else "unfinished")
        out[k] += 1
    for i, e in enumerate(ents):
        m = e.get("message") or {}
        if e.get("type") == "message" and m.get("role") == "user":
            close(); last, capped = None, False
        elif e.get("type") == "message" and m.get("role") == "assistant":
            last = e
            if m.get("stopReason") == "length":
                length_stops[0] += 1
                nxt = next((x for x in ents[i + 1:] if x.get("type") == "compaction" or
                            (x.get("type") == "message" and (x.get("message") or {}).get("role") == "assistant")), None)
                if not nxt or nxt.get("type") != "compaction":
                    length_stops[1] += 1
        elif e.get("type") == "custom" and str((e.get("data") or {}).get("kind", "")).startswith("max-turns"):
            capped = True
    close()
    return out


def delegation(ents):
    """Per run of a main session: spawns started, edits made, tool output tokens from reading tools."""
    run = None
    def close():
        if run is None:
            return
        deleg["runs"] += 1
        if run["spawns"]:
            deleg["spawn_runs"] += 1
            deleg["spawns"].update(run["spawns"])
        else:
            deleg["editing" if run["edits"] else "reading"].append(round(run["chars"] / EST))
    for e in ents:
        m = e.get("message") or {}
        if e.get("type") != "message":
            continue
        if m.get("role") == "user":
            close(); run = {"spawns": [], "edits": 0, "chars": 0}
        elif run is None:
            continue
        elif m.get("role") == "assistant":
            for c in m.get("content") or []:
                if not (isinstance(c, dict) and c.get("type") == "toolCall"):
                    continue
                args = c.get("arguments") or {}
                if c.get("name") in EDITING:
                    run["edits"] += 1
                sp = args if c.get("name") == "subagent" and args.get("agent") and args.get("task") and not args.get("action") else None
                if isinstance(sp, dict):
                    agent = str(sp.get("agent") or "worker")
                    fork = (sp.get("options") or {}).get("context") == "fork" or sp.get("context") == "fork"
                    run["spawns"].append(("fork:" if fork else "") + ("general" if agent == "pi" else agent))   # key "pi" = general before 2026-11-08
        elif m.get("role") == "toolResult" and m.get("toolName") in READING:
            run["chars"] += sum(len(c.get("text", "")) for c in m.get("content") or [] if isinstance(c, dict))
    close()


def cache_rows(ents, s):
    """One row per assistant message with usage: expected reuse from the previous request on the same branch."""
    by_id = {e["id"]: e for e in ents if e.get("id")}
    forked = any((e.get("data") or {}).get("kind") == "first-request" and (e.get("data") or {}).get("forked") for e in ents)
    rows = []
    for e in ents:
        m = e.get("message") or {}
        if e.get("type") != "message" or m.get("role") != "assistant" or not m.get("usage"):
            continue
        u = m["usage"]
        inp, cr = int(u.get("input") or 0), int(u.get("cacheRead") or 0)
        between, prev, cur = [], None, by_id.get(e.get("parentId"))
        while cur is not None:
            cm = cur.get("message") or {}
            if cur.get("type") == "message" and cm.get("role") == "assistant" and cm.get("usage"):
                prev = cur; break
            between.append(cur)
            cur = by_id.get(cur.get("parentId"))
        row = {"start": s["start"][:16], "project": Path(s["cwd"]).name, "time": str(e.get("timestamp", ""))[:16],
               "remote": str(m.get("provider", "")).startswith("remote-"), "input": inp, "cacheRead": cr, "miss": 0,
               "cause": "", "out": int(u.get("output") or 0), "ms": int(m.get("durationMs") or 0)}
        if prev is None:
            row.update(miss=inp, cause="session start (fork)" if forked else "session start")
            rows.append(row); continue
        pu = prev["message"]["usage"]
        expected = int(pu.get("input") or 0) + int(pu.get("cacheRead") or 0) + int(pu.get("output") or 0)
        miss = max(0, min(expected, inp + cr) - cr)
        if miss >= MIN_MISS:
            kinds = [(x.get("type"), norm_log(x.get("data") or {}) if x.get("type") == "custom" else {}) for x in between]
            gap = ts(e.get("timestamp")) - row["ms"] / 1000 - ts(prev.get("timestamp"))
            if any(t == "compaction" for t, _ in kinds): cause = "compaction"
            elif any(d.get("kind") == "cache-break" and not d.get("expected") for _, d in kinds): cause = "prefix break UNEXPECTED"
            elif any(d.get("ext") == "compaction-harness" and d.get("kind") == "stub" for _, d in kinds): cause = "stub batch"
            elif any(d.get("kind") == "cache-break" for _, d in kinds): cause = "prefix break expected"
            elif any(t == "model_change" for t, _ in kinds) or prev["message"].get("provider") != m.get("provider"):
                cause = "model change"
            elif any(t == "thinking_level_change" for t, _ in kinds): cause = "thinking level change"
            elif gap > IDLE_GAP_S: cause = "idle gap > 10 min (evicted?)"
            elif miss <= int(pu.get("output") or 0) + 512: cause = "previous reply re-read (normal)"
            elif row["remote"]: cause = "provider-side miss (our prefix unchanged)"   # perf-harness sees remote too
            else: cause = "unexplained"
            row.update(miss=miss, cause=cause)
        rows.append(row)
    return rows

for d in a.dirs:
    for f in sorted(Path(d).rglob("*.jsonl")):
        s = {"file": str(f), "cwd": "", "start": "", "turns": 0, "tools": 0, "peak": 0, "fired": collections.Counter()}
        legacy = collections.Counter()   # compaction-manager's own (custom) entries: counted only for sessions before its harness-log
        prow, srows = None, []           # --perf: the newest turn's row, this session's rows
        try:
            lines = f.read_text(errors="replace").splitlines()
        except OSError:
            continue
        if a.since:                      # before anything is counted: the side-call, router and judge tables are filled per line
            head = next((l for l in lines[:5] if '"session"' in l), "")
            try:
                if json.loads(head).get("timestamp", "9")[:10] < a.since:
                    continue
            except ValueError:
                pass
        ents = []
        looked_run = None
        profile = "global"             # hooks-harness:profile = the hooks.json `models` entry in use
        for line in lines:
            try:
                e = json.loads(line)
            except ValueError:
                continue
            ents.append(e)
            t = e.get("type")
            if t == "session":
                s["cwd"], s["start"] = e.get("cwd", ""), e.get("timestamp", "")
            elif t == "custom" and e.get("customType") == "harness-log":
                dd = e["data"] = norm_log(e.get("data") or {})                    # old names count under the new ones
                if dd.get("ext") == "perf-harness" and dd.get("kind") == "turn":      # one per turn: not a "firing"
                    if prow is not None:
                        prow.update(first=dd.get("first"), toolMs=dd.get("toolMs"), maxArg=dd.get("maxArg") or prow["maxArg"])
                    fired_ext.add("perf-harness")
                    continue
                k = f'{dd.get("ext")}:{dd.get("kind")}'
                if dd.get("ext") == "pi-guard" and dd.get("kind") == "decision":   # split by answer: allow/temporarily/always/permanently/reject
                    k += "-" + str(dd.get("choice") or "?").split()[0].strip("()").lower()
                if dd.get("ext") == "toolcall-harness" and dd.get("kind") == "resend":   # split by cause
                    k += "-" + str(dd.get("cause") or "?")
                if dd.get("ext") == "perf-harness" and dd.get("kind") == "cache-break":   # expected (stub/compaction) or not
                    k += "-expected" if dd.get("expected") else "-UNEXPECTED"
                s["fired"][k] += 1
                fired_ext.add(str(dd.get("ext")))
                if dd.get("ext") == "hooks-harness":
                    if dd.get("kind") == "profile": profile = str(dd.get("preset") or "global")
                    elif dd.get("kind") != "did" and dd.get("mode"): by_model[(profile, str(dd.get("kind")), str(dd.get("mode")))] += 1
                if dd.get("ext") == "remote-harness" and dd.get("kind") == "call":    # remote spend per model
                    r = remote[str(dd.get("model"))]
                    r["calls"] += 1; r["cost"] += float(dd.get("cost") or 0); r["billed"] += bool(dd.get("fromProvider"))
                    for fld in ("input", "cacheRead", "output"): r[fld] += int(dd.get(fld) or 0)
                if dd.get("ext") == "side-call" and dd.get("kind") == "call":       # in-process side calls per card
                    sc = side_calls[str(dd.get("card"))]
                    sc["calls"] += 1; sc["ok"] += bool(dd.get("ok")); sc["ms"] += int(dd.get("ms") or 0)
                    for fld in ("prompt", "cached", "completion"): sc[fld] += int(dd.get(fld) or 0)
                    sc["remote"] += dd.get("where") == "remote"; side_cost[str(dd.get("card"))] += float(dd.get("cost") or 0)
                if dd.get("ext") == "pi-guard" and dd.get("kind") == "decision" and "allow" in str(dd.get("choice", "")).lower():
                    approvals.append(str(dd.get("what", "")))
                if dd.get("ext") == "hooks-harness" and ("verbatim" in dd or "missing" in dd):   # the verbatim pre-check
                    pc = precheck[str(dd.get("kind"))]
                    found = "verbatim" in dd
                    pc["found" if found else "missing"] += 1
                    pc[("found" if found else "missing") + (":skipped" if dd.get("mode") == "verbatim-ok" else ":" + str(dd.get("judge") or "none"))] += 1
                if (dd.get("ext") == "hooks-harness" and dd.get("kind") in ("ungrounded-claim", "unsourced-answer") and looked_run
                        and dd.get("n") == 1 and dd.get("judge") == "flag" and looked_run[1] == "looked"):
                    routes[("lookup-first", looked_run[0], "looked")] -= 1               # looked something up, and the answer
                    routes[("lookup-first", looked_run[0], "looked, then flagged")] += 1  # still had a claim no result shows
                    looked_run = None
                if dd.get("ext") == "hooks-harness" and dd.get("judge"):            # a judged rule: decision next to verdict
                    judged[str(dd.get("kind"))][(str(dd.get("mode")), str(dd.get("judge")))] += 1
                    judged[str(dd.get("kind"))]["ms"] += int(dd.get("ms") or 0)
                if dd.get("ext") == "agents-harness" and str(dd.get("kind", "")).startswith("delegate-"):
                    kd = dd["kind"][9:]
                    deleg_log[kd + ":" + str(dd.get("lane") or dd.get("via") or "")] += 1
                    if kd == "finished" and dd.get("report") is False:
                        deleg_log["finished without a report"] += 1
                if dd.get("ext") == "skills-harness" and dd.get("kind") == "route":      # the router before 2026-11-10
                    routes[("suggest-delegate", str(dd.get("said")), str(dd.get("did")))] += 1
                if dd.get("ext") == "hooks-harness" and dd.get("kind") == "did":           # a submit hook's prediction and what followed
                    said = dd.get("said")
                    said = "+".join(said) or "none" if isinstance(said, list) else str(said)
                    if dd.get("hook") == "lookup-first" and said not in ("no", "error"):
                        said = "yes"                                                     # the fact itself is free text
                    routes[(str(dd.get("hook")), said, str(dd.get("did")))] += 1
                    if dd.get("hook") == "lookup-first":                                 # its run's grounding verdict follows
                        looked_run = (said, str(dd.get("did")))
                if a.details and (k == a.details or dd.get("ext") == a.details):
                    details.append((s["start"][:16], Path(s["cwd"]).name, dd))
            elif t == "custom" and e.get("customType") == "compaction-manager":
                dd = e.get("data") or {}
                k = "compaction-harness:" + ("stub" if "stubbed" in dd else "idle-summary" if dd.get("idleCompact") else "prewarm" if dd.get("prewarm") else "other")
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
                if role == "user" and "<skill name=" in text:            # /skill:name expanded by pi
                    for sk in SKILL_TAG.findall(text):
                        skill_loads[(sk, "user /skill:")] += 1; skill_sessions[sk].add(s["file"])
                if role == "assistant":
                    for c in m.get("content") or []:                       # the model loading a skill body
                        if not (isinstance(c, dict) and c.get("type") == "toolCall"):
                            continue
                        args = c.get("arguments") or {}
                        src = str(args.get("path", "")) if c.get("name") == "read" else str(args.get("command", "")) if c.get("name") == "bash" else ""
                        for sk in SKILL_PATH.findall(src):
                            skill_loads[(sk, "model " + c["name"])] += 1; skill_sessions[sk].add(s["file"])
                    s["turns"] += 1
                    s["tools"] += sum(1 for c in m.get("content") or [] if isinstance(c, dict) and c.get("type") == "toolCall")
                    u = m.get("usage") or {}
                    s["peak"] = max(s["peak"], (u.get("input") or 0) + (u.get("cacheRead") or 0))
                    parts = [c for c in m.get("content") or [] if isinstance(c, dict)]
                    calls = [c for c in parts if c.get("type") == "toolCall"]
                    prow = {"remote": str(m.get("provider", "")).startswith("remote-"), "in": int(u.get("input") or 0),
                            "cached": int(u.get("cacheRead") or 0), "out": int(u.get("output") or 0),
                            "think": int(u.get("reasoning") or round(sum(len(c.get("thinking") or "") for c in parts if c.get("type") == "thinking") / EST)),
                            "ms": int(m.get("durationMs") or 0), "calls": len(calls), "stop": m.get("stopReason"),
                            "maxArg": max((len(json.dumps(c.get("arguments") or {})) for c in calls), default=0),
                            "first": None, "toolMs": None, "start": s["start"][:16], "project": Path(s["cwd"]).name}
                    srows.append(prow)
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
        if not any(k.startswith("compaction-harness:") for k in s["fired"]):
            s["fired"].update(legacy)
        if a.since and s["start"][:10] < a.since:
            continue
        if not s["turns"]:
            continue                      # empty session files (e.g. pi -p runs that never reached the model)
        if not s["fired"]["agents-harness:first-request"]:     # main sessions only (children log their first request)
            delegation(ents)
        s["ends"] = run_ends(ents)
        ends.update(s["ends"])
        if a.cache:
            s["cache"] = cache_rows(ents, s)
            misses.extend(s["cache"])
        per_session.append(s)
        perf.extend(srows)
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
if side_calls:
    print("\n## Side calls\n| card | calls | ok | mean ms | prompt | cached | completion | remote (cost) |\n|---|---|---|---|---|---|---|---|")
    for card, c in sorted(side_calls.items()):
        print(f"| {card} | {c['calls']} | {c['ok']} | {c['ms'] // max(c['calls'], 1)} | {c['prompt']:,} | {c['cached']:,} | {c['completion']:,} | "
              + (f"{c['remote']} (${side_cost[card]:.4f})" if c["remote"] else "-") + " |")
if skill_loads:
    files = {x["file"] for x in per_session}
    print("\n## Skills loaded\n| skill | how | loads | sessions |\n|---|---|---|---|")
    for (sk, how), n in sorted(skill_loads.items(), key=lambda x: (-x[1], x[0])):
        print(f"| {sk} | {how} | {n} | {len(skill_sessions[sk] & files)} |")
else:
    print("\nSkills loaded: none")
runs = sum(ends.values())
print(f"\n## How runs end ({runs} runs)\n| end | runs | share |\n|---|---|---|")
for k, n in ends.most_common():
    print(f"| {k} | {n} | {100 * n / max(runs, 1):.0f}% |")
cut = sum(x["fired"]["toolcall-harness:resend-cut-at-limit"] for x in per_session)
print(f"length stops: {length_stops[0]} ({length_stops[1]} not recovered by a compaction); "
      f"tool calls lost at the output limit: {cut}")
if deleg["runs"]:
    sp = ", ".join(f"{k} {n}" for k, n in deleg["spawns"].most_common()) or "none"
    print(f"\n## Delegation (main sessions, {deleg['runs']} runs)")
    print(f"runs that started a spawn: {deleg['spawn_runs']} ({sp})")
    print("tool output from reading tools kept in the main context, per run without a spawn:")
    print("| runs | count | median | p90 | max | total | over 20K |\n|---|---|---|---|---|---|---|")
    for label, key in (("reading only (no edit)", "reading"), ("with edits", "editing")):
        rd = sorted(deleg[key])
        if not rd:
            continue
        pct = lambda q: rd[min(len(rd) - 1, int(q * len(rd)))]
        print(f"| {label} | {len(rd)} | {pct(0.5):,} | {pct(0.9):,} | {rd[-1]:,} | {sum(rd):,} | "
              f"{sum(1 for x in rd if x > BIG_READ)} |")
if deleg_log:
    print("\n## delegate tool: " + ", ".join(f"{k} {n}" for k, n in sorted(deleg_log.items())))
    print("(finished:shell should equal the sum of report-sent; a gap or `fallback` = completion notices that went missing)")
if judged:
    print("\n## Judged rules (decision / judge verdict)\n| rule | decision | verdict | count | mean judge ms |\n|---|---|---|---|---|")
    for rule, c in sorted(judged.items()):
        total = sum(n for k, n in c.items() if k != "ms")
        for (mode, v), n in sorted((k, n) for k, n in c.items() if k != "ms"):
            print(f"| {rule} | {mode} | {v} | {n} | {c['ms'] // max(total, 1)} |")
    print("verdict flag = the judge agrees something is wrong, ok = it would have held the note back, none = no verdict in time.")
if precheck:
    print("\n## Verbatim pre-check (answers whose numbers and names were all found in what the session saw, or not)\n"
          "| rule | answers | all found | of those: judge flag / ok / skipped | some missing | of those: judge flag / ok |\n|---|---|---|---|---|---|")
    for rule, c in sorted(precheck.items()):
        print(f"| {rule} | {c['found'] + c['missing']} | {c['found']} | {c['found:flag']} / {c['found:ok']} / {c['found:skipped']} | "
              f"{c['missing']} | {c['missing:flag']} / {c['missing:ok']} |")
    print("all found + judge flag = what skipping the judge on an all-found answer would lose; all found + ok = the judge calls it would save.")
if any(p != "global" for p, _, _ in by_model):
    print("\n## Hooks by model (hooks.json `models`; global = no profile logged)\n| model | hook | mode | count |\n|---|---|---|---|")
    for (p, hook, mode), n in sorted(by_model.items()):
        print(f"| {p} | {hook} | {mode} | {n} |")
if routes:
    print("\n## Submit hooks: said -> did (what submit-check predicted, and what the run then did)\n| hook | said | did | runs |\n|---|---|---|---|")
    for (hook, said, did), n in sorted(routes.items(), key=lambda x: (x[0][0], x[0][1], -x[1])):
        if n: print(f"| {hook} | {said} | {did} | {n} |")
print("\n| session start | project | turns | tools | peak ctx | runs ok | fired |\n|---|---|---|---|---|---|---|")
for x in sorted(per_session, key=lambda x: x["start"])[-25:]:
    top = ", ".join(f"{k} {n}" for k, n in x["fired"].most_common(4))
    ok = f"{x['ends']['completed']}/{sum(x['ends'].values())}"
    print(f"| {x['start'][:16]} | {Path(x['cwd']).name} | {x['turns']} | {x['tools']} | {x['peak']} | {ok} | {top} |")
if details:
    print(f"\n{a.details} entries:")
    for row in details[-50:]:
        print(" ", *row)

if other_errors:
    print("\ntool-error:other by last output line (numbers -> N):")
    for k, n in other_errors.most_common(12):
        print(f"  {n:4}  {k}")

if a.cache:
    import statistics
    for label, rows in (("local", [r for r in misses if not r["remote"]]), ("remote", [r for r in misses if r["remote"]])):
        if not rows:
            continue
        inp, cr = sum(r["input"] for r in rows), sum(r["cacheRead"] for r in rows)
        later = [r for r in rows if not r["cause"].startswith("session start")]
        starts = [r for r in rows if r["cause"].startswith("session start")]
        missed = [r for r in later if r["miss"]]
        # prefill rate measured on this data: cold-ish requests with a small reply (decode time negligible)
        rates = [r["input"] / (r["ms"] / 1000) for r in rows if r["input"] >= 8000 and r["out"] < 300 and r["ms"] > 0]
        rate = statistics.median(rates) if rates else 0
        secs = (lambda n: f"~{n / rate:,.0f} s" if rate else "?")
        print(f"\n## Prefix cache, {label}: {len(rows)} requests, hit {100 * cr / max(inp + cr, 1):.1f}% by tokens")
        print(f"prefill rate (median of {len(rates)} requests with input >= 8K, reply < 300): "
              f"{rate:,.0f} tok/s" if rate else "prefill rate: not enough data")
        print(f"session starts: {len(starts)}, {sum(r['miss'] for r in starts):,} tokens ({secs(sum(r['miss'] for r in starts))})")
        print(f"misses after the first request: {len(missed)} of {len(later)} requests, "
              f"{sum(r['miss'] for r in missed):,} tokens re-read ({secs(sum(r['miss'] for r in missed))})")
        by = collections.defaultdict(lambda: [0, 0])
        for r in missed:
            by[r["cause"]][0] += 1; by[r["cause"]][1] += r["miss"]
        print("| cause | requests | tokens re-read | time |\n|---|---|---|---|")
        for k, (n, tok) in sorted(by.items(), key=lambda x: -x[1][1]):
            print(f"| {k} | {n} | {tok:,} | {secs(tok)} |")
        print("\nLargest misses:\n| time | project | missed | cache read | cause |\n|---|---|---|---|---|")
        for r in sorted(missed, key=lambda r: -r["miss"])[:20]:
            print(f"| {r['time']} | {r['project']} | {r['miss']:,} | {r['cacheRead']:,} | {r['cause']} |")
    print("\n| session start | project | requests | hit % | re-read after start |\n|---|---|---|---|---|")
    for x in sorted(per_session, key=lambda x: x["start"])[-25:]:
        rows = x.get("cache") or []
        i, c = sum(r["input"] for r in rows), sum(r["cacheRead"] for r in rows)
        mm = sum(r["miss"] for r in rows if not r["cause"].startswith("session start"))
        print(f"| {x['start'][:16]} | {Path(x['cwd']).name} | {len(rows)} | {100 * c / max(i + c, 1):.0f} | {mm:,} |")

if a.perf:
    import statistics
    CAP = 16384                                      # max output tokens of the local providers (models.json)
    for label, rows in (("local", [r for r in perf if not r["remote"] and r["ms"]]), ("remote", [r for r in perf if r["remote"] and r["ms"]])):
        if not rows:
            continue
        timed = [r for r in rows if r["first"] is not None]
        # prompt-processing rate: cold-ish requests with a small reply (as in --cache); generation rate from timed turns
        rates = [r["in"] / (r["ms"] / 1000) for r in rows if r["in"] >= 8000 and r["out"] < 300]
        rate = statistics.median(rates) if rates else 800.0
        gen = [r["out"] / ((r["ms"] - r["first"]) / 1000) for r in timed if r["out"] >= 200 and r["ms"] > r["first"]]
        tok_s = statistics.median(gen) if gen else 50.0
        tot = sum(r["ms"] for r in rows) / 1000
        out, think = sum(r["out"] for r in rows), sum(r["think"] for r in rows)
        print(f"\n## Time, {label}: {len(rows)} turns, {tot / 3600:.1f} h of model time "
              f"({len(timed)} turns with first-token timing)")
        if timed:
            wait = sum(r["first"] for r in timed) / 1000
            tt = sum(r["ms"] for r in timed) / 1000
            print(f"timed turns: before the first token (queue + prompt processing) {wait / 3600:.2f} h = {100 * wait / max(tt, 1):.0f}%, "
                  f"generation {(tt - wait) / 3600:.2f} h at a median {tok_s:.0f} tok/s")
        tool_ms = [r["toolMs"] for r in rows if r["toolMs"] is not None]
        if tool_ms:
            print(f"tool run time: {sum(tool_ms) / 3600000:.2f} h over {len(tool_ms)} turns")
        print(f"output: {out:,} tokens, thinking {think:,} = {100 * think / max(out, 1):.0f}%; "
              f"median {statistics.median(r['out'] for r in rows):.0f} per turn")
        with_calls = [r for r in rows if r["calls"]]
        multi = sum(1 for r in with_calls if r["calls"] > 1)
        print(f"tool calls per turn: 0: {len(rows) - len(with_calls)}, 1: {len(with_calls) - multi}, 2+: {multi} "
              f"({100 * multi / max(len(with_calls), 1):.0f}% of turns with calls batch)")
        at_cap = [r for r in rows if r["out"] >= 0.98 * CAP or r["stop"] == "length"]
        print(f"replies at the output limit: {len(at_cap)} ({sum(1 for r in at_cap if not r['calls'])} lost their tool call); "
              f"tool calls over 20K chars of arguments: {sum(1 for r in rows if r['maxArg'] > 20000)}")
        print("\n| context depth | turns | model h | s / turn | output / turn |\n|---|---|---|---|---|")
        bands = collections.defaultdict(list)
        for r in rows:
            bands[min((r["in"] + r["cached"]) // 32000, 7)].append(r)
        for b in sorted(bands):
            rs = bands[b]; sec = sum(r["ms"] for r in rs) / 1000
            print(f"| {b * 32}-{b * 32 + 32}K | {len(rs)} | {sec / 3600:.2f} | {sec / len(rs):.1f} | {sum(r['out'] for r in rs) // len(rs)} |")
        def cause(r):
            expect = r["in"] / rate + r["out"] / tok_s + 2
            if r["first"] is not None and r["first"] / 1000 > 3 * (r["in"] / rate + 2): return "waiting (queue or stall before the first token)"
            if r["in"] > 20000: return "large uncached input"
            if r["out"] > 2500: return "long generation"
            if r["ms"] / 1000 > 2.5 * expect: return "waiting (slower than its tokens explain)"
            return "other"
        slow = [r for r in rows if r["ms"] > 60000]
        by = collections.defaultdict(lambda: [0, 0.0])
        for r in slow:
            c = cause(r); by[c][0] += 1; by[c][1] += r["ms"] / 1000
        print(f"\nslow turns (> 60 s): {len(slow)} of {len(rows)}, {sum(r['ms'] for r in slow) / 3600000:.2f} h "
              f"= {100 * sum(r['ms'] for r in slow) / max(tot * 1000, 1):.0f}% of model time")
        if slow:
            print("| cause | turns | hours |\n|---|---|---|")
            for k, (n, sec) in sorted(by.items(), key=lambda x: -x[1][1]):
                print(f"| {k} | {n} | {sec / 3600:.2f} |")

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
