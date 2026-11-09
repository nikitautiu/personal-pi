// skills-harness: counts skill loads and (first side-call user) routes each user message: which skill it needs and
// whether the work should go to a helper agent.
// 1. Counter (always on): `skills-harness:load {skill, how}` when the model reads a skill's SKILL.md (read tool or
//    bash) or the user types /skill:<name>. pi has no skill tool or event; skills load through plain reads.
//    Skills are advertised, never enforced (user 2026-11-09): any agent may read any SKILL.md. A model read of a
//    skill that isn't in this session's prompt list (hidden with disable-model-invocation, or not given to this
//    agent) is logged as `load-unlisted {skill, how}`. Known skills = pi's list for this session + this package's
//    skills/ dirs; other SKILL.md files are ignored.
// 2. Payload capture for side calls: the last before_provider_request handler in the load order (this extension
//    is listed last in package.json) remembers the final request, for parent-mode side calls (_lib/side-call.ts).
// 3. Router, on each user prompt in the main session (not children, not slash-expanded skills): a lean side call
//    with the router card (config/agents/router.md) gets the skill names + descriptions, the loaded ones and the
//    prompt, and answers {"skill": name|none, "delegate": scout|answer|none}. Logged as `verdict {skill, delegate}`.
//    skill, SKILL_JUDGE_MODE=shadow (default): only logged (at the run's end `verdict-followed` / `verdict-missed`
//    = did the model read it on its own). hint: a tagged message after the prompt points at the file. off: no
//    router call at all (the counter stays).
//    delegate, ROUTER_DELEGATE_MODE=hint (default since 2026-11-09, after the JoJo session: the router said scout,
//    the model researched page by page in the main context): a tagged message suggests the helper when the verdict
//    is scout/answer (one message together with the skill hint). shadow: only logged. At the run's end
//    `route {said, did}`: did = the spawns the model started in that run (`scout`, `fork:worker`, ...; "none").
// Env: SKILLS_DISABLE=1 (alias SKILL_JUDGE_DISABLE) (everything), SKILL_JUDGE_MODE=shadow|hint|off (off = no router
// call), ROUTER_DELEGATE_MODE=hint|shadow.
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
    ...(skills.length ? skills.map((s) => `- ${s.name}: ${s.description}`) : ["(none)"]),
    `Already loaded: ${[...loaded].join(", ") || "(none)"}`,
    "User message:",
    '"""', p, '"""',
  ].join("\n");
}

export default function (pi: ExtensionAPI) {
  if (disabled("SKILLS", "SKILL_JUDGE")) return;
  const mode = (process.env.SKILL_JUDGE_MODE ?? "shadow").toLowerCase();
  const delegateMode = (process.env.ROUTER_DELEGATE_MODE ?? "hint").toLowerCase();
  const spawned = process.env.PI_SPAWNED === "1";
  let skills: SkillInfo[] = [];         // advertised in this session's prompt
  let known = new Set<string>(PKG_SKILLS());   // pi's skills for this session (incl. hidden) + the package's
  const loaded = new Set<string>();
  let pending: string | null = null;
  let routed: string | null = null;       // the router's delegate verdict for this run
  const spawns = new Set<string>();       // spawns the model started in this run
  const DELEGATES = new Set(["scout", "answer", "none"]);

  const markLoaded = (name: string, how: string) => {
    const listed = skills.some((s) => s.name === name);
    if (!listed && !known.has(name)) return;   // some other SKILL.md
    LOG(pi, "skills-harness", listed || how.startsWith("user") ? "load" : "load-unlisted", { skill: name, how });
    loaded.add(name);
  };

  pi.on("session_start", () => { loaded.clear(); pending = null; routed = null; spawns.clear(); });

  pi.on("input", async (event: any) => {
    const m = /^\/skill:([\w.-]+)/.exec(String(event?.text ?? ""));
    if (m) markLoaded(m[1], "user /skill:");
  });

  pi.on("tool_call", async (event: any) => {
    const src = event.toolName === "read" ? String(event.input?.path ?? "")
      : event.toolName === "bash" ? String(event.input?.command ?? "") : "";
    for (const m of src.matchAll(SKILL_PATH)) markLoaded(m[1], `model ${event.toolName}`);
    const sp = event.toolName === "interactive_shell" ? event.input?.spawn : undefined;
    if (sp && typeof sp === "object") spawns.add(`${sp.mode === "fork" ? "fork:" : ""}${String(sp.agent ?? "worker")}`);
  });

  pi.on("before_provider_request", (event: any, ctx: any) => { rememberPayload(event.payload, ctx); });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const all = event.systemPromptOptions?.skills ?? [];
    known = new Set([...PKG_SKILLS(), ...all.map((s: any) => s.name)]);
    skills = all
      .filter((s: any) => !s.disableModelInvocation)
      .map((s: any) => ({ name: s.name, description: s.description, filePath: s.filePath }));
    pending = null; routed = null; spawns.clear();
    if (mode === "off" || spawned || event.messageType !== "user") return;
    const prompt = String(event.prompt ?? "");
    if (!prompt.trim() || prompt.includes("<skill name=")) return;
    const open = skills.filter((s) => !loaded.has(s.name));
    const r = await sideCall(pi, ctx, "router", judgeInput(skills, loaded, prompt), { timeoutMs: 15_000 });
    const pick = r.ok ? String(r.json?.skill ?? "none") : "error";
    const skill = open.find((s) => s.name === pick);
    const del = r.ok ? String(r.json?.delegate ?? "none") : "error";
    routed = DELEGATES.has(del) || del === "error" ? del : `invalid:${del}`;
    LOG(pi, "skills-harness", "verdict", { skill: skill ? skill.name : pick === "none" || pick === "error" ? pick : `invalid:${pick}`,
      delegate: routed, ms: r.ms, mode, delegateMode });
    if (skill) pending = skill.name;
    const parts: string[] = [];
    if (skill && mode === "hint") parts.push(`The skill "${skill.name}" likely applies to this request: read ${skill.filePath} before acting.`);
    if (delegateMode === "hint" && (routed === "scout" || routed === "answer")) {
      parts.push(routed === "scout"
        ? "This looks like reading across several files, pages or sessions: a scout can do it and report the conclusion, keeping it out of your context."
        : "This looks like one question about named files: an answer agent can read them and report, keeping them out of your context.");
    }
    if (!parts.length) return;
    return { message: { customType: "skill-judge", display: true, content: `${HT(ctx)} ${parts.join(" ")}` } };
  });

  pi.on("agent_end", async () => {
    if (routed) LOG(pi, "skills-harness", "route", { said: routed, did: [...spawns].join(",") || "none" });
    routed = null; spawns.clear();
    if (!pending) return;
    LOG(pi, "skills-harness", loaded.has(pending) ? "verdict-followed" : "verdict-missed", { skill: pending, mode });
    pending = null;
  });
}
