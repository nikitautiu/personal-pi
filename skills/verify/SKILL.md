---
name: verify
description: Proving a change works before calling it done - run the code path you changed through its real entry point (CLI, server, UI, library, config) and compare with what the change should do.
---

# verify

A passing unit test is not proof that the change works; running the changed path is.

1. Write down what should now be true (from the request): the new behaviour, and what must stay the same.
2. Narrowest checks first: the tests for the changed module, the project's own linter / type checker (only tools
   the project already uses; no installs).
3. Then run it for real, by what changed:

| Changed | Run it | Evidence |
|---|---|---|
| CLI / script | build if needed; run with arguments that hit the change, and once the old way | stdout, stderr, exit code |
| server / API | start it in the background (wait-and-watch: monitor the ready line AND a crash pattern), then `curl -sS -w '\n%{http_code}\n' <url>` on the changed route; stop it after | status + body |
| TUI / interactive | `tmux new -d -s v '<cmd>'`, `tmux send-keys -t v '<keys>' Enter`, `tmux capture-pane -p -t v`, `tmux kill-session -t v` | the captured screen |
| web page | dev server as above, then `python3 -I <web-research skill dir>/screenshot.py <url> .agent/tmp/page.png` and `read` it | the screenshot |
| library | a few lines that import the public API the way a user would (`python3 -I -c`, `node -e`), not internal helpers | printed result |
| config / service | the tool's own check (`nginx -t`, `systemd-analyze verify`, `podman compose config`), then reload and read the status | check output, status |

4. Compare with step 1. Not as expected = not done: say what differs.
5. Can't run it here (hardware, credentials, an outside service): say exactly what is unverified; don't call it
   done.

- Ports: `ss -ltnp | grep :<port>` before starting a server. Don't kill a process you didn't start.
- To repeat the check at the end of every run: `/done-when <command>`.
- Report: what you ran, what it showed (short excerpts), what is still unverified.
