---
name: wait-and-watch
description: Waiting longer than ~30 s for a build, test run, server start, log line or file change - run it in the background or with a bounded timeout, without blocking the session.
---
# Waiting and watching

The old `interactive_shell` monitor/dispatch API is gone. With plain `bash`:

- **Under 300 s:** run the command directly with a `timeout` (e.g. `timeout 120 npm test`). Bash itself stops at 300 s.
- **Server start / log line:** one bounded wait, e.g.
  `timeout 30 bash -c 'until grep -q READY app.log; do sleep 1; done'`
- **Longer job (build, test run, deploy):** start it in the background writing to a log under `.agent/tmp/`, e.g.
  `nohup npm run build > .agent/tmp/build.log 2>&1 & echo $! > .agent/tmp/build.pid`
  Then end your turn (or continue with unrelated work) and check later with a bounded command:
  `timeout 30 bash -c 'until grep -q "built in" .agent/tmp/build.log; do sleep 1; done'` and `tail -20 .agent/tmp/build.log`.
- Never `tail -f` or `watch` in bash. To stop a background job: `kill "$(cat .agent/tmp/build.pid)"`.
