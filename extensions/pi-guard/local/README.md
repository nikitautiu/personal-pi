# pi-guard 1.6.0, vendored with local patches (2026-11-05)

Upstream: npm `pi-guard@1.6.0` (jdiamond, MIT), tarball `pi-guard-1.6.0.tgz` here, integrity checked by
`rebuild.sh`. Runtime deps in `../node_modules` (unbash 4.0.12, minimatch 10.2.6, brace-expansion 5.0.12,
balanced-match 4.0.4; lock in `deps-lock.json`, installed with `--ignore-scripts`).
A code review of the package and deps found nothing malicious: no network, no exec, no eval, and no install scripts.
The guard itself had gaps; patches 0002-0004 and 0007 close the ones that matter here.

`../src` = pristine + `patches/*.patch` (in order). `./rebuild.sh` checks that; `--write` regenerates src,
`--deps` reinstalls node_modules from the lock. Tests: `test/test.sh` (mock pi, fake HOME, no model needed).

| patch | what |
|---|---|
| 0001 | Top-level `"*"` rule applies to tools without their own entry. README documents it, but 1.6.0 ignored it, so every unlisted tool (web_search, zoom_image, ...) asked. |
| 0002 | Project rules. The repo's `.pi/settings.json` counts only when pi trusts the project, and is re-read per cwd. Upstream read it unconditionally, so a repo could set `"rules":"allow"` and turn the guard off. **Deny rules from the global settings.json are applied last**, so no project file, env var, profile or approval loosens them. New choice **"Always allow ... in this project"**, saved to `guard.projects[<git root or cwd>]` in the *global* settings.json, so a repo can't ship approvals. `/guard list` shows these layers. saveConfig no longer overwrites an unparsable settings.json. |
| 0003 | Hard rules. A bash command matching a `deny` rule is blocked; upstream only showed the approval dialog. `VAR=...` prefixes that can run other code (LD_*, PATH, GIT_*, PAGER, EDITOR, PYTHON*, NODE_OPTIONS, ...) always ask. `guard.denyText`: a call whose input mentions any listed string is refused ("Protected path"). For write/edit only the path counts. |
| 0004 | Redirect gaps. Redirects on compound commands (`{ ..; } > f`, `( .. ) >> f`, loops) and bare `> f` are now checked. A target with `$VAR` or backticks, or a relative target after `cd`, always asks. |
| 0005 | Approval decisions and blocks are logged to the session (`harness-log`, ext `pi-guard`; never sent to the model). Read them with `~/models/bench/sessionstats.py [--details pi-guard]`. |
| 0006 | `PI_GUARD_NO_ASK=1`: "ask" is blocked with a reason instead of opening a dialog. `~/bin/pi-child` (spawned agents) sets it. |
| 0007 | Glob patterns starting with `./` match only paths inside cwd, symlinks resolved (`./**` = in the project). Plain `**` also matches absolute paths. |
| 0008 | Paths follow pi's own rules: strip `@`, expand `~`. Before, `~/x` resolved to `<cwd>/~/x`, so `./**` allowed writes to the home directory (reviewer finding, 2026-11-05). |
| 0009 | Background agents (`PI_GUARD_NO_ASK=1`): `!cmd` typed into the child's prompt is refused (`user_bash`), and `/guard toggle/enable/disable/profile` is refused (it would save globally). denyText skips search-query tools (web_search, get_search_content, source_check). |
| 0010 | Structured `interactive_shell` spawns (`spawn: {agent, mode}`) carry no `command`, so they passed unchecked (`spawn: {agent: "claude"}` started Claude Code). They are checked as the word `spawn:<agent>` with the normal dialog and session/project approvals: `spawn:worker`/`spawn:scout` allow, `spawn:general` asks; a spawn without agent is `spawn:default` (= the default type's rule, generated). |
| 0011 | Spawned children inherit the parent's **session** approvals ("Temporarily allow ... this session only"). The parent writes them to `$XDG_RUNTIME_DIR/pi-guard/<session>.json` (mode 600) when they change and exports `PI_GUARD_INHERIT`; a child (`PI_GUARD_NO_ASK=1`) reads the file before each call, so later approvals count too. Global denies still win. A call allowed only by an inherited rule is logged `inherited-allow`. Before: about 12 child calls were blocked with "No interactive session available" in 81 sessions. |
| 0012 | **Auto mode** (`/guard auto [on|off|log]`, saved per project in `guard.autoProjects` of the global settings.json; `src/auto.ts`). While on, a call that would open the dialog is checked by a side call to the session's model (card `config/agents/guard-check.md`: its own prompt, fed only the user's messages and the assistant's tool calls). Allowed: the call runs. Stopped: blocked with the reason (`Auto mode: ...`); after 3 stops in a row or 20 in the session the normal dialog opens instead. Allowed interpreters (`guard.auto.judge`, default python, node, make, npm run, npx, awk, env, printenv ...) are checked too. Always the dialog: `sudo`/`su`/`doas`/`pkexec` (`guard.auto.hardStop`), `PI_GUARD_*`, anything in a `.pi` directory. Deny rules and denyText still come first. `/guard allow-last` lets the last stopped call through once. Children follow the parent (`<session>.auto.json` next to the inherited rules). Logged as `auto-allow`, `auto-block`, `auto-escalate`, `auto-noverdict`, `auto-hard`. |
| 0013 | The built-in matchers (bash, read, write, edit, grep, find, ls) always apply; `guard.matchers` adds to them. Upstream replaced them with whatever settings.json listed, and `saveConfig` writes only the non-default ones. So after any saved approval the next session had no bash/read/write/edit matcher: every bash command asked ("bash Permission Required"), in-project writes asked, and the deny rules for `read` (`.env`, keys) and for bash commands were not applied. |
| 0014 | Auto-mode judge timeout 8 s -> 45 s (`PI_GUARD_AUTO_TIMEOUT_MS` overrides). In remote sessions the first token often took 8-30 s, so every new command fell back to the dialog ("the auto-mode check gave no answer") and headless runs stalled (2026-11-28, three times in one evening). |
| 0015 | **Remote models need an approval** (2026-12-11, user): a prompt to a model behind OpenRouter is checked on pi's `input` event, before anything is sent, as the pseudo-tool `remote_model` (rule default `ask`, whatever `"*"` says): the normal dialog and scopes (allow / this session / always in this project / everywhere); no UI (`pi -p`) and no rule = the run is stopped with a message; auto mode never decides it; spawned children skip it. A session already on a remote model starts `spawn:<type>.<preset>` helpers without asking (from a local session they still ask). Why: 33 sessions in a folder meant to stay on this PC went to DeepSeek (2026-11-28..30). |
| 0016 | **A helper on another remote model asks** (2026-12-14, user): the 0015 skip narrowed. From a remote session, a `spawn:<type>[.<preset>]` start (delegate's UI path runs `interactive_shell` itself, so this covers `delegate` too) is skipped only when the helper would run locally or on the **same OpenRouter model** the session already talks to (`helperPreset` from `../_lib/agents.ts`: the card's `remoteModel` or the key's preset; the same rule agents-harness and tools/pi-agent apply). A different remote preset (e.g. a deepseek session forking to GLM, or the card's `remoteModel` differing from the session) falls through to the `spawn:<...>` ask — a second endpoint is the user's call. A local session still asks for every remote preset; an unknown card, key or session model asks (conservative). In auto mode spawn keys are hard-stopped to the dialog (`src/auto.ts`), never judged. Binds pi-guard to this repo: `src/index.ts` imports `../_lib/agents.ts` (the tarball build would not resolve it). |

| 0023 | **Auto mode: block by default, ask on a toggle** (2026-12-29, user): a stopped call blocks silently again (`Auto mode: <reason>` back to the assistant) unless the project's ask mode is on: `/guard auto ask` toggles, `/guard auto ask on|off` sets it (`guard.autoProjects[root].ask`, saved in settings.json, published to children; `/guard auto show` prints `Stops: approval dialog (ask)` or `block, no dialog`). With ask on, 0022's classic `ApprovalDialog` opens on every stop. |
| 0022 | **Auto stops in the classic dialog; saves merge instead of overwriting** (2026-12-29, user; the dialog now opens only with ask mode on, patch 0023): an interactive auto-mode stop opens pi-guard's `ApprovalDialog` (full command with the judged parts highlighted, the judge's reason as the body, choices Allow once / Always allow this in this project / Keep blocked) instead of 0021's `ctx.ui.select`; the 3-stop/20-stop escalation is gone (every stop asks). Headless and child sessions still block. `saveRules`, `/guard toggle/enable/disable` and the auto-provision saves re-read settings.json before writing (`updateGuardConfig` / `updateAutoProject` / `saveRules` in `src/config.ts`, `src/index.ts`, `src/commands.ts`), and the judge reloads `guard.autoProjects` from disk before each check, so concurrent sessions no longer drop each other's rules/provisions or judge with stale ones. |
| 0021 | **Auto mode: guard-edited project provisions and a prompt on stops** (2026-12-29, user; the `ctx.ui.select` prompt replaced by 0022): `/guard auto allow <text>`, `block <text>`, `trust <text>` append a line to `guard.autoProjects[<root>].alsoAllow/alsoBlock/trusted` in the global settings.json (`remove <text>`, `show`; `on/off/log` unchanged), saved at once and published to children. When the judge stops a call in an interactive session, the user is asked: Keep blocked / Allow once / Always allow this in this project (saves `allow: <call>` to alsoAllow and runs the call). Headless and child sessions still just block. No special-casing of tailnet in the guard code: tailnet listeners are enabled per project through an "Also fine here" provision (e.g. `/guard auto allow tailnet: annotator tool may listen on 100.x with token auth`). |
| 0020 | **OpenCode Go uses the same remote-prompt approval** (2026-12-29, user): the built-in `opencode-go` provider and any endpoint under `opencode.ai` are included in `isRemoteModel`, so its first prompt also requires `remote_model` approval before anything is sent. OpenRouter routing is unchanged. |
| 0019 | **subagent launches are guard actions** (2026-12-20): `subagent({agent, task})` launches are checked as `spawn:<agent>` (or `spawn:<agent>.<preset>` for a remote model different from the parent session's). Defaults in `guard-config.json`: `spawn:worker`/`spawn:scout`/`spawn:answer` allow, `spawn:general` ask; a remote switch always asks unless that exact key is allowed. Approvals use the normal dialog with Allow / this session / this project / everywhere scopes and are saved like any other rule (`guard.rules["spawn:..."]`, `guard.projects[<root>]["spawn:..."]`, session rules). Spawn keys are never auto-judged in auto mode. agents-harness no longer asks its own binary confirm for general/remote-model spawns. |
| 0018 | **pi-subagents children are children** (2026-12-20): pi-subagents spawns helpers with `PI_SUBAGENT_CHILD=1` (not the old launcher's `PI_GUARD_NO_ASK=1`), so pi-guard treated them as interactive sessions: a remote child (e.g. `scout` on DeepSeek from a DeepSeek session) triggered the `remote_model` approval dialog again (or was blocked without a UI), and children could ask dialogs instead of inheriting session approvals. `PI_SUBAGENT_CHILD=1` now counts as a child everywhere `PI_GUARD_NO_ASK=1` did: no `remote_model` input approval, no ask dialogs (block or inherited session rule), `!cmd` and `/guard` lockdown, and inherited session approvals/auto state. |
| 0017 | **Featherless uses the same remote-prompt approval** (2026-12-19, user): the official `https://api.featherless.ai/` endpoint is included in `isRemoteModel`, so its first prompt also requires `remote_model` approval before anything is sent. This does not add Featherless to OpenRouter request routing, side calls, compaction or agent preset routing. |

Config: `guard-config.json` is merged into `~/.pi/agent/settings.json` as `"guard"` (install.sh). Defaults:
- **Allowed:** reads, writes and edits inside the project and /tmp, `.git/info/exclude`, `~/.pi/agent/memory.md`,
  read-only commands and common dev commands (python, pytest, .venv/bin/python|pytest, node, npm test/run,
  pnpm/yarn/bun test/run, npx tsc/vitest/jest, ruff, mypy, tsc, make, cargo/go build/test, git add/stash/branch/
  switch, `pi-child`, ...); spawns of the `worker` and `scout` agent types; interactive_shell monitors of `tail`, `rg`, `grep` (no `curl`: rules match words in order,
  so a localhost rule would also match a second URL).
- **Asked:**
  - the first prompt to a remote model (OpenRouter or Featherless) in a project, until approved for the session/project (0015, 0017);
  - everything else in bash (rm, mv, cp, git commit/push/reset/checkout, sudo, installs, curl, ...);
  - writes outside the project and to `.git/`, `.pi/`, `~/.config`, `~/bin` and shell rc files;
  - the risky forms of allowed commands (`git -c`, `git switch -f`, `git branch -f/--delete`, `sed -i`, `find -delete`,
    `rg --pre`, `sort -o`, `env -S`, ...), and `pi-local` (a full pi that could open dialogs nobody watches).
- **Refused:** `.env`/key files via read, and anything mentioning `denyText` (api_tokens.yml, .ssh, .gnupg, pi
  auth.json, git/gh/aws/claude credentials, kwallet).

Approvals made in the dialog are saved into settings.json, not into guard-config.json. Copy them back if you want them
in the template.

## Auto mode (patch 0012)

`/guard auto` switches it for the session and saves the state for the project; a new session in that project starts
in it (footer: `guard: auto`). Each check leaves one line in the transcript that the model does not see:
`✓ auto  <command>` or `⛔ auto: blocked <command> — <reason>`.

- The check reads: the project root, the lines from `guard.autoProjects[<root>]`, the session as `U:` (your
  messages) and `T:` (tool calls, shortened) lines, why the guard stopped, and the call as JSON. It does not read
  the assistant's text or tool results, so neither the assistant nor a fetched page can argue with it.
- Only your messages give permission. If the assistant asks you and you say yes, the next try passes for that
  reason.
- No answer from the model (timeout, bad JSON): the normal dialog; in a child the call is blocked. An interpreter
  the rules allow runs as without auto mode.
- An allowed call is remembered for the session (same tool, same input); nothing is written to the rules.
- Per project, in the global settings.json (free text, read by the check):

  ```json
  "autoProjects": { "/path/to/project": { "on": true,
    "trusted": ["192.168.1.5 (model server)"], "alsoBlock": ["never touch data/"],
    "alsoAllow": ["may restart the dev server on :5173"] } }
  ```

  Edit them through the guard instead of the JSON: `/guard auto allow <text>`, `/guard auto block <text>`,
  `/guard auto trust <text>`, `/guard auto remove <text>`, `/guard auto show`, `/guard auto ask [on|off]` (saved in
  the global settings.json for the project root, applied at once and published to children). A stop blocks
  silently by default (the reason goes back to the assistant); with ask mode on (`/guard auto ask on`) the classic
  approval dialog opens in an interactive session with the full command and the judge's reason, offering Allow
  once / Always allow this in this project (saves an `allow: <call>` provision and runs the call) / Keep blocked;
  headless and child sessions just block. Provisions and saved rules are merged with the file on disk (other
  sessions' entries are kept) and re-read before each check. Tailnet listeners (bind a
  100.64.0.0/10 / tailscale0 address or `tailscale serve`) are stopped unless a project provision or the user
  allows the tailnet, and the judge checks they carry a token or other secret (funnel/public addresses stay
  stopped): e.g. `/guard auto allow tailnet: annotator tool may listen on 100.x with token auth`.

Limits: the check sees inline code (`python -c`, heredocs) and what the session wrote into a file (first 300
characters), not the contents of an existing script that is run. It is the same model that chose the command.
It catches overreach and accidents; it is not a sandbox.

Not a sandbox. Allowed interpreters (python, node, awk) can do anything, and rules match words in order, not by
position. It stops a careless model, not a determined one.

The model-facing text comes from `extensions/tags-harness`: blocks become a `[harness:xxxx]` note with a
"don't retry or work around it" hint per reason.

Updating upstream: `npm pack pi-guard@<ver>` into a new download dir and review the diff. Then copy the tgz here,
update TGZ and WANT_SHA512 in rebuild.sh, run `./rebuild.sh --write`, fix any patch that fails, regenerate the
patches, and run `test/test.sh`.
