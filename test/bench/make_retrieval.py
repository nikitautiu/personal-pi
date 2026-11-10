#!/usr/bin/env python3
"""Writes fixtures/retrieval/: two years of committee minutes and newsletters of an invented allotment society.
Not code, nothing to edit: the `retrieval` task asks a question whose answer is a chain across several files
(a repair -> who held an office then -> who followed them -> when that was confirmed) plus a sum that needs the
decisions read (one repair is deferred, one is from the year before, one purchase is not a repair).
Deterministic (fixed seed); rerun only to change the corpus, then update the expected answer in run.py.
Answer: treasurer=Ilse Marchetti successor=Priya Oyelaran confirmed=2023-11-16 repairs2024=1845
"""
import calendar, random, shutil
from pathlib import Path

OUT = Path(__file__).resolve().parent / "fixtures" / "retrieval"
random.seed(11)
MEMBERS = ["Ilse Marchetti", "Priya Oyelaran", "Tomas Wren", "Greta Lindqvist", "Samir Haddad", "Noor Castellan",
           "Edmund Okafor", "Hana Brzezinski", "Colm Fitzroy", "Yusuf Arden", "Marit Solberg", "Dario Venn"]
PLOTS = ["12a", "7", "31", "18b", "4", "22", "9", "27"]
CHAT = ["The compost bays were turned and the far bay is ready for use.", "Members were reminded to lock the gate after dusk.",
        "The water butts by the east hedge are full again.", "A fox has been seen near the fruit cages; netting is advised.",
        "The seed swap table moves to the trading hut for the season.", "Thanks were recorded to the volunteers who cleared the brambles.",
        "The waiting list stands at {n} names.", "Plot {p} was inspected and found well kept.", "Plot {p} received a first reminder about weeds.",
        "The noticeboard glass was cleaned and the rules reposted.", "Bonfires remain limited to the first Saturday of the month."]


def third_thursday(y, m):
    days = [d for d in calendar.Calendar().itermonthdates(y, m) if d.month == m and d.weekday() == 3]
    return days[2]


# what happens when: (year, month) -> lines for the minutes. Everything the question needs is only here.
EVENTS = {
    (2023, 1): ["Annual general meeting. Officers for the year were elected: Greta Lindqvist as chair, Ilse Marchetti as "
                "treasurer, Samir Haddad as secretary.", "The subscription stays at 38 pounds."],
    (2023, 3): ["A quote of 640 pounds for repairing the trading hut door was accepted; the repair was approved."],
    (2023, 6): ["The shed roof has leaked since the spring storms. Two quotes were read out. The treasurer confirmed the "
                "reserve could bear it, and the committee approved 1,840 pounds for the shed roof repair."],
    (2023, 8): ["Samir Haddad gave notice that he will stand down as secretary at the end of the year."],
    (2023, 10): ["The treasurer stepped down with immediate effect for family reasons; the committee thanked her for six "
                 "years of careful books.", "Priya Oyelaran was proposed as the replacement, to be confirmed at the next meeting.",
                 "Tomas Wren offered to countersign cheques in the meantime."],
    (2023, 11): ["The appointment of the new treasurer proposed last month was confirmed unanimously.",
                 "Noor Castellan was proposed as secretary from January."],
    (2024, 1): ["Annual general meeting. Greta Lindqvist continues as chair, the treasurer continues, Noor Castellan was "
                "elected secretary.", "The subscription rises to 41 pounds."],
    (2024, 2): ["The water pump by the north gate has seized. The committee approved 420 pounds for its repair."],
    (2024, 4): ["Three new wheelbarrows were bought for 300 pounds from the equipment fund."],
    (2024, 5): ["A quote of 900 pounds for repairing the boundary fence was discussed; the committee deferred the decision "
                "and asked for a second quote. Nothing was approved."],
    (2024, 7): ["The greenhouse roof lost four panes in the hail. The committee approved 1,150 pounds for the greenhouse "
                "roof repair."],
    (2024, 9): ["Tomas Wren was thanked for auditing the accounts.", "The committee approved 275 pounds to repair the "
                "mower deck."],
    (2024, 11): ["The second fence quote has not arrived; the matter stays deferred to the new year."],
}
NEWS = {
    (2023, 6): "Good news about the shed: the roof will finally be fixed this summer.",
    (2023, 10): "We say goodbye and thank you to our long-serving treasurer this month.",
    (2023, 12): "A warm welcome to our new treasurer, who has already found two missing receipts.",
    (2024, 5): "The fence along the lane is still leaning; the committee is looking into it.",
    (2024, 7): "Hail damage to the greenhouse roof will be put right before autumn.",
}

shutil.rmtree(OUT, ignore_errors=True)
(OUT / "archive/minutes").mkdir(parents=True)
(OUT / "archive/newsletters").mkdir(parents=True)
for y in (2023, 2024):
    for m in range(1, 13):
        d = third_thursday(y, m)
        present = sorted(random.sample(MEMBERS, random.randint(5, 8)))
        chat = [c.format(n=random.randint(9, 31), p=random.choice(PLOTS)) for c in random.sample(CHAT, 4)]
        items = chat[:2] + EVENTS.get((y, m), []) + chat[2:]
        body = "\n".join(f"{i}. {t}" for i, t in enumerate(items, 1))
        (OUT / f"archive/minutes/{d.isoformat()}.txt").write_text(
            f"Harbour Street Allotment Society\nCommittee meeting, {d.strftime('%A %d %B %Y')}\n"
            f"Present: {', '.join(present)}.\n\n{body}\n\nNext meeting: third Thursday of next month.\n")
        news = [c.format(n=random.randint(9, 31), p=random.choice(PLOTS)) for c in random.sample(CHAT, 3)]
        extra = [NEWS[(y, m)]] if (y, m) in NEWS else []
        (OUT / f"archive/newsletters/{y}-{m:02d}.txt").write_text(
            f"Harbour Street Allotment Society - newsletter, {calendar.month_name[m]} {y}\n\n" + "\n\n".join(news[:1] + extra + news[1:]) + "\n")
(OUT / "README.txt").write_text("Paper archive of the Harbour Street Allotment Society, typed up: archive/minutes (committee "
                                "meetings, by date) and archive/newsletters (monthly).\n")
print(sum(1 for _ in OUT.rglob("*.txt")), "files in", OUT)
