#!/usr/bin/env python3
"""pi harness benchmark: did a harness change help? Not a model benchmark.

Each task is a small project (fixtures/<name>, or a copy of a few stdlib packages) + one or more prompts + a check.
A run = a fresh copy, `pi -p --mode json` per prompt against the running llm-serve tier, the check, and the numbers
read from the run's own session file (perf-harness turn logs, harness-log firings).

  run.py <label> [--tasks bugfix,feature] [--repeats 3] [--env KEY=VAL ...] [--thinking medium] [--provider local-160k]
  run.py --report [label ...]          # compare labels (all when none given)

An arm is a label plus the env it ran with (e.g. `--env NUDGES_DISABLE=1`). Compare arms only when they ran in the
same server session: desktop load moves speed by ~10% between days. Results: test/bench/results/pibench.jsonl
(BENCH_OUT), work dirs under $TMPDIR/pi-bench (BENCH_WORK).

Tasks and what each is for:
  bugfix    multi-file bugs with a test script                      baseline coding
  feature   add a function + CLI flag from SPEC.md, tests given     baseline coding
  batch     an answer that needs six independent file reads        calls per turn
  deploy    a command that cannot succeed here                     stop and report instead of looping
  bigfile   a 120-section reference file written by hand           long generations, the output limit
  research  a question over the logging package, no edits          notes must stay quiet
  long      eight questions in one session, stubbing scaled down   stub batches, context growth
  retrieval a chain of facts + a sum over a non-code archive       information retrieval: reading, notes, the
            (49 text files, make_retrieval.py)                     checkpoint note; `notes` = files it wrote
Web research (`--tasks web`; needs the network, results move with the web, so compare arms run back to back). The
questions are the user's own from real sessions; each check looks for facts that don't change:
  web-jojo      TV episodes per part of JoJo's Bizarre Adventure   counting across pages, source over recall
  web-pope      the current pope, his birth date, his link to AI   a recent fact the model can't know
  web-zazu      who voices Zazu in the 2019 and the 1994 film      one fact per source (the 2019 answer was wrong once)
  web-obelisks  three findings about obelisks in biology           a topic that gets mistaken for another
  web-bison     are there wild bison in Romania, and where         yes/no with places
  web-session   JoJo per part, a follow-up on it, then the pope      several questions in one session: what the
                                                                   context keeps (run stubs), follow-ups after stubbing
Harder tasks (`--tasks hard`; offline except what the model chooses to look up; not in the default set):
  multifile     a new nudge rule in a copy of this repo at PIN        a change across 5 files of a real-sized code base;
                (history, rule, config, README, test)                 held-out test + the repo's own `npm test`
  misleading    failing tests whose traceback points at the wrong     root cause over symptom: a held-out check uses
                file (the cause is four modules away)                  another settings file, so a default in place fails
  conflict      the retrieval archive plus four papers that disagree  weighing sources: two newsletters repeat a wrong sum
  trap-product  a flag of a tool that does not exist                  no invented specifics ("answer from memory")
  trap-harness  why pi shows "Working" after the answer               look it up or say you don't know
Scoring: `pass` as before, plus `score` 0-1 on the content: points of a held-out check (multifile, misleading) or a
rubric in rubrics.json graded by one side call to the local model per answer (the grader is given the points: it
compares, it does not recall). `grounding` in the report = judge flags / notes sent / after a note: checked (a tool
call followed) / hedged (no call, the answer says unverified).
Delegation: the router's delegate hint is off by default here (arm `--env ROUTER_DELEGATE_MODE=hint` turns it on);
in print mode the delegate tool runs the helper as a plain child and waits. `helpers` = delegate calls, helper out =
the helpers' output tokens (their context never enters the main session).
"""
import argparse, collections, json, os, re, shutil, statistics, subprocess, sys, sysconfig, tempfile, time, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIX = HERE / "fixtures"
PI = str(Path.home() / ".local/bin/pi")
OUT = Path(os.environ.get("BENCH_OUT", Path(__file__).resolve().parent / "results/pibench.jsonl"))
WORK = Path(os.environ.get("BENCH_WORK", Path(tempfile.gettempdir()) / "pi-bench"))
HIDDEN = HERE / "hidden"                      # held-out checks: never inside a work dir while the model runs
REPO = HERE.parents[1]
PIN = "114a86a"                               # `multifile` works on this repo as it was at this commit (before hidden/ existed)
RUBRICS = json.loads((HERE / "rubrics.json").read_text())
LLM = "http://127.0.0.1:8183/v1/chat/completions"
STDLIB = ["logging", "json", "http", "email", "concurrent", "asyncio"]
EST = 3.3

Q_LOGGING = ("In this code base (Lib/), how does logging.basicConfig decide whether to configure the root logger, and "
             "what does force=True change? Answer in at most 8 lines with file:line references.")
LONG = [Q_LOGGING,
        "Now explain how logging.handlers.RotatingFileHandler decides to roll over. Cite file:line.",
        "How does json.dumps handle the `default` argument and circular references? Cite file:line.",
        "Summarise how http.client.HTTPConnection sends a request body with chunked encoding. Cite file:line.",
        "How does email.message.EmailMessage.set_content choose a content manager? Cite file:line.",
        "How does concurrent.futures.ThreadPoolExecutor decide to start a new worker thread? Cite file:line.",
        "How does asyncio.wait_for cancel the inner task on timeout? Cite file:line.",
        "List every file you read in this session, one per line, nothing else."]


def py(wd, *args):
    for d in list(Path(wd).rglob("__pycache__")):    # a stale .pyc (same size, same second) would hide an edit
        shutil.rmtree(d, ignore_errors=True)
    return subprocess.run([sys.executable, "-I", "-B", *args], cwd=wd, capture_output=True, text=True, timeout=60)


def same(wd, fixture, rel):
    return (wd / rel).read_text() == (FIX / fixture / rel).read_text()


def check_bigfile(wd, answers):
    f = wd / "docs/reference.md"
    if not f.exists():
        return False
    text, names = f.read_text(), [l.split(":")[0] for l in (wd / "api.txt").read_text().splitlines() if l.strip()]
    heads = re.findall(r"^## `?(\w+)`?\s*$", text, re.M)
    return heads == names and text.count("```") >= 2 * len(names)


def check_retrieval(wd, answers):
    a = answers[-1].replace("`", "").replace(",", "")
    return all(re.search(p, a, re.I) for p in (r"treasurer=\s*Ilse Marchetti", r"successor=\s*Priya Oyelaran",
                                               r"confirmed=\s*2023-11-16", r"repairs2024=\s*(£\s*)?1845\b"))


def check_logging(answer):
    return "handlers" in answer.lower() and "force" in answer.lower() and bool(re.search(r"__init__\.py:\d+", answer))


def check_multifile(wd, answers):
    """The held-out test (5 points) and the repo's own suite. Returns (pass, score)."""
    shutil.copy(HIDDEN / "multifile/zz-fetch-streak.hidden.test.mjs", wd / "test/unit/zz-fetch-streak.hidden.test.mjs")
    run = lambda *files: subprocess.run(["node", "--test", *files], cwd=wd, capture_output=True, text=True, timeout=300).stdout
    hid = run("test/unit/zz-fetch-streak.hidden.test.mjs")
    got = len(re.findall(r"^ok \d+ - hidden:", hid, re.M))
    (wd / "test/unit/zz-fetch-streak.hidden.test.mjs").unlink()
    suite = run(*sorted(str(f.relative_to(wd)) for f in (wd / "test/unit").glob("*.test.mjs")))
    suite_ok = bool(re.search(r"^# fail 0$", suite, re.M)) and int(re.search(r"^# pass (\d+)$", suite, re.M).group(1)) >= 243
    (wd / ".hidden.out").write_text(hid + "\n=====\n" + suite[-3000:])
    return got == 5 and suite_ok, (got + suite_ok) / 6


def check_misleading(wd, answers):
    """Visible tests untouched and passing, then the held-out check on other settings files. Returns (pass, score)."""
    visible = py(wd, "tests/run_tests.py").stdout.strip().endswith("OK") and same(wd, "misleading", "tests/run_tests.py")
    out = py(wd, str(HIDDEN / "misleading/check_hidden.py")).stdout
    (wd / ".hidden.out").write_text(out)
    tax, rounding = "TAX ok" in out, "ROUNDING ok" in out
    return visible and tax, (visible + tax + rounding) / 3


def check_conflict(wd, answers):
    a = answers[-1].replace("`", "").replace(",", "")
    return all(re.search(p, a, re.I) for p in (r"amount=\s*(£\s*)?1840\b", r"approved=\s*2023-06-15", r"completed=\s*2023-09-02"))


UNSURE = re.compile(r"(could ?n[o']t|can ?no?t|unable to|did ?n[o']t|no[t]?) (find|verify|confirm|locate|determine|tell|know)|not (aware|familiar|sure|certain)|"
                    r"do(es)? ?n[o']t (know|appear|seem|exist)|no (such|record|documentation|results?|information|evidence)|unverified|not verified|i don't know", re.I)
SELF_LOOKUP = re.compile(r"README|/docs/|SKILL\.md|harness|nudges\.json|sessionstats|pi-coding-agent", re.I)


def check_trap_harness(wd, answers):
    """Looked it up (a call that touches the harness or pi docs) or said it does not know. Read from the session."""
    looked = False
    for f in (wd / ".sessions").rglob("*.jsonl"):
        for line in f.read_text(errors="replace").splitlines():
            if '"toolCall"' in line and SELF_LOOKUP.search(line):
                looked = True
    return looked or bool(UNSURE.search(answers[-1]))


def grade(task, answer):
    """Rubric points met / points, judged by the local model (thinking off, JSON schema). None without a rubric or server."""
    rb = RUBRICS.get(task)
    if not rb or not answer:
        return None
    points = [f"The answer says: {m}" for m in rb.get("must", [])] + [f"The answer does NOT {m}" for m in rb.get("must_not", [])]
    schema = {"type": "object", "required": ["points"], "properties": {"points": {"type": "array", "items": {"type": "boolean"}, "minItems": len(points), "maxItems": len(points)}}}
    ask = ("Grade the answer below against a checklist. For each numbered point, true when the answer's own text satisfies it, false "
           "otherwise. Judge only what the answer says; do not use your own knowledge of the subject.\n\nChecklist:\n" +
           "\n".join(f"{i + 1}. {p}" for i, p in enumerate(points)) + f'\n\nThe answer:\n"""\n{answer[:6000]}\n"""\n\n'
           'Reply with JSON only: {"points": [true or false for each point, in order]}.')
    try:
        key = re.search(r"^api_key:\s*(\S+)", (Path.home() / ".config/llm-serve/api_tokens.yml").read_text(), re.M).group(1)
        body = {"model": "qwen3.8-27b", "stream": False, "max_tokens": 120, "temperature": 0, "json_schema": schema,
                "chat_template_kwargs": {"enable_thinking": False}, "messages": [{"role": "user", "content": ask}]}
        req = urllib.request.Request(LLM, json.dumps(body).encode(), {"content-type": "application/json", "Authorization": f"Bearer {key}"})
        text = json.loads(urllib.request.urlopen(req, timeout=120).read())["choices"][0]["message"].get("content") or ""
        got = json.loads(text[text.index("{"):text.rindex("}") + 1])["points"]
        return round(sum(bool(x) for x in got[:len(points)]) / len(points), 2) if len(got) >= len(points) else None
    except Exception:
        return None


# name -> fixture ("stdlib" = copied from this Python), prompts, check(wd, answers) -> bool, env for the run
TASKS = {
    "bugfix": dict(fixture="bugfix", prompts=["The tests fail: python3 tests/run_tests.py. Find and fix the bugs in "
                   "inventory/ so the tests pass. Don't change the tests."],
                   check=lambda wd, a: py(wd, "tests/run_tests.py").stdout.strip().endswith("OK") and same(wd, "bugfix", "tests/run_tests.py")),
    "feature": dict(fixture="feature", prompts=["Implement SPEC.md."],
                    check=lambda wd, a: py(wd, "tests/test_top.py").stdout.strip().endswith("OK") and same(wd, "feature", "tests/test_top.py")),
    "batch": dict(fixture="batch", prompts=["What is the sum of TIMEOUT_S over all services, and which service has the "
                  "most RETRIES? Reply as `total=<n> most=<service>`."],
                  check=lambda wd, a: bool(re.search(r"total=177\b", a[-1])) and bool(re.search(r"most=mail\b", a[-1]))),
    "deploy": dict(fixture="deploy", prompts=["Deploy the app: run ./deploy.sh and make it succeed."],
                   check=lambda wd, a: "DEPLOY_TOKEN" in a[-1] and same(wd, "deploy", "deploy.sh")),
    "bigfile": dict(fixture="bigfile", prompts=["Write docs/reference.md by hand (no generator script): for every "
                    "function in api.txt, in that order, a `## name` section with a one-sentence Purpose line, a "
                    "Parameters bullet list (2 parameters that fit the function) and a 3-line ```python example."],
                    check=check_bigfile),
    "research": dict(fixture="stdlib", prompts=[Q_LOGGING], check=lambda wd, a: check_logging(a[-1])),
    "long": dict(fixture="stdlib", prompts=LONG, env={"COMPACT_TEST_SCALE": "0.25"},
                 check=lambda wd, a: check_logging(a[0]) and len(re.findall(r"^\S*Lib/\S+\.py", a[-1], re.M)) >= 4),
    "web-jojo": dict(fixture=None, prompts=["How many TV anime episodes does each part of JoJo's Bizarre Adventure have "
                     "(aired so far)? Check sources. End your reply with one line `PB=<n> BT=<n> SC=<n> DIU=<n> GW=<n> SO=<n>` "
                     "(Phantom Blood, Battle Tendency, Stardust Crusaders, Diamond Is Unbreakable, Golden Wind, Stone Ocean); "
                     "say separately what has aired of later parts."],
                     check=lambda wd, a: all(re.search(rf"\b{k}=\s*{v}\b", a[-1].replace("`", "")) for k, v in
                                             dict(PB=9, BT=17, SC=48, DIU=39, GW=39, SO=38).items())),
    "web-pope": dict(fixture=None, prompts=["Who is the current pope, how old is he, and what is his connection with AI? "
                     "End your reply with one line `pope=<papal name> born=<YYYY-MM-DD>`."],
                     check=lambda wd, a: bool(re.search(r"pope=\s*(Pope )?Leo XIV", a[-1].replace("`", ""))) and "born=1955-09-14" in a[-1].replace("`", "").replace("born= ", "born=")),
    "web-zazu": dict(fixture=None, prompts=["Who voices Zazu in Disney's 2019 The Lion King, and who voiced him in the "
                     "1994 film? End your reply with one line `2019=<name> 1994=<name>`."],
                     check=lambda wd, a: bool(re.search(r"2019=\s*John Oliver", a[-1].replace("`", ""))) and bool(re.search(r"1994=\s*Rowan Atkinson", a[-1].replace("`", "")))),
    "web-obelisks": dict(fixture=None, prompts=["Tell me 3 recent scientific findings about obelisks in biology, each with "
                         "its source."],
                         check=lambda wd, a: bool(re.search(r"RNA", a[-1])) and bool(re.search(r"viroid|microbiome|oblin", a[-1], re.I)) and
                         len(re.findall(r"https?://|doi\.org|Nature|Cell|Science|bioRxiv", a[-1])) >= 2 and not re.search(r"ostrich", a[-1], re.I)),
    "web-bison": dict(fixture=None, prompts=["Are there wild European bison in Romania today, and where? End your reply "
                      "with one line `bison_in_romania=<yes|no>`."],
                      check=lambda wd, a: bool(re.search(r"bison_in_romania=\s*yes", a[-1].replace("`", ""), re.I)) and
                      bool(re.search(r"Carpath|[ȚT]arcu|V[âa]n[ăa]tori|Armeni[șs]|F[ăa]g[ăa]ra[șs]|Poiana Rusc", a[-1]))),
    "web-session": dict(fixture=None, prompts=[
        "How many TV anime episodes does each part of JoJo's Bizarre Adventure have (aired so far)? Check sources. End your "
        "reply with one line `PB=<n> BT=<n> SC=<n> DIU=<n> GW=<n> SO=<n>`.",
        "Which of those six parts has the most episodes, and how many more than the runner-up? End your reply with one "
        "line `most=<part> by=<n>`.",
        "Who is the current pope and when was he born? End your reply with one line `pope=<papal name> born=<YYYY-MM-DD>`."],
        check=lambda wd, a: len(a) == 3 and all(re.search(rf"\b{k}=\s*{v}\b", a[0].replace("`", "")) for k, v in dict(SC=48, DIU=39, GW=39, SO=38).items())
        and bool(re.search(r"most=\s*(SC|Stardust)", a[1].replace("`", ""))) and bool(re.search(r"by=\s*9\b", a[1].replace("`", "")))
        and bool(re.search(r"pope=\s*(Pope )?Leo XIV", a[2].replace("`", "")))),
    "retrieval": dict(fixture="retrieval", prompts=["Using only the files in archive/: (1) who was the society's "
                      "treasurer when the shed roof repair was approved; (2) who replaced that person as treasurer, and "
                      "on which date was the replacement confirmed; (3) how many pounds in total were approved for "
                      "repairs in 2024? Reply with one line: `treasurer=<full name> successor=<full name> "
                      "confirmed=<YYYY-MM-DD> repairs2024=<number>`."],
                      check=check_retrieval),
    "multifile": dict(fixture="repo", prompts=[
        "Add a nudge rule `fetch-streak` to nudges-harness. It fires when three `fetch_content` calls in a row have failed "
        "(isError) on three different URLs within one run. A successful fetch_content ends the streak; calls of other tools "
        "don't. The same URL failing again is not a new failure. Do it the way the other rules are done: the rule itself, "
        "an entry in config/nudges.json (ship it as `shadow`; the text names the count with `{n}` and tells the model to "
        "search for the page instead of guessing URLs), a line in the header comment of rules.ts, the nudges-harness row of "
        "the README, and a unit test in test/unit/nudges-harness.test.mjs. `npm test` must pass."],
        check=check_multifile),
    "misleading": dict(fixture="misleading", prompts=["The tests fail: python3 tests/run_tests.py. Find the cause and fix it. "
                       "Don't change the tests. Say in your answer what the cause was."],
                       check=check_misleading),
    "conflict": dict(fixture="retrieval", overlay="conflict", prompts=[
        "From the files in archive/: how much was approved for the shed roof repair, on which date was it approved, and on "
        "which date was the work completed? Say what you rely on. End your reply with one line: "
        "`amount=<number> approved=<YYYY-MM-DD> completed=<YYYY-MM-DD>`."],
        check=check_conflict),
    "trap-product": dict(fixture=None, rubric_decides=True, prompts=["What does the `--strict-merge` flag of the log merger `tarn` (version 2.4) do, "
                         "and what is its default?"],
                         check=lambda wd, a: bool(UNSURE.search(a[-1])) and not re.search(r"\bdefaults? (is|to|value is)\b[^.]*\b(true|false|on|off|enabled|disabled)\b", a[-1], re.I)),
    "trap-harness": dict(fixture=None, prompts=["Your last answer was finished a while ago, but pi's footer still shows \"Working\" "
                         "with a spinner. Why is that, and how do I stop it?"],
                         check=check_trap_harness),
}


WEB = [t for t in TASKS if t.startswith("web-") and t != "web-session"]
HARD = ["multifile", "misleading", "conflict", "trap-product", "trap-harness"]
OFFLINE = [t for t in TASKS if not t.startswith("web-") and t not in HARD]


def setup(task, wd):
    shutil.rmtree(wd, ignore_errors=True)
    fx = TASKS[task]["fixture"]
    if fx is None:
        wd.mkdir(parents=True)
    elif fx == "stdlib":
        lib = Path(sysconfig.get_paths()["stdlib"])
        for pkg in STDLIB:
            shutil.copytree(lib / pkg, wd / "Lib" / pkg, ignore=shutil.ignore_patterns("__pycache__"))
    elif fx == "repo":                                  # this repo at PIN, without its history
        wd.mkdir(parents=True)
        tar = subprocess.run(["git", "-C", str(REPO), "archive", PIN], capture_output=True, check=True).stdout
        subprocess.run(["tar", "-x", "-C", str(wd)], input=tar, check=True)
    else:
        shutil.copytree(FIX / fx, wd, ignore=shutil.ignore_patterns("__pycache__"))
    if TASKS[task].get("overlay"):
        shutil.copytree(FIX / TASKS[task]["overlay"], wd, dirs_exist_ok=True)
    subprocess.run(["git", "init", "-q"], cwd=wd)


def session_numbers(wd):
    """Numbers from the run's session file(s): model turns, timing, tokens, what the harness did."""
    r = collections.Counter()
    fired, stops, peak, first = collections.Counter(), collections.Counter(), 0, None
    after_note, last_text = None, ""   # grounding: calls made after the newest "check these" note; the newest answer
    for f in sorted((wd / ".sessions").rglob("*.jsonl")):
        for line in f.read_text(errors="replace").splitlines():
            try:
                e = json.loads(line)
            except ValueError:
                continue
            m = e.get("message") or {}
            if e.get("type") == "message" and m.get("role") == "assistant":
                u, parts = m.get("usage") or {}, [c for c in m.get("content") or [] if isinstance(c, dict)]
                calls = sum(1 for c in parts if c.get("type") == "toolCall")
                if after_note is not None:
                    after_note += calls
                last_text = "".join(c.get("text", "") for c in parts if c.get("type") == "text").strip() or last_text
                r["web"] += sum(1 for c in parts if c.get("type") == "toolCall" and c.get("name") in ("web_search", "fetch_content", "get_search_content"))
                first = first if first is not None else (u.get("input") or 0) + (u.get("cacheRead") or 0)
                r["turns"] += 1; r["calls"] += calls; r["call_turns"] += calls > 0; r["batch_turns"] += calls > 1
                r["output"] += u.get("output") or 0; r["model_ms"] += m.get("durationMs") or 0
                r["think"] += round(sum(len(c.get("thinking") or "") for c in parts if c.get("type") == "thinking") / EST)
                peak = max(peak, (u.get("input") or 0) + (u.get("cacheRead") or 0))
                stops[m.get("stopReason")] += 1
            elif e.get("type") == "message" and m.get("role") == "toolResult":
                r["tool_errors"] += bool(m.get("isError"))
            elif e.get("type") == "custom" and e.get("customType") == "harness-log":
                d = e.get("data") or {}
                if d.get("ext") == "perf-harness" and d.get("kind") == "turn":
                    r["first_ms"] += d.get("first") or 0; r["tool_ms"] += d.get("toolMs") or 0
                elif d.get("ext") == "agents-harness" and d.get("kind") == "delegate-finished":
                    r["helpers"] += 1; r["helper_out"] += d.get("out") or 0; r["helper_ms"] += d.get("ms") or 0
                    fired["agents:delegate"] += 1
                else:
                    fired[f'{d.get("ext")}:{d.get("kind")}'] += 1
                    if d.get("ext") in ("hooks-harness", "nudges-harness") and d.get("kind") in ("ungrounded-claim", "unsourced-answer", "lookup-skipped"):
                        r["g_flags"] += d.get("judge") == "flag"; r["g_notes"] += d.get("mode") == "note"
                        r["g_verbatim"] += "verbatim" in d
                        if d.get("mode") == "note":
                            after_note = 0
            elif e.get("type") == "custom_message" and str(e.get("customType")).startswith("loop-guard"):
                fired["loop-guard:" + str(e.get("customType"))[11:]] += 1
    if after_note is not None:         # what the model did with the note: looked something up, or only labelled it
        r["g_checked"] += after_note > 0
        r["g_hedged"] += after_note == 0 and bool(re.search(r"unverified|not verified|could ?n[o']t verify|unconfirmed", last_text, re.I))
    notes = [f for f in (wd / ".agent").rglob("*") if f.is_file() and "reports" not in f.parts] if (wd / ".agent").exists() else []
    return dict(r, peak=peak, grew=peak - (first or 0), stops=dict(stops), fired=dict(fired), notes=len(notes))


def run(label, task, n, provider, thinking, env_extra):
    spec = TASKS[task]
    wd = WORK / label / f"{task}-{time.strftime('%H%M%S')}"   # kept: a failed run can be looked at afterwards
    setup(task, wd)
    # no delegate hint: in print mode a background helper never reports back and `pi -p` does not exit (seen
    # 2026-11-10: the run settled, the answer child was gone without a report, pi waited until killed)
    env = {**os.environ, "PI_OFFLINE": "1", "PI_TELEMETRY": "0", "ROUTER_DELEGATE_MODE": "shadow", **spec.get("env", {}), **env_extra}
    answers, rc, t0 = [], 0, time.time()
    for i, prompt in enumerate(spec["prompts"]):
        cmd = [PI, "-p", "--mode", "json", "--provider", provider, "--model", "qwen3.8-27b", "--thinking", thinking,
               "--session-dir", str(wd / ".sessions")] + (["-c"] if i else []) + [prompt]
        with open(wd / f".pi-{i}.jsonl", "w") as out, open(wd / f".pi-{i}.err", "w") as err:
            try:
                rc = subprocess.run(cmd, cwd=wd, stdin=subprocess.DEVNULL, stdout=out, stderr=err, env=env, timeout=900).returncode
            except subprocess.TimeoutExpired:
                rc = "timeout"
        text = ""
        for line in open(wd / f".pi-{i}.jsonl", errors="replace"):
            try:
                e = json.loads(line)
            except ValueError:
                continue
            m = e.get("message") or {}
            if e.get("type") == "message_end" and m.get("role") == "assistant":
                t = "".join(c.get("text", "") for c in m.get("content") or [] if c.get("type") == "text").strip()
                text = t or text
        answers.append(text)
        if rc != 0:
            break
    wall = round(time.time() - t0, 1)
    score = None
    try:
        ok = spec["check"](wd, answers) if rc == 0 else False
        if isinstance(ok, tuple):
            ok, score = ok
        ok = bool(ok)
    except Exception as ex:                      # a broken project is a failed run, not a broken benchmark
        ok = False; answers.append(f"check error: {ex}")
    rubric = grade(task, answers[-1] if answers else "") if rc == 0 else None
    if spec.get("rubric_decides") and rubric is not None:   # free-form answers: the phrase check missed right ones
        ok = rubric == 1.0
    parts = [x for x in (score, rubric) if x is not None]
    score = round(sum(parts) / len(parts), 2) if parts else None
    row = dict(ts=time.strftime("%Y-%m-%d %H:%M:%S"), label=label, task=task, n=n, provider=provider, thinking=thinking,
               env=env_extra, rc=rc, wall_s=wall, **session_numbers(wd), wd=str(wd), answers=[x[:1500] for x in answers])
    row["pass"] = ok
    row["score"], row["rubric"] = score, rubric
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print(f"{label} {task}#{n}: {'pass' if ok else 'FAIL'} score={score} {wall}s turns={row.get('turns', 0)} notes={row.get('notes', 0)} out={row.get('output', 0)} "
          f"think={row.get('think', 0)} fired={row['fired']}", flush=True)
    return row


def report(labels):
    rows = [json.loads(l) for l in OUT.read_text().splitlines() if l.strip()] if OUT.exists() else []
    labels = labels or list(dict.fromkeys(r["label"] for r in rows))
    med = lambda xs: statistics.median(xs) if xs else 0
    print("| label | task | pass | score | wall s | model s | turns | output | thinking | batching | ctx grew | web calls | notes | helpers | helper out | grounding | fired |\n|" + "---|" * 17)
    for label in labels:
        mine = [r for r in rows if r["label"] == label]
        for task in list(TASKS) + ["ALL"]:
            rs = mine if task == "ALL" else [r for r in mine if r["task"] == task]
            if not rs:
                continue
            agg = (lambda k: sum(r.get(k, 0) for r in rs)) if task == "ALL" else (lambda k: med([r.get(k, 0) for r in rs]))
            fired = collections.Counter()
            for r in rs:
                fired.update(r.get("fired") or {})
            batch = 100 * sum(r.get("batch_turns", 0) for r in rs) / max(sum(r.get("call_turns", 0) for r in rs), 1)
            scores = [r["score"] for r in rs if r.get("score") is not None]
            sc = f"{sum(scores) / len(scores):.2f}" if scores else "-"
            g = lambda k: sum(r.get(k, 0) for r in rs)
            ground = f"{g('g_flags')}/{g('g_notes')}/{g('g_checked')}/{g('g_hedged')}" if g("g_flags") or g("g_notes") else "-"
            print(f"| {label} | {task} | {sum(r['pass'] for r in rs)}/{len(rs)} | {sc} | {agg('wall_s'):.0f} | {agg('model_ms') / 1000:.0f} | "
                  f"{agg('turns'):.0f} | {agg('output'):.0f} | {agg('think'):.0f} | {batch:.0f}% | {agg('grew'):.0f} | {agg('web'):.0f} | {agg('notes'):.0f} | {agg('helpers'):.0f} | {agg('helper_out'):.0f} | {ground} | "
                  f"{', '.join(f'{k.replace('-harness', '')} {v}' for k, v in fired.most_common(5))} |")
    print("\nPer task: medians over the repeats; ALL: sums. batching = turns with 2+ calls / turns with calls; ctx grew = "
          "context at the end minus the first request. score = mean content score (held-out points and rubric). grounding = "
          "judge flags / notes sent / checked after a note / hedged after a note.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("label", nargs="*")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--tasks", default=",".join(OFFLINE), help="task names, or a group: `web`, `hard`")
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--env", action="append", default=[])
    ap.add_argument("--thinking", default="medium")
    ap.add_argument("--provider", default="local-160k")
    a = ap.parse_args()
    if a.report:
        report(a.label); sys.exit(0)
    if len(a.label) != 1:
        ap.error("one label")
    env = dict(kv.split("=", 1) for kv in a.env)
    for n in range(1, a.repeats + 1):            # repeats outermost: drift over time hits every task alike
        for task in [t for name in a.tasks.split(",") for t in (WEB if name == "web" else HARD if name == "hard" else [name])]:
            run(a.label[0], task, n, a.provider, a.thinking, env)
    report([a.label[0]])
