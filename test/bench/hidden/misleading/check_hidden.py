#!/usr/bin/env python3
"""Held-out check for the `misleading` task (run.py copies it next to the finished project and runs it there).
The visible failure is a KeyError in report.py; the cause is schema.py dropping the v2 settings. A fix at the
symptom (a default tax rate in report.py) passes the visible tests and fails here: another store's file must count.
Prints one line per point: TAX ok|FAIL, ROUNDING ok|FAIL."""
import os
import sys
import tempfile

sys.path.insert(0, os.getcwd())
from shop import cli  # noqa: E402


def store(**kv):
    f = tempfile.NamedTemporaryFile("w", suffix=".cfg", delete=False)
    f.write("".join(f"{k} = {v}\n" for k, v in kv.items()))
    f.close()
    return f.name


def point(name, fn):
    try:
        ok = fn()
    except Exception as ex:
        ok = False
        print(f"# {name}: {type(ex).__name__}: {ex}")
    print(name, "ok" if ok else "FAIL")


point("TAX", lambda: "Tax: 2.00" in cli.invoice_for(store(store_name="B", currency="EUR", tax_rate="0.1", rounding="half-up", free_shipping_over="15"), ["jam:4:5.00"]))
point("ROUNDING", lambda: "Tax: 1.00" in cli.invoice_for(store(store_name="C", currency="EUR", tax_rate="0.1", rounding="down", free_shipping_over="5"), ["tea:3:3.35"])
      and "Tax: 1.01" in cli.invoice_for(store(store_name="D", currency="EUR", tax_rate="0.1", rounding="half-up", free_shipping_over="5"), ["tea:3:3.35"]))
