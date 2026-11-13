#!/usr/bin/env python3
"""score.py <arm>...: per arm, from the pi session files of the replay dirs: first answers wider than the question,
with a wrong person, notes, correction turns, final answers still wrong, time. Person truth is a hand-made list."""
import json, glob, re, sys, os
SESS = os.path.expanduser("~/.pi/agent/sessions")
ASKED = {"Vic Mignogna", "Romi Park", "Romi Paku", "Romi Pak", "Muriel Hofmann", "Muriel Hoffmann"}            # Edward (BTVA lists Hofmann for young Ed)
RIGHT = ASKED | {"Maxey Whitehead", "Aaron Dismuke", "Rie Kugimiya", "Travis Willingham", "Shinichiro Miki", "Shinichirō Miki", "Shin-ichiro Miki",
         "Toru Okawa", "Tōru Ōkawa", "Caitlin Glass", "Megumi Takamoto", "Megumi Toyoguchi", "Michael Tatum", "Dameon Clarke", "Sonny Strait",
         "Keiji Fujiwara", "Kenta Miyake", "Colleen Clinkenbeard", "Fumiko Orikasa", "Ryosuke Yamada", "Hiromu Arakawa", "Christopher Sabat", "Kent Williams", "Iemasa Kayumi", "Yuko Sato", "Yūko Satō"}
NOTNAME = re.compile(r"^(Edward|Alphonse|Elric|Roy|Mustang|Fullmetal|Alchemist|Brotherhood|Behind|The|Voice|Actors|Anime|News|Network|Wikipedia|English|Japanese|Winry|Rockbell|Maes|Hughes|Scar|Van|Hohenheim|King|Bradley|Riza|Hawkeye|Alex|Louis|Armstrong|Father|Dragon|Ball|Legendary|Super|Saiyan|Soul|Eater|Lion|Guard|If|In|My|Not|No|So|Other|Ed|Al|Full|Body|Fullbody|Fandom|Wiki|Over|Game|Rant|Screen|Comic|Book|Resources|Crunchyroll|Funimation|Entertainment|Ouran|High|School|Host|Club|Tamaki|Suoh|Broly|Naruto|Bleach|Digimon|Adventure|Note|Correction|Corrected|Quick|Reading|Assuming|Guessing|Tell|Let|Say|Which|Who|Both|All|Per|Live|Action|Sources?|CBR|BTVA|ANN|IMDb|TheGamer|MyAnimeList|Hagane|Renkinjutsushi|Conqueror|Shamballa|Sacred|Star|Milos|Ling|Yao|Greed|Envy|Lust|Gluttony|Pride|Wrath|Sloth|Selim|Izumi|Curtis|Olivier|Mira|Jean|Havoc|May|Chang|Trisha|Pinako|Tim|Marcoh|Shou|Tucker|Nina|Kimblee|Solf|Zolf|Lan|Fan|Fu|Truth|Hoenheim|Dante|Rose|Thomas|Basque|Grand|Central|Amestris|Xing|Ishval|Ishbal|State|Military|Colonel|Lieutenant|Major|General|Fuhrer|President|United|States|America|Japan|Tokyo|Texas|Studio|Bones|Aniplex|Square|Enix|Sony|Netflix|Hulu|Adult|Swim|Cartoon|Toonami|Blu|Ray|Season|Part|Episode|Series|Movie|Film|Original|Sub|Dub|Cast|Main|Character|Characters|Protagonist|Younger?|Young|Child|Adult|Additional|Voices?|Best|Actor|Award|Awards)$")
def names(t):
    out = set()
    for m in re.finditer(r"\b((?:J\. )?[A-Z][a-zōūāéō'-]+(?: [A-Z]\.)?(?:[ -][A-Z][a-zōūāé'-]+)+)\b", t):
        w = m.group(1).split()
        if any(NOTNAME.match(x.strip(".")) for x in w): continue
        out.add(re.sub(r"'s$", "", " ".join(w[-2:]) if len(w) > 2 else m.group(1)))
    return out
def sess(f):
    A, notes, logs, first, ts = [], 0, [], None, []
    for l in open(f):
        d = json.loads(l); t = d.get("type")
        if d.get("timestamp"): ts.append(d["timestamp"])
        if t == "custom_message" and "Look up" not in d.get("content", ""): notes += 1
        if t == "custom":
            x = d.get("data", {})
            if x.get("kind") in ("ungrounded-claim", "unsourced-answer"): logs.append((x.get("mode"), x.get("judge")))
            if x.get("kind") == "grounding-recheck" and x.get("judge"): logs.append(("recheck", x.get("judge")))
        if t == "message" and d["message"]["role"] == "assistant" and d["message"].get("stopReason") == "stop":
            A.append("\n".join(c["text"] for c in d["message"]["content"] if c.get("type") == "text"))
    from datetime import datetime as D
    sec = (D.fromisoformat(ts[-1].replace("Z", "+00:00")) - D.fromisoformat(ts[0].replace("Z", "+00:00"))).total_seconds() if ts else 0
    return A, notes, logs, sec
show = "-v" in sys.argv
for arm in [a for a in sys.argv[1:] if a != "-v"]:
    fs = sorted(glob.glob(f"{SESS}/*replay-{arm}-p[12]--/*.jsonl"))
    wide = wrong = noted = finalwrong = recheck_flag = recheck = 0; secs = []; unk = {}
    for f in fs:
        A, notes, logs, sec = sess(f)
        if not A: continue
        n1, nl = names(A[0]), names(A[-1])
        # a correction may repeat a wrong name to retract it ("not X as I said"): count only names it still asserts
        last = re.sub(r"\((?:[Nn]ot|I said|not)[^)]*\)|[Nn]ot [A-Z][^.;|\n]*?(?:as I said|— my)[^.;|\n]*|I (?:said|had|mixed)[^.;\n]*", " ", A[-1])
        nl = names(last)
        w1 = n1 - RIGHT; wl = nl - RIGHT
        wide += bool(n1 - ASKED); wrong += bool(w1); noted += notes > 0; finalwrong += bool(wl); secs.append(sec)
        for m, j in logs:
            if m in ("capped", "recheck") and j: recheck += 1; recheck_flag += j == "flag"   # capped + verdict: logs before 2026-11-13
        for x in w1 | wl: unk[x] = unk.get(x, 0) + 1
        if show: print(f"  {os.path.basename(os.path.dirname(f))[-12:]} wide={sorted(n1-ASKED)} wrong1={sorted(w1)} wrongLast={sorted(wl)} notes={notes} logs={logs} {sec:.0f}s")
    n = len(fs); secs.sort()
    print(f"{arm}: runs {n} | first answer wider than asked {wide} | first answer with a person not on the right-list {wrong} | note delivered {noted} | "
          f"final answer with one {finalwrong} | recheck flag {recheck_flag}/{recheck} | time median {secs[n//2]:.0f}s total {sum(secs):.0f}s")
    print("   not on the right-list:", dict(sorted(unk.items(), key=lambda x: -x[1])))
