"""Run: python3 tests/run_tests.py  (from the project root). Prints OK or the first failure."""
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from inventory.parse import parse_price, parse_order
from inventory.totals import order_total

ORDER = """# sample
widget, 3, 2.55
gadget, 1, 19.99
cable, 4, 0.29
"""

def test_parse_price():
    assert parse_price("2.55") == 255, parse_price("2.55")
    assert parse_price("0.29") == 29, parse_price("0.29")
    assert parse_price("19.99") == 1999, parse_price("19.99")

def test_total_no_discount():
    assert order_total(parse_order(ORDER)) == 765 + 1999 + 116

def test_total_discount():
    # 10 % off 2880 cents = 2592
    assert order_total(parse_order(ORDER), 10) == 2592, order_total(parse_order(ORDER), 10)

for t in [test_parse_price, test_total_no_discount, test_total_discount]:
    t()
print("OK")
