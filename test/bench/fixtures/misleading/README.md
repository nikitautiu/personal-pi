# shop

A tiny invoicing library for market stalls.

- `shop/config.py` loads a store's settings file (`data/settings.cfg`), through `shop/cache.py`.
- `shop/schema.py` and `shop/fields.py` say which settings exist and their types.
- `shop/pricing.py` does the money arithmetic, `shop/report.py` formats an invoice, `shop/cli.py` ties them together.

Run the tests: `python3 tests/run_tests.py`
