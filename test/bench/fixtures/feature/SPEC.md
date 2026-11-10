# New: top_n and --top

Add to wordfreq.py:

- `top_n(text, n, ignore_case=True, stopwords=None)` returns a list of `(word, count)` pairs: the `n` most frequent
  words, most frequent first; ties in alphabetical order. Words in `stopwords` (an iterable, compared after case
  folding when `ignore_case` is true) are left out. `n <= 0` returns `[]`.
- CLI: `python3 wordfreq.py FILE --top N` prints only those N lines as `word<TAB>count`, in that order. Without
  `--top` the output stays as it is today. A non-integer N prints the usage text and exits with 2.

Tests: `python3 tests/test_top.py` (prints OK). Do not change the tests.
