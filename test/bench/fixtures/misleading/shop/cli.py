"""python3 -m shop.cli <settings file> <name:qty:price> ..."""
import sys

from . import config, report


def invoice_for(settings_path, items):
    lines = []
    for item in items:
        name, qty, price = item.split(":")
        lines.append((name, int(qty), price))
    return report.format_invoice(lines, config.load(settings_path))


if __name__ == "__main__":
    print(invoice_for(sys.argv[1], sys.argv[2:]))
