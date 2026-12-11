# idea: command showing tokens each skill costs — established facts

- pi renders always-on skill cost (docs/skills.md; dist/core/skills.js formatSkillsForPrompt): per visible skill
  `<name>`, `<description>`, `<location>` (absolute SKILL.md path) inside `<available_skills>`; hidden skills
  (`disable-model-invocation: true`) are left out -> 0 always-on tokens.
- Load cost = the whole SKILL.md the model reads (frontmatter included, since it's a plain file read) plus any
  bundled scripts/references actually followed.
- Token estimates elsewhere use chars/3.3 (tools/sessionstats.py:60 EST), section "skills" 1.1K in the
  2026-11-10 prefix (README:173). `--tokens` gives only the whole skills section, not per skill.
- Existing user commands (0 always-on tokens): registerCommand in commands-harness, pi-plan, memory-harness, pi-guard.
  No skill-cost listing exists.
- Registered skills: package.json pi.skills = ./skills; user dir ~/.pi/agent/skills; npm package skills
  (interactive-shell); ~/.agents/skills locations.
- README rule: skill description <= ~35 tokens; portfolio target ~2 KB (~500 tokens) per skill body.
