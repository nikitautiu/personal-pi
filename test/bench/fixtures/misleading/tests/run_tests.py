#!/usr/bin/env python3
"""Run: python3 tests/run_tests.py   (prints OK on the last line when everything passes)"""
import os
import sys
import traceback

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from shop import cli, pricing  # noqa: E402

SETTINGS = os.path.join(ROOT, "data", "settings.cfg")


def test_subtotal():
    assert str(pricing.subtotal([("jam", 2, "3.50"), ("eggs", 1, "2.25")])) == "9.25"


def test_invoice_total():
    text = cli.invoice_for(SETTINGS, ["jam:4:3.50", "honey:1:6.00"])
    assert "Subtotal: 20.00 GBP" in text, text
    assert "Tax: 4.00 GBP" in text, text
    assert "Total: 28.50 GBP" in text, text


def test_free_shipping():
    text = cli.invoice_for(SETTINGS, ["hamper:1:50.00"])
    assert "Shipping: 0.00 GBP" in text, text
    assert "Total: 60.00 GBP" in text, text


if __name__ == "__main__":
    failed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            try:
                fn()
                print("pass", name)
            except Exception:
                failed += 1
                print("FAIL", name)
                traceback.print_exc()
    print("FAILED" if failed else "OK")
    sys.exit(1 if failed else 0)
