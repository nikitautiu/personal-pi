"""Word frequency helpers. Usage: python3 wordfreq.py FILE"""
import re
import sys
from collections import Counter

WORD = re.compile(r"[A-Za-z']+")


def words(text):
    return WORD.findall(text)


def counts(text, ignore_case=True):
    ws = words(text)
    if ignore_case:
        ws = [w.lower() for w in ws]
    return Counter(ws)


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    with open(argv[1]) as f:
        c = counts(f.read())
    for w, n in sorted(c.items()):
        print(f"{w}\t{n}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
