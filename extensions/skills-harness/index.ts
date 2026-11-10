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
// 3. Router, on each user prompt in the main session (not children, not slash-expanded skills): a parent-mode side
//    call (the session's last request + one question: it sees the conversation, so follow-ups aren't routed as new
//    research; lean on the first message) with the router card (config/agents/router.md) gets the skill names +
//    descriptions, the loaded ones and the prompt, and answers {"skill": name|none, "delegate": scout|answer|none}. Logged as `verdict {skill, delegate}`.
//    skill, SKILL_JUDGE_MODE=shadow (default): only logged (at the run's end `verdict-followed` / `verdict-missed`
//    = did the model read it on its own). hint: a tagged message after the prompt points at the file. off: no
//    router call at all (the counter stays).
//    delegate, ROUTER_DELEGATE_MODE=hint (default since 2026-11-09, after the JoJo session: the router said scout,
//    the model researched page by page in the main context): a tagged message recommends the helper when the
//    verdict is scout/answer ("strongly consider", with the reason; a first "can do it" wording was declined as
//    "just 1-2 calls"). The skill part is left out then (the helper carries its own skills), and a run that got
//    the delegate hint or spawned logs `verdict-delegated` instead of a skill miss. Not in plan mode (spawning is
//    blocked there; read from pi-plan's mode-on/mode-off logs). shadow: only logged. At the run's end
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

/** Plan mode on, from pi-plan's last mode-on/mode-off log in this session (pi-plan runs before us). */
export function planModeOn(ctx: any): boolean {
  let on = false;
  for (const e of ctx?.sessionManager?.getEntries?.() ?? []) {
    const d = e?.type === "custom" && e?.customType === "harness-log" ? e.data : undefined;
    if (d?.ext === "pi-plan" && (d.kind === "mode-on" || d.kind === "mode-off")) on = d.kind === "mode-on";
  }
  return on;
}

/** Constrained output for the router: a real skill name or none, one of the three delegate values. */
export const routerSchema = (skills: SkillInfo[]) => ({
  type: "object", required: ["skill", "delegate"],
  properties: { skill: { type: "string", enum: [...skills.map((s) => s.name), "none"] },
                delegate: { type: "string", enum: ["scout", "answer", "none"] } },
});

const DELEGATE_HINT: Record<string, string> = {
  scout: "Router: this looks like reading across several pages or files. Strongly consider delegate with a scout, so " +
    "the reading stays out of your context; lookups that look like 1-2 calls often grow.",
  answer: "Router: this looks like one question about named files. Strongly consider delegate with an answer agent, " +
    "so the files stay out of your context.",
};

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
  let delegateHinted = false;             // this run got the delegate hint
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
    // a helper started with delegate, or the older direct interactive_shell spawn (delegate's nested call: same key)
    const sp = event.toolName === "interactive_shell" ? event.input?.spawn : event.toolName === "delegate" ? event.input : undefined;
    if (sp && typeof sp === "object") spawns.add(`${sp.mode === "fork" ? "fork:" : ""}${String(sp.agent ?? "worker")}`);
  });

  pi.on("before_provider_request", (event: any, ctx: any) => { rememberPayload(event.payload, ctx); });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const all = event.systemPromptOptions?.skills ?? [];
    known = new Set([...PKG_SKILLS(), ...all.map((s: any) => s.name)]);
    skills = all
      .filter((s: any) => !s.disableModelInvocation)
      .map((s: any) => ({ name: s.name, description: s.description, filePath: s.filePath }));
    pending = null; routed = null; delegateHinted = false; spawns.clear();
    if (mode === "off" || spawned || event.messageType !== "user") return;
    const prompt = String(event.prompt ?? "");
    if (!prompt.trim() || prompt.includes("<skill name=")) return;
    const open = skills.filter((s) => !loaded.has(s.name));
    // parent mode (sees the conversation; lean on the first message), never skipped when the GPU is busy: a wait
    // behind a running scout shows the "Judging…" widget instead
    const r = await sideCall(pi, ctx, "router", judgeInput(skills, loaded, prompt),
      { timeoutMs: 90_000, label: "Judging…", preview: prompt, fallbackLean: true, schema: routerSchema(skills) });
    const pick = r.ok ? String(r.json?.skill ?? "none") : "error";
    const skill = open.find((s) => s.name === pick);
    const del = r.ok ? String(r.json?.delegate ?? "none") : "error";
    routed = DELEGATES.has(del) || del === "error" ? del : `invalid:${del}`;
    LOG(pi, "skills-harness", "verdict", { skill: skill ? skill.name : pick === "none" || pick === "error" ? pick : `invalid:${pick}`,
      delegate: routed, ms: r.ms, mode, delegateMode });
    if (skill) pending = skill.name;
    delegateHinted = delegateMode === "hint" && routed in DELEGATE_HINT && !planModeOn(ctx);
    const text = delegateHinted ? DELEGATE_HINT[routed!]
      : skill && mode === "hint" ? `The skill "${skill.name}" likely applies to this request: read ${skill.filePath} before acting.`
      : "";
    if (!text) return;
    return { message: { customType: "skill-judge", display: true, content: `${HT(ctx)} ${text}` } };
  });

  pi.on("agent_end", async () => {
    if (routed) LOG(pi, "skills-harness", "route", { said: routed, did: [...spawns].join(",") || "none", hinted: delegateHinted });
    const delegated = delegateHinted || spawns.size > 0;
    routed = null; delegateHinted = false; spawns.clear();
    if (!pending) return;
    LOG(pi, "skills-harness", loaded.has(pending) ? "verdict-followed" : delegated ? "verdict-delegated" : "verdict-missed", { skill: pending, mode });
    pending = null;
  });
}
