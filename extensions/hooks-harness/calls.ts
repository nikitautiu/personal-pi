// hooks-harness/calls: the side calls hooks can use. A call is a card (config/agents/<card>.md: the question), a
// pre-check in code that decides whether it runs at all, the input it gets, and the shape of its answer (a JSON
// schema the server enforces). One call can feed several hooks: `submit-check` answers three questions about the
// user's message in one request (which skills, a helper or not, a lookup or not, a word that may be a typo).
// Answers are decisions, not prose: enums, booleans and short capped strings. The hook's text() writes the note.
import type { Run, SkillInfo } from "./hooks.ts";

export interface CallDef {
  card: string;
  timeoutMs: number;
  label: string;                                              // shown while the call runs
  schema(run: Run): Record<string, unknown>;
  when?(prompt: string, run: Run): boolean;                   // submit calls: run at all?
  input?(prompt: string, run: Run): string;                   // submit calls: what the card's question is asked about
}

const MAX_PROMPT = 2000;
export function submitInput(skills: SkillInfo[], loaded: Set<string>, prompt: string): string {
  const p = prompt.length > MAX_PROMPT ? `${prompt.slice(0, MAX_PROMPT)} [...]` : prompt;
  return ["Skills:", ...(skills.length ? skills.map((s) => `- ${s.name}: ${s.description}`) : ["(none)"]),
    `Already loaded: ${[...loaded].join(", ") || "(none)"}`, "User message:", '"""', p, '"""'].join("\n");
}
const VERDICT = { type: "object", required: ["ok", "reason"],
  properties: { ok: { type: "boolean" }, reason: { type: "string", maxLength: 240 } } };

export const CALLS: Record<string, CallDef> = {
  "submit-check": {
    card: "submit-check", timeoutMs: 90_000, label: "Judging…",
    // not for helpers (they have their brief), not for an empty prompt or a skill the user expanded themselves
    when: (prompt, run) => run.main && !!prompt.trim() && !prompt.includes("<skill name="),
    input: (prompt, run) => submitInput(run.skills, run.loaded, prompt),
    schema: (run) => ({ type: "object", required: ["skills", "delegate", "lookup", "reading"], properties: {
      reading: { type: "object", required: ["typo", "meant", "sure"], properties: { typo: { type: "string", maxLength: 40 }, meant: { type: "string", maxLength: 60 }, sure: { type: "boolean" } } },
      skills: { type: "array", maxItems: 2, items: { type: "string", enum: [...run.skills.map((s) => s.name), "none"] } },
      delegate: { type: "string", enum: ["scout", "answer", "none"] },
      lookup: { type: "object", required: ["needed", "what"], properties: { needed: { type: "boolean" }, what: { type: "string", maxLength: 100 } } } } }),
  },
  "grounding-check": {
    card: "grounding-check", timeoutMs: 20_000, label: "Checking the answer against its sources…",
    schema: () => ({ type: "object", required: ["ok", "claims"], properties: { ok: { type: "boolean" },
      claims: { type: "array", maxItems: 3, items: { type: "object", required: ["text", "kind"],
        properties: { text: { type: "string", maxLength: 80 }, kind: { type: "string", enum: ["unsupported", "contradicted"] } } } } } }),
  },
  "brief-check": { card: "brief-check", timeoutMs: 10_000, label: "Checking the brief…",
    schema: () => ({ type: "object", required: ["ok", "subject", "guesses"], properties: { ok: { type: "boolean" },
      subject: { type: "object", required: ["user", "brief"], properties: { user: { type: "string", maxLength: 60 }, brief: { type: "string", maxLength: 60 } } },
      guesses: { type: "array", maxItems: 2, items: { type: "string", maxLength: 80 } } } }) },
  // stuck-check only annotates the log (its hooks speak without it), so a plain verdict is all it needs
  "stuck-check": { card: "stuck-check", timeoutMs: 5_000, label: "Checking for a loop…", schema: () => VERDICT },
};
