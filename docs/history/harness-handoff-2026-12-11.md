# pi harness: handoff after the per-model round (2026-12-11)

For the next session. Replaces `harness-handoff-2026-11-10-grounding.md` (history). Everything is on `main` of
`~/Documents/local_llm/pi-config` (GitHub: `nikitautiu/personal-pi`, private; push only when asked). pi loads the
checkout in place. Unit tests: `npm test` (295). Never `git commit -a`.

## State
- Real use since 2026-11-13 has been remote: the post-mortem of 2026-11-28..30 had 35 sessions, all DeepSeek V4.1
  Flash (24 GLM calls), 33 of them in the image-dataset folder (3 main sessions, 29 scouts). Nothing on local Qwen.
- The user's dataset folder (`/mnt/data/misc/test`) is meant to stay on this PC; before this round nothing in pi
  asked before data went to OpenRouter.

## What changed in this round (commits 2e249dc..4dece6c)
- `checkpoint` is quiet in helpers whose card has neither write nor edit (it told 25 of 29 scouts to write notes).
- images-harness: downscaled reads are JPEG q85 (~6x smaller than PNG; OpenRouter refuses requests over 30 MB of
  images: 14 of 16 compactions in one session were those 413s); the full note once per run, then a one-liner.
- Hook modes per model: `config/hooks.json` `models`, keyed by preset (`deepseek`: every note hook in shadow; `glm`:
  all off; `local`: as `hooks`). `hooks-harness:profile` logs the preset; sessionstats "Hooks by model".
- Cards: `remoteModel` (the preset under a remote parent; scout, worker: deepseek; general: inherit; absent = model)
  and `remoteMaxTurns` (scout 50). `helperPreset()` (`_lib/agents.ts`) and `tools/pi-agent` share the rule.
- pi-guard patch 0015: rule `remote_model` (ask): the first prompt to a remote model in a project needs an approval
  (once / session / project / everywhere), checked on `input` before anything is sent; `pi -p` without one is
  stopped (exit 0, message on stderr); never auto mode; children skip it. A remote session's
  `spawn:<type>.<preset>` helpers don't ask.

## Modes now
Global (`hooks`): unchanged. DeepSeek: suggest-delegate, lookup-first, unsure-reading, lookup-skipped, checkpoint,
git-streak, no-tests, verified, unchecked-edit, unverified-label, ungrounded-claim -> shadow. GLM: everything off.

## What to look at in the next post-mortem
1. "Hooks by model", deepseek rows: per shadow hook, would its note have caught a real failure? Promote those to
   note for deepseek, turn the rest off; if no submit hook earns it, all four off (saves the 8.3 s submit call).
2. Images: `images-harness:downscaled` `bytes` per image and any 413 errors; compactions per remote session.
3. Remote scouts: turn-limit endings with `remoteMaxTurns: 50` (were 11 of 29 at 30).
4. `pi-guard` `remote_model` decisions: which projects got approved; any stop the user didn't expect.
5. Local Qwen: no sessions in the last period, so the local items of the 2026-11-10 list are still open.

## Not done / known
- `extensions/pi-guard/local/test/test.sh` base: 2 cases fail (`~/.zshenv` write, `>> ~/.bash_aliases`) on the code
  before this round too; the same cases pass in `npm test`. Not investigated.
- `install.sh` not re-run: `remote_model` is ask by code default, so the installed settings work without the rule.
- NAS copy of `~/models/{bench,eval,results}` waits for the share to be mounted (`~/mnt` was missing).
- Image change not tried live (unit-tested with ImageMagick).

## Gotchas
- As in `harness-handoff-2026-11-10-grounding.md`; plus: in a session on a remote model the first prompt now opens
  the `remote_model` dialog; benchmarks with `pi-remote -p` need an approval for their folder first.
