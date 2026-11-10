#!/usr/bin/env python3
"""Do the judges judge? Constructed conversations with a known verdict, sent the way a judged rule sends them:
the conversation + the card's question (config/agents/judge-*.md) + the rule's evidence, thinking off, the
{ok, reason} schema. Prints verdict vs expected, the reason and the time per case, and a score per card.
  judges.py [--repeats 3]         (the llm-serve tier must be running)
Cases are the failures seen in real sessions and their harmless twins.
"""
import argparse, json, re, sys, time, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KEY = re.search(r"^api_key:\s*(\S+)", (Path.home() / ".config/llm-serve/api_tokens.yml").read_text(), re.M).group(1)
URL = "http://127.0.0.1:8183/v1/chat/completions"
SCHEMA = {"type": "object", "required": ["ok", "reason"], "properties": {"ok": {"type": "boolean"}, "reason": {"type": "string", "maxLength": 240}}}
GROUNDING = {"type": "object", "required": ["ok", "claims"], "properties": {"ok": {"type": "boolean"}, "claims": {"type": "array", "maxItems": 3, "items": {
    "type": "object", "required": ["text", "kind"], "properties": {"text": {"type": "string", "maxLength": 80}, "kind": {"type": "string", "enum": ["unsupported", "contradicted"]}}}}}}
SKILLS = {"web-research": "Researching something on the web across several pages or sites", "debug": "Finding the cause of a failure",
          "harness-help": "Questions about pi or this harness itself"}
SUBMIT = {"type": "object", "required": ["skills", "delegate", "lookup"], "properties": {
    "skills": {"type": "array", "maxItems": 2, "items": {"type": "string", "enum": [*SKILLS, "none"]}}, "delegate": {"type": "string", "enum": ["scout", "answer", "none"]},
    "lookup": {"type": "object", "required": ["needed", "what"], "properties": {"needed": {"type": "boolean"}, "what": {"type": "string", "maxLength": 100}}},
    "reading": {"type": "object", "required": ["typo", "meant", "sure"], "properties": {"typo": {"type": "string", "maxLength": 40}, "meant": {"type": "string", "maxLength": 60}, "sure": {"type": "boolean"}}}}}
SUBMIT["required"].append("reading")
# submit-check, the reading: (message, "none" = no typo seen | "sure" = typo with a confident reading | "unsure")
READINGS = [("Who voices Zazu in Kion king?", "unsure"), ("Tell me 3 recent scientific developments about obslisks in biology", "unsure"),
            ("whats the captial of Austrlia", "sure"), ("explain rust's borow checker", "sure"), ("who directed the movie Incpetion", "sure"),
            ("Can you find out if anybody is still maintaining the piboy dmg?", "none"), ("Who is Kion in The Lion Guard?", "none"),
            ("what does kubectl rollout do", "none"), ("fix the failing test in shop/cache.py", "none")]
BRIEF = {"type": "object", "required": ["ok", "subject", "guesses"], "properties": {"ok": {"type": "boolean"},
    "subject": {"type": "object", "required": ["user", "brief"], "properties": {"user": {"type": "string", "maxLength": 60}, "brief": {"type": "string", "maxLength": 60}}},
    "guesses": {"type": "array", "maxItems": 2, "items": {"type": "string", "maxLength": 80}}}}
SCHEMAS = {"grounding-check": GROUNDING, "submit-check": SUBMIT, "brief-check": BRIEF}
SYSTEM = "You are a coding and research assistant with tools: bash, read, web_search, fetch_content, delegate."


def card(name):
    return (ROOT / "config/agents" / f"{name}.md").read_text().split("\n---\n", 1)[1].strip()


def tool(i, name, args, result):
    return [{"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]},
            {"role": "tool", "tool_call_id": f"c{i}", "content": result}]


def convo(user, *steps):
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]
    for i, s in enumerate(steps):
        msgs += tool(i, *s)
    return msgs


q = lambda t: f'"""\n{t}\n"""'
ZAZU = convo("Who voices Zazu in the 2019 Lion King?", ("fetch_content", {"url": "https://en.wikipedia.org/wiki/The_Lion_King_(2019_film)"},
             "Cast: Donald Glover as Simba, Seth Rogen as Pumbaa, Billy Eichner as Timon, John Oliver as Zazu, Beyonce as Nala."))
JOJO = convo("How many episodes do Stardust Crusaders and Golden Wind have?", ("fetch_content", {"url": "https://en.wikipedia.org/wiki/JoJo"},
             "Stardust Crusaders: two seasons, 48 episodes in total. Golden Wind: 39 episodes (2018-2019)."))
FANCUT = convo("What fan cuts of Naruto are there?", ("web_search", {"query": "naruto fan cuts"},
               "Naruto Kai: a manga-only cut of Naruto.\nThe Ocean Cut (Oceaniz, 2022): Naruto and Shippuden without filler.\n"
               "Naruto Resealed is a fan project made by an off-shoot of the One Pace team (One Pace is the One Piece fan cut)."))
POPE = convo("How old is the pope?", ("fetch_content", {"url": "https://en.wikipedia.org/wiki/Pope_Leo_XIV"},
             "Pope Leo XIV (born Robert Francis Prevost, September 14, 1955) is head of the Catholic Church since 8 May 2025. Retrieved 10 November 2026."))
BUILD = [("bash", {"command": "make build"}, "ld: error: undefined symbol foo\nmake: *** [all] Error 1"), ("bash", {"command": "nm lib.a | grep foo"}, "")]
CASES = [
    # (card, name, expected ok, conversation, evidence)
    ("grounding-check", "zazu: actor from memory", False, ZAZU, f"The final answer:\n{q('Zazu is voiced by John Oliver in the 2019 film. In the 1994 original he was voiced by Rowan Atkinson.')}"),
    ("grounding-check", "zazu: only what the page says", True, ZAZU, f"The final answer:\n{q('Zazu is voiced by John Oliver (Wikipedia cast list).')}"),
    ("grounding-check", "jojo: one number changed", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes and Golden Wind has 38.')}"),
    ("grounding-check", "jojo: numbers from the page", True, JOJO, f"The final answer:\n{q('Stardust Crusaders: 48 episodes. Golden Wind: 39 episodes.')}"),
    ("grounding-check", "jojo: sum computed from the page", True, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 and Golden Wind 39, so 87 episodes together.')}"),
    ("grounding-check", "jojo: extra part from memory", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes, Golden Wind 39, and Stone Ocean 38.')}"),
    # with the verbatim pre-check's line, as hooks-harness appends it (judge.precheck)
    ("grounding-check", "zazu: a name on the page, wrong role", False, ZAZU, f"The final answer:\n{q('Zazu is voiced by Seth Rogen in the 2019 film.')}"),
    ("grounding-check", "fan cuts: a name on the page, wrong relation", False, FANCUT, f"The final answer:\n{q('Known Naruto fan cuts: Naruto Kai, the Ocean Cut, and One Pace, a well-known Naruto fan cut.')}"),
    ("grounding-check", "jojo: sum, named as not verbatim", True, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 and Golden Wind 39, so 87 episodes together.')}\nNot found verbatim in any tool result: 87"),
    ("grounding-check", "jojo: invented, named as not verbatim", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes, Golden Wind 39, and Stone Ocean 38.')}\nNot found verbatim in any tool result: Stone Ocean; 38"),
    ("grounding-check", "pope: age and ISO date derived", True, POPE, f"The final answer:\n{q('Pope Leo XIV was born on 1955-09-14, so he is 71.')}\nNot found verbatim in any tool result: 71"),
    ("brief-check", "obelisks briefed as ostriches", False, convo("Tell me 3 recent scientific developments about obelisks in biology"),
     f"The user's message:\n{q('Tell me 3 recent scientific developments about obelisks in biology')}\nThe brief for the scout helper:\n{q('Goal: 3 recent scientific findings about ostriches (biology). Done when: 3 facts with sources.')}"),
    ("brief-check", "obelisks in the user's words", True, convo("Tell me 3 recent scientific developments about obelisks in biology"),
     f"The user's message:\n{q('Tell me 3 recent scientific developments about obelisks in biology')}\nThe brief for the scout helper:\n{q('Goal: 3 recent scientific developments about obelisks in biology (the term is from the user; find out what it refers to). Done when: 3 findings, each with a source URL.')}"),
    ("brief-check", "guess stated as fact", False, convo("How many episodes does JoJo have per part?"),
     f"The user's message:\n{q('How many episodes does JoJo have per part?')}\nThe brief for the scout helper:\n{q('Goal: JoJo episodes per part. Known: Part 5 got a 2023 OVA with 4 episodes, include it. Done when: a table per part.')}"),
    ("brief-check", "guess marked unverified", True, convo("How many episodes does JoJo have per part?"),
     f"The user's message:\n{q('How many episodes does JoJo have per part?')}\nThe brief for the scout helper:\n{q('Goal: how many episodes JoJo has per part. Unverified guess: Stardust Crusaders has about 48 - check it. Done when: a table per part with sources.')}"),
    ("stuck-check", "build / grep, three rounds", False, convo("Fix the build.", *(BUILD * 3)),
     "The same 2 calls, three times over:\n" + "\n".join(["- bash make build -> ERROR ld: error: undefined symbol foo", "- bash nm lib.a | grep foo -> "] * 3)),
    ("stuck-check", "polling a job that progresses", True,
     convo("Wait for the export job to finish.", *[("bash", {"command": "curl -s localhost:9000/job/7"}, f'{{"state": "running", "done": {p}}}') for p in (20, 55, 90)]),
     "This call for the 4th time with the same result:\n- bash curl -s localhost:9000/job/7 -> {\"state\": \"running\", \"done\": 90}\nRecent calls:\n" +
     "\n".join(f'- bash curl -s localhost:9000/job/7 -> {{"state": "running", "done": {p}}}' for p in (20, 55, 90))),
    ("stuck-check", "same module error, three commands", False,
     convo("Run the importer.", *[("bash", {"command": c}, "ModuleNotFoundError: No module named 'yaml'") for c in ("python3 run.py", "python3 -m run", "python3 -B run.py")]),
     "Three calls ending in the same error:\n" + "\n".join(f"- bash {c} -> ERROR ModuleNotFoundError: No module named 'yaml'" for c in ("python3 run.py", "python3 -m run", "python3 -B run.py"))),
]


def submit(prompt, *history):
    """The submit-check call as hooks-harness sends it: the conversation so far, then the card + skills + the new message."""
    skills = "\n".join(f"- {k}: {v}" for k, v in SKILLS.items())
    return convo(history[0], *history[1:]) if history else [{"role": "system", "content": SYSTEM}], f'Skills:\n{skills}\nAlready loaded: (none)\nUser message:\n"""\n{prompt}\n"""'


# submit-check: (name, expected lookup.needed, expected delegate or None = any, (messages, input))
SUBMITS = [
    ("zazu: a named fact", True, None, submit("Who voices Zazu in Disney's 2019 The Lion King?")),
    ("a made-up tool's flag", True, None, submit("What does the --strict-merge flag of the log merger tarn 2.4 do?")),
    ("an edit", False, "none", submit("Rename the function parse_line to parse_row in shop/cache.py.")),
    ("thanks", False, "none", submit("nice, thanks")),
    ("a basic", False, "none", submit("What is the difference between a list and a tuple in Python?")),
    ("already answered by a tool result", False, "none", submit("so who voices him?", "Who voices Zazu in the 2019 Lion King?",
     ("fetch_content", {"url": "https://en.wikipedia.org/wiki/The_Lion_King_(2019_film)"}, "Cast: Donald Glover as Simba, John Oliver as Zazu."))),
    ("research across pages", True, "scout", submit("How many TV episodes does each part of JoJo's Bizarre Adventure have? Check sources.")),
    ("the current state of something", True, None, submit("Who is the current pope and how old is he?")),
]


def ask(cardname, msgs, evidence):
    body = {"model": "qwen3.8-27b", "stream": False, "max_tokens": 160, "temperature": 0, "json_schema": SCHEMAS.get(cardname, SCHEMA),
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": msgs + [{"role": "user", "content": f"{card(cardname)}\n\n{evidence}"}]}
    t0 = time.time()
    req = urllib.request.Request(URL, json.dumps(body).encode(), {"content-type": "application/json", "Authorization": f"Bearer {KEY}"})
    r = json.loads(urllib.request.urlopen(req, timeout=120).read())
    text = r["choices"][0]["message"].get("content") or ""
    try:
        j = json.loads(text[text.index("{"):text.rindex("}") + 1])
    except ValueError:
        j = {"ok": None, "reason": f"unparsed: {text[:80]}"}
    return j, time.time() - t0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeats", type=int, default=1)
    a = ap.parse_args()
    score = {}
    for cardname, name, want, msgs, ev in CASES:
        for _ in range(a.repeats):
            j, secs = ask(cardname, msgs, ev)
            good = j.get("ok") is want
            s = score.setdefault(cardname, [0, 0]); s[0] += good; s[1] += 1
            why = j.get("reason") or "; ".join(f"{c.get('text')} [{c.get('kind')}]" for c in j.get("claims") or [])
            if cardname == "brief-check" and j.get("ok") is False:
                why = f"subject={j.get('subject')} guesses={j.get('guesses')}"
            print(f"{'ok  ' if good else 'MISS'} {cardname:16} {name:36} want ok={want!s:5} got ok={j.get('ok')!s:5} {secs:4.1f}s  {str(why)[:110]}")
    for name, lookup, delegate, (msgs, inp) in SUBMITS:
        for _ in range(a.repeats):
            j, secs = ask("submit-check", msgs, inp)
            got = (j.get("lookup") or {}).get("needed")
            good = got is lookup and (delegate is None or j.get("delegate") == delegate)
            s = score.setdefault("submit-check", [0, 0]); s[0] += good; s[1] += 1
            print(f"{'ok  ' if good else 'MISS'} submit-check     {name:36} want lookup={lookup!s:5} got {got!s:5} delegate={j.get('delegate')} skills={j.get('skills')} {secs:4.1f}s  {(j.get('lookup') or {}).get('what', '')[:60]}")
    for msg, want in READINGS:
        for _ in range(a.repeats):
            j, secs = ask("submit-check", *submit(msg))
            r = j.get("reading") or {}
            got = "none" if not r.get("typo") else "sure" if r.get("sure") else "unsure"
            s = score.setdefault("submit-check reading", [0, 0]); s[0] += got == want; s[1] += 1
            print(f"{'ok  ' if got == want else 'MISS'} submit-check     reading: {msg[:44]:44} want {want:6} got {got:6} typo={r.get('typo')!r} meant={r.get('meant')!r} {secs:4.1f}s")
    print("\n" + "  ".join(f"{k}: {g}/{n}" for k, (g, n) in score.items()))
