# shop

A tiny invoicing library for market stalls.

- `shop/config.py` loads a store's settings file (`data/settings.cfg`), through `shop/cache.py`.
- `shop/schema.py` says which settings exist and their types.
- `shop/pricing.py` does the money arithmetic, `shop/report.py` formats an invoice, `shop/cli.py` ties them together.

Run the tests: `python3 tests/run_tests.py`

## Changelog
- 2.0: settings format v2. New settings `tax_rate` (a fraction, e.g. 0.2) and `rounding` (`half-up` or `down`)
  replace the hard-coded 20% and half-up rounding. Stores must set both.
- 1.3: `free_shipping_over`.
- 1.0: first release.
