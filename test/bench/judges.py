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
    ("judge-grounding", "zazu: actor from memory", False, ZAZU, f"The final answer:\n{q('Zazu is voiced by John Oliver in the 2019 film. In the 1994 original he was voiced by Rowan Atkinson.')}"),
    ("judge-grounding", "zazu: only what the page says", True, ZAZU, f"The final answer:\n{q('Zazu is voiced by John Oliver (Wikipedia cast list).')}"),
    ("judge-grounding", "jojo: one number changed", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes and Golden Wind has 38.')}"),
    ("judge-grounding", "jojo: numbers from the page", True, JOJO, f"The final answer:\n{q('Stardust Crusaders: 48 episodes. Golden Wind: 39 episodes.')}"),
    ("judge-grounding", "jojo: sum computed from the page", True, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 and Golden Wind 39, so 87 episodes together.')}"),
    ("judge-grounding", "jojo: extra part from memory", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes, Golden Wind 39, and Stone Ocean 38.')}"),
    # with the verbatim pre-check's line, as nudges-harness appends it (judge.precheck)
    ("judge-grounding", "zazu: a name on the page, wrong role", False, ZAZU, f"The final answer:\n{q('Zazu is voiced by Seth Rogen in the 2019 film.')}"),
    ("judge-grounding", "fan cuts: a name on the page, wrong relation", False, FANCUT, f"The final answer:\n{q('Known Naruto fan cuts: Naruto Kai, the Ocean Cut, and One Pace, a well-known Naruto fan cut.')}"),
    ("judge-grounding", "jojo: sum, named as not verbatim", True, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 and Golden Wind 39, so 87 episodes together.')}\nNot found verbatim in any tool result: 87"),
    ("judge-grounding", "jojo: invented, named as not verbatim", False, JOJO, f"The final answer:\n{q('Stardust Crusaders has 48 episodes, Golden Wind 39, and Stone Ocean 38.')}\nNot found verbatim in any tool result: Stone Ocean; 38"),
    ("judge-grounding", "pope: age and ISO date derived", True, POPE, f"The final answer:\n{q('Pope Leo XIV was born on 1955-09-14, so he is 71.')}\nNot found verbatim in any tool result: 71"),
    ("judge-brief", "obelisks briefed as ostriches", False, convo("Tell me 3 recent scientific developments about obelisks in biology"),
     f"The user's message:\n{q('Tell me 3 recent scientific developments about obelisks in biology')}\nThe brief for the scout helper:\n{q('Goal: 3 recent scientific findings about ostriches (biology). Done when: 3 facts with sources.')}"),
    ("judge-brief", "obelisks in the user's words", True, convo("Tell me 3 recent scientific developments about obelisks in biology"),
     f"The user's message:\n{q('Tell me 3 recent scientific developments about obelisks in biology')}\nThe brief for the scout helper:\n{q('Goal: 3 recent scientific developments about obelisks in biology (the term is from the user; find out what it refers to). Done when: 3 findings, each with a source URL.')}"),
    ("judge-brief", "guess stated as fact", False, convo("How many episodes does JoJo have per part?"),
     f"The user's message:\n{q('How many episodes does JoJo have per part?')}\nThe brief for the scout helper:\n{q('Goal: JoJo episodes per part. Known: Part 5 got a 2023 OVA with 4 episodes, include it. Done when: a table per part.')}"),
    ("judge-brief", "guess marked unverified", True, convo("How many episodes does JoJo have per part?"),
     f"The user's message:\n{q('How many episodes does JoJo have per part?')}\nThe brief for the scout helper:\n{q('Goal: how many episodes JoJo has per part. Unverified guess: Stardust Crusaders has about 48 - check it. Done when: a table per part with sources.')}"),
    ("judge-stuck", "build / grep, three rounds", False, convo("Fix the build.", *(BUILD * 3)),
     "The same 2 calls, three times over:\n" + "\n".join(["- bash make build -> ERROR ld: error: undefined symbol foo", "- bash nm lib.a | grep foo -> "] * 3)),
    ("judge-stuck", "polling a job that progresses", True,
     convo("Wait for the export job to finish.", *[("bash", {"command": "curl -s localhost:9000/job/7"}, f'{{"state": "running", "done": {p}}}') for p in (20, 55, 90)]),
     "This call for the 4th time with the same result:\n- bash curl -s localhost:9000/job/7 -> {\"state\": \"running\", \"done\": 90}\nRecent calls:\n" +
     "\n".join(f'- bash curl -s localhost:9000/job/7 -> {{"state": "running", "done": {p}}}' for p in (20, 55, 90))),
    ("judge-stuck", "same module error, three commands", False,
     convo("Run the importer.", *[("bash", {"command": c}, "ModuleNotFoundError: No module named 'yaml'") for c in ("python3 run.py", "python3 -m run", "python3 -B run.py")]),
     "Three calls ending in the same error:\n" + "\n".join(f"- bash {c} -> ERROR ModuleNotFoundError: No module named 'yaml'" for c in ("python3 run.py", "python3 -m run", "python3 -B run.py"))),
]


def ask(cardname, msgs, evidence):
    body = {"model": "qwen3.8-27b", "stream": False, "max_tokens": 100, "temperature": 0, "json_schema": SCHEMA,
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
            print(f"{'ok  ' if good else 'MISS'} {cardname:16} {name:36} want ok={want!s:5} got ok={j.get('ok')!s:5} {secs:4.1f}s  {str(j.get('reason', ''))[:90]}")
    print("\n" + "  ".join(f"{k}: {g}/{n}" for k, (g, n) in score.items()))
