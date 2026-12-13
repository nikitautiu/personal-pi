---
name: harness-help
description: A question about pi or this harness itself - why it did something, a spinner or note on screen, a slash command, a setting, a helper, the cache. Where to look it up; never answer these from memory.
---

# harness-help

You run inside pi with a set of local extensions (the harness). You cannot see the screen, the spinner or what the
extensions did, and you were not trained on this setup. An answer from memory here is a guess. Look it up, or say
you don't know.

## Where the answers are
- What the harness did in this session: ask the user to run `/harness` (you can't run slash commands), or read
  the log yourself: `python3 ~/Documents/local_llm/pi-config/tools/sessionstats.py --details <ext>` (e.g.
  `hooks-harness`, `agents-harness`, `side-call`).
- What each extension, note, command, skill and switch is: `~/Documents/local_llm/pi-config/README.md`
  ("Every active tweak"). Search it: `rg -n -i "<word>" ~/Documents/local_llm/pi-config/README.md`.
- Nudge and judge texts and modes: `~/Documents/local_llm/pi-config/config/hooks.json`.
- Notes that start with `[harness:` and what they mean: the "Harness notes" section of your rules.
- pi itself (TUI, keys, commands, sessions, extensions API): the paths in your `<docs>` section; start with
  `rg -n -i "<word>"` over that docs folder, then read around the hit.
- The model server (tiers, speed, cache): `~/Documents/local_llm/pi-config/hosts/llm/README-server.md`.

## How to answer
- Quote the line you found with its path. If the docs don't say, answer "I don't know; the docs I checked
  (<paths>) don't cover it" and say what you could check next.
- Things on the user's screen (a spinner, a widget, colours) are not in your context. Ask what exactly is shown
  if it matters, and name the extension that draws it only when the README says so.
- Don't explain your own behaviour from the inside ("I was thinking", "that's the normal indicator"): you can't
  observe it. Read the log instead.
