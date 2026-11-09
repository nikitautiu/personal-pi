// skills-harness: counts skill loads and (first side-call user) judges which skill a user message needs.
// 1. Counter (always on): `skills-harness:load {skill, how}` when the model reads a skill's SKILL.md (read tool or
//    bash) or the user types /skill:<name>. pi has no skill tool or event; skills load through plain reads.
//    Skills are advertised, never enforced (user 2026-11-09): any agent may read any SKILL.md. A model read of a
//    skill that isn't in this session's prompt list (hidden with disable-model-invocation, or not given to this
//    agent) is logged as `load-unlisted {skill, how}`. Known skills = pi's list for this session + this package's
//    skills/ dirs; other SKILL.md files are ignored.
// 2. Payload capture for side calls: the last before_provider_request handler in the load order (this extension
//    is listed last in package.json) remembers the final request, for parent-mode side calls (_lib/side-call.ts).
// 3. Judge, on each user prompt in the main session (not children, not slash-expanded skills), when some skill
//    is not loaded yet: a lean side call with the skill-judge card (config/agents/skill-judge.md) gets the skill
//    names + descriptions, the loaded ones and the prompt, and answers {"skill": name|none}.
//    SKILL_JUDGE_MODE=shadow (default): only logged (`verdict`; at the run's end `verdict-followed` /
//    `verdict-missed` = did the model read it on its own). hint: a tagged message after the prompt points at the
//    file. off: no judge (the counter stays).
// Env: SKILLS_DISABLE=1 (alias SKILL_JUDGE_DISABLE) (everything), SKILL_JUDGE_MODE=shadow|hint|off.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HT, LOG, disabled } from "../_lib/harness.ts";
import { rememberPayload, sideCall } from "../_lib/side-call.ts";

type SkillInfo = { name: string; description: string; filePath: string };
const SKILL_PATH = /([\w.-]+)\/SKILL\.md/g;
const MAX_PROMPT = 2000;
const PKG_SKILLS = (): string[] => {
  try { return readdirSync(fileURLToPath(new URL("../../skills/", import.meta.url))); } catch { return []; }
};

export function judgeInput(skills: SkillInfo[], loaded: Set<string>, prompt: string): string {
  const p = prompt.length > MAX_PROMPT ? `${prompt.slice(0, MAX_PROMPT)} [...]` : prompt;
  return [
    "Skills:",
    ...skills.map((s) => `- ${s.name}: ${s.description}`),
    `Already loaded: ${[...loaded].join(", ") || "(none)"}`,
    "User message:",
    '"""', p, '"""',
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  if (disabled("SKILLS", "SKILL_JUDGE")) return;
  const mode = (process.env.SKILL_JUDGE_MODE ?? "shadow").toLowerCase();
  const spawned = process.env.PI_SPAWNED === "1";
  let skills: SkillInfo[] = [];         // advertised in this session's prompt
  let known = new Set<string>(PKG_SKILLS());   // pi's skills for this session (incl. hidden) + the package's
  const loaded = new Set<string>();
  let pending: string | null = null;

  const markLoaded = (name: string, how: string) => {
    const listed = skills.some((s) => s.name === name);
    if (!listed && !known.has(name)) return;   // some other SKILL.md
    LOG(pi, "skills-harness", listed || how.startsWith("user") ? "load" : "load-unlisted", { skill: name, how });
    loaded.add(name);
  };

  pi.on("session_start", () => { loaded.clear(); pending = null; });

  pi.on("input", async (event: any) => {
    const m = /^\/skill:([\w.-]+)/.exec(String(event?.text ?? ""));
    if (m) markLoaded(m[1], "user /skill:");
  });

  pi.on("tool_call", async (event: any) => {
    const src = event.toolName === "read" ? String(event.input?.path ?? "")
      : event.toolName === "bash" ? String(event.input?.command ?? "") : "";
    for (const m of src.matchAll(SKILL_PATH)) markLoaded(m[1], `model ${event.toolName}`);
  });

  pi.on("before_provider_request", (event: any, ctx: any) => { rememberPayload(event.payload, ctx); });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const all = event.systemPromptOptions?.skills ?? [];
    known = new Set([...PKG_SKILLS(), ...all.map((s: any) => s.name)]);
    skills = all
      .filter((s: any) => !s.disableModelInvocation)
      .map((s: any) => ({ name: s.name, description: s.description, filePath: s.filePath }));
    pending = null;
    if (mode === "off" || spawned || event.messageType !== "user") return;
    const prompt = String(event.prompt ?? "");
    if (!prompt.trim() || prompt.includes("<skill name=")) return;
    const open = skills.filter((s) => !loaded.has(s.name));
    if (!open.length) return;
    const r = await sideCall(pi, ctx, "skill-judge", judgeInput(skills, loaded, prompt), { timeoutMs: 15_000 });
    const pick = r.ok ? String(r.json?.skill ?? "none") : "error";
    const skill = open.find((s) => s.name === pick);
    LOG(pi, "skills-harness", "verdict", { skill: skill ? skill.name : pick === "none" || pick === "error" ? pick : `invalid:${pick}`, ms: r.ms, mode });
    if (!skill) return;
    pending = skill.name;
    if (mode !== "hint") return;
    return { message: { customType: "skill-judge", display: true,
      content: `${HT(ctx)} The skill "${skill.name}" likely applies to this request: read ${skill.filePath} before acting.` } };
  });

  pi.on("agent_end", async () => {
    if (!pending) return;
    LOG(pi, "skills-harness", loaded.has(pending) ? "verdict-followed" : "verdict-missed", { skill: pending, mode });
    pending = null;
  });
}
