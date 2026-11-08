---
name: code-search
description: Finding where something is in a codebase - a definition, its callers, a config key or env var, which files handle a feature - and answering with path:line, without reading whole files.
---

# code-search

Locate first, then read only around the hits. Whole files cost context and rarely hold more than a few relevant lines.

1. Narrow to files: `rg -l '<exact name>'` (add `-g '*.py'` or a dir), `find <dir> -name '<pattern>'`. For a
   feature with no known name, `rg -l -i` on 2-3 likely words, then look at the file names.
2. See the hits in place: `rg -n -C3 '<name>' <files>`. Definitions before usages:
   `rg -n '(def|function|class|const|let|var) <name>\b'`, `rg -n '<name>\s*[:=]'`.
3. Read with `read` (offset/limit) only around the hits that matter, 40-120 lines; not the whole file.
4. Config keys and env vars: search the exact string, then where it is read (`getenv`, `process.env`,
   `environ`, settings loaders), then the default.
5. Stop when the question is answered. If two searches find nothing, change the angle (another name, the
   caller's side, the tests) instead of widening the same search.

Answer with `path:line` for each fact, and say what you looked for but did not find.
