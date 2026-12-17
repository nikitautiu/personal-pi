# model-prompt-harness

Part of pi-config's harness (overview and conventions: the repo's `README.md`, "Extensions").

**Acts:** request rewrite

Per-model system-prompt section from `config/model-prompts/<preset>.md`: exact preset first, then the family prefix
(`deepseek.md` for `deepseek-1214`/`deepseek-1017`, `glm.md` for `glm`/`glm-flash`). The text is frozen per preset
for the session (prefix cache); no file = no section. Lean helpers (`PI_AGENT_LEAN=1`) are skipped. Loads before
`pi-plan` so its forced prompt includes the section.

**Off:** `MODEL_PROMPT_DISABLE`; `MODEL_PROMPTS_DIR` overrides the config dir (tests).

**Tests:** `test/unit/model-prompt-harness.test.mjs` (unit).
