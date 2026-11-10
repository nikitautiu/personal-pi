// skills-harness: counts skill loads and keeps the session's last request for side calls.
// 1. Counter (always on): `skills-harness:load {skill, how}` when the model reads a skill's SKILL.md (read tool or
//    bash) or the user types /skill:<name>. pi has no skill tool or event; skills load through plain reads.
//    Skills are advertised, never enforced (user 2026-11-09): any agent may read any SKILL.md. A model read of a
//    skill that isn't in this session's prompt list (hidden with disable-model-invocation, or not given to this
//    agent) is logged as `load-unlisted {skill, how}`. Known skills = pi's list for this session + this package's
//    skills/ dirs; other SKILL.md files are ignored.
// 2. Payload capture for side calls: the last before_provider_request handler in the load order (this extension
//    is listed last in package.json) remembers the final request, for parent-mode side calls (_lib/side-call.ts).
// The router that lived here (which skill, a helper or not) is hooks-harness's submit-check call since 2026-11-10.
// Env: SKILLS_DISABLE=1 (alias SKILL_JUDGE_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOG, disabled } from "../_lib/harness.ts";
import { rememberPayload } from "../_lib/side-call.ts";

const SKILL_PATH = /([\w.-]+)\/SKILL\.md/g;
const PKG_SKILLS = (): string[] => {
  try { return readdirSync(fileURLToPath(new URL("../../skills/", import.meta.url))); } catch { return []; }
};

export default function (pi: ExtensionAPI) {
  if (disabled("SKILLS", "SKILL_JUDGE")) return;
  let listed = new Set<string>();              // advertised in this session's prompt
  let known = new Set<string>(PKG_SKILLS());   // pi's skills for this session (incl. hidden) + the package's

  const markLoaded = (name: string, how: string) => {
    if (!listed.has(name) && !known.has(name)) return;   // some other SKILL.md
    LOG(pi, "skills-harness", listed.has(name) || how.startsWith("user") ? "load" : "load-unlisted", { skill: name, how });
  };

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
  pi.on("before_agent_start", async (event: any) => {
    const all = event.systemPromptOptions?.skills ?? [];
    known = new Set([...PKG_SKILLS(), ...all.map((s: any) => s.name)]);
    listed = new Set(all.filter((s: any) => !s.disableModelInvocation).map((s: any) => s.name));
  });
}
