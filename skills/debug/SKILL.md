---
name: debug
description: Something fails, crashes or gives wrong output and the cause is unknown - reproduce it, find the cause (a scout reads the code), test one hypothesis at a time, fix, and prove the fix with the same reproduction.
---

# debug

Most of a bug's cost is the reading before the fix. Keep that reading out of this conversation; keep the
decisions and the fix here. No fix before the cause is found.

## 1. Reproduce
- Get one command that shows the failure and save its output:
  `mkdir -p .agent/tmp && <cmd> > .agent/tmp/repro.txt 2>&1; echo "exit $?"`. Note the exact error line.
- Can't reproduce: say so and ask for the steps or the log. Don't fix blind.
- Slow or long-running (server, full test suite): the wait-and-watch skill.
- "It used to work": `git log --oneline -- <file>`, then `git bisect run <repro command>` if the repro is a script.

## 2. Locate
- The traceback names a file:line and the cause is visible there: read around it yourself (1-3 calls).
- Otherwise hand the reading to a scout and end your turn until it reports:
  "Goal: find why <symptom> (error: <line>). Repro: <command>. Ruled out: <...>. Unverified guess: <...> - check
  it. Files: <dirs>. Done when: the path from <entry point> to the failing line with path:line, and where the
  wrong value comes from."

## 3. Hypotheses
- Write at most 3 causes, each with the check that would confirm or rule it out. Run the cheapest check first
  (one print or log line, one input, one assert).
- A cause is confirmed when it predicts the failure (and changing it changes the failure), not when it looks
  plausible.
- After 2 refuted hypotheses, stop guessing on the same code: go back to step 2 with what you ruled out.

## 4. Fix and prove
- Fix the cause, not the symptom: the smallest change, no unrelated cleanup. Remove your debug prints.
- Rerun the reproduction: the error is gone and the output is right. Then the verify skill for the rest.
- If the project has tests, add one that fails without the fix.
- Report: cause (path:line), fix, the repro before and after.
