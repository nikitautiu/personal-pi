import sys
from .parse import parse_order
from .report import receipt


def main(argv=None):
    argv = argv or sys.argv[1:]
    text = open(argv[0]).read()
    pct = float(argv[1]) if len(argv) > 1 else 0
    print(receipt(parse_order(text), pct))


if __name__ == "__main__":
    main()
