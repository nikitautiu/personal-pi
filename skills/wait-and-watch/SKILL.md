---
name: wait-and-watch
description: Waiting longer than ~30 s for a build, test run, server start, log line or file change - runs it in the background and wakes you, without blocking the session.
---

# wait-and-watch

A blocking command (`sleep`, `until ...; do sleep; done`, `tail -f`) freezes the whole session until it ends. For
anything longer than ~30 s, run it in the background: the call returns at once, you end your turn (or keep
working), and you are woken with a short notification when something happens. No model runs while waiting.

## Pick one
| Need | Use |
|---|---|
| a command that finishes (build, tests, migration) | `mode: "dispatch"`, `background: true` -> woken once when it ends |
| a line appearing in output or a log (READY, FAIL, error) | `mode: "monitor"`, strategy `"stream"` |
| a file or directory changing | `mode: "monitor"`, strategy `"file-watch"` |
| a command's output changing (status endpoint, `git status`) | `mode: "monitor"`, strategy `"poll-diff"` |

## Calls (copy exactly; fill in your command, path and pattern)
Wait for a log line, one notification, then the monitor stops. Always add a trigger for the failure too: a crash
prints no READY, so a ready-only watch never wakes you:
```
interactive_shell({ command: "tail -F app.log", mode: "monitor", background: true,
  monitor: { strategy: "stream", triggers: [{ id: "ready", literal: "READY" },
             { id: "crash", regex: "/Traceback|FATAL|Killed|address already in use/" }],
             persistence: { stopAfterFirstEvent: true } } })
```
Wait for a file change:
```
interactive_shell({ mode: "monitor", background: true,
  monitor: { strategy: "file-watch", fileWatch: { path: "dist" },
             triggers: [{ id: "built", regex: "/\\.js$/" }], persistence: { stopAfterFirstEvent: true } } })
```
(file-watch: no `command`; it makes its own watcher.)

Run a long command and be told when it ends (quiet builds: keep it from auto-closing after 8 s of silence):
```
interactive_shell({ command: "npm run build", mode: "dispatch", background: true,
  handsFree: { autoExitOnQuiet: false } })
```
Poll a command and wake when its output changes:
```
interactive_shell({ command: "git status --short", mode: "monitor", background: true,
  monitor: { strategy: "poll-diff", poll: { intervalMs: 10000 }, triggers: [{ id: "changed", regex: "/./" }],
             persistence: { stopAfterFirstEvent: true } } })
```
Each call returns `{ sessionId }`. Say in one line what you are waiting for, then end your turn.

## Keep it brief
- One specific trigger and `stopAfterFirstEvent: true`. Every event starts a new turn on the shared GPU;
  never trigger on common words in a busy log.
- The notification carries the matched line (monitor) or the last 5 lines + a log path (dispatch). Read more
  only if needed, with `rg -n pattern <log>` or `tail -n 40 <log>`, not the whole log.
- Don't spawn a pi child just to wait, and don't poll the session (no repeated status queries).

## Manage
`interactive_shell({ listBackground: true })` - what is running.
`interactive_shell({ monitorStatus: true, monitorSessionId: "<id>" })` - a monitor's state.
`interactive_shell({ dismissBackground: "<id>" })` - stop it when no longer needed.
Background sessions end when the user quits pi or switches sessions.

## Permissions (pi-guard)
Monitors of `tail`, `rg` and `grep` and file-watch start directly. Any other command (dispatch of a build, curl,
...) asks the user once. In a spawned background agent it can't ask, so it is refused: say what you need in
your report instead.
