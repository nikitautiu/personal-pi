#!/usr/bin/env python3
"""pi harness benchmark: did a harness change help? Not a model benchmark.

Each task is a small project (fixtures/<name>, or a copy of a few stdlib packages) + one or more prompts + a check.
A run = a fresh copy, `pi -p --mode json` per prompt against the running llm-serve tier, the check, and the numbers
read from the run's own session file (perf-harness turn logs, harness-log firings).

  run.py <label> [--tasks bugfix,feature] [--repeats 3] [--env KEY=VAL ...] [--thinking medium] [--provider local-160k]
  run.py --report [label ...]          # compare labels (all when none given)

An arm is a label plus the env it ran with (e.g. `--env NUDGES_DISABLE=1`). Compare arms only when they ran in the
same server session: desktop load moves speed by ~10% between days. Results: ~/models/results/pibench.jsonl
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
Delegation: the router's delegate hint is off by default here (arm `--env ROUTER_DELEGATE_MODE=hint` turns it on);
in print mode the delegate tool runs the helper as a plain child and waits. `helpers` = delegate calls, helper out =
the helpers' output tokens (their context never enters the main session).
"""
import argparse, collections, json, os, re, shutil, statistics, subprocess, sys, sysconfig, tempfile, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIX = HERE / "fixtures"
PI = str(Path.home() / ".local/bin/pi")
OUT = Path(os.environ.get("BENCH_OUT", Path.home() / "models/results/pibench.jsonl"))
WORK = Path(os.environ.get("BENCH_WORK", Path(tempfile.gettempdir()) / "pi-bench"))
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
    return subprocess.run([sys.executable, "-I", *args], cwd=wd, capture_output=True, text=True, timeout=60)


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
}


WEB = [t for t in TASKS if t.startswith("web-") and t != "web-session"]
OFFLINE = [t for t in TASKS if not t.startswith("web-")]


def setup(task, wd):
    shutil.rmtree(wd, ignore_errors=True)
    fx = TASKS[task]["fixture"]
    if fx is None:
        wd.mkdir(parents=True)
    elif fx == "stdlib":
        lib = Path(sysconfig.get_paths()["stdlib"])
        for pkg in STDLIB:
            shutil.copytree(lib / pkg, wd / "Lib" / pkg, ignore=shutil.ignore_patterns("__pycache__"))
    else:
        shutil.copytree(FIX / fx, wd, ignore=shutil.ignore_patterns("__pycache__"))
    subprocess.run(["git", "init", "-q"], cwd=wd)


def session_numbers(wd):
    """Numbers from the run's session file(s): model turns, timing, tokens, what the harness did."""
    r = collections.Counter()
    fired, stops, peak, first = collections.Counter(), collections.Counter(), 0, None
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
            elif e.get("type") == "custom_message" and str(e.get("customType")).startswith("loop-guard"):
                fired["loop-guard:" + str(e.get("customType"))[11:]] += 1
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
    try:
        ok = bool(spec["check"](wd, answers)) if rc == 0 else False
    except Exception as ex:                      # a broken project is a failed run, not a broken benchmark
        ok = False; answers.append(f"check error: {ex}")
    row = dict(ts=time.strftime("%Y-%m-%d %H:%M:%S"), label=label, task=task, n=n, provider=provider, thinking=thinking,
               env=env_extra, rc=rc, wall_s=wall, **session_numbers(wd), wd=str(wd), answers=[x[:1500] for x in answers])
    row["pass"] = ok
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print(f"{label} {task}#{n}: {'pass' if ok else 'FAIL'} {wall}s turns={row.get('turns', 0)} notes={row.get('notes', 0)} out={row.get('output', 0)} "
          f"think={row.get('think', 0)} fired={row['fired']}", flush=True)
    return row


def report(labels):
    rows = [json.loads(l) for l in OUT.read_text().splitlines() if l.strip()] if OUT.exists() else []
    labels = labels or list(dict.fromkeys(r["label"] for r in rows))
    med = lambda xs: statistics.median(xs) if xs else 0
    print("| label | task | pass | wall s | model s | turns | output | thinking | batching | ctx grew | web calls | notes | helpers | helper out | fired |\n|" + "---|" * 15)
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
            print(f"| {label} | {task} | {sum(r['pass'] for r in rs)}/{len(rs)} | {agg('wall_s'):.0f} | {agg('model_ms') / 1000:.0f} | "
                  f"{agg('turns'):.0f} | {agg('output'):.0f} | {agg('think'):.0f} | {batch:.0f}% | {agg('grew'):.0f} | {agg('web'):.0f} | {agg('notes'):.0f} | {agg('helpers'):.0f} | {agg('helper_out'):.0f} | "
                  f"{', '.join(f'{k.replace('-harness', '')} {v}' for k, v in fired.most_common(5))} |")
    print("\nPer task: medians over the repeats; ALL: sums. batching = turns with 2+ calls / turns with calls; ctx grew = "
          "context at the end minus the first request.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("label", nargs="*")
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--tasks", default=",".join(OFFLINE), help="task names, or the group `web`")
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
        for task in [t for name in a.tasks.split(",") for t in (WEB if name == "web" else [name])]:
            run(a.label[0], task, n, a.provider, a.thinking, env)
    report([a.label[0]])
