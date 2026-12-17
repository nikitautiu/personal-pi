// model-prompt-harness: one static <model-prompt> section from config/model-prompts/<preset>.md (exact preset,
// then family prefix, e.g. deepseek.md for deepseek-1214/1017). Frozen per preset so the prefix cache stays stable;
// no file = no section (remote models keep only the common AGENTS.md). A model switch syncs the preset at once and
// removes a stale section when the new preset has no file. Skips lean helpers (PI_AGENT_LEAN=1).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { presetOf } from "../_lib/agents.ts";
import { disabled, LOG } from "../_lib/harness.ts";

const DIR = () => process.env.MODEL_PROMPTS_DIR ?? fileURLToPath(new URL("../../config/model-prompts/", import.meta.url));

/** The prompt file for a preset: <preset>.md, else <family>.md (preset before the first "-"), else null. */
export function promptFileFor(preset: string, dir = DIR()): string | null {
  if (!preset || !/^[a-z0-9-]+$/.test(preset)) return null;
  const names = [preset];
  const family = preset.split("-")[0];
  if (family && family !== preset) names.push(family);
  for (const name of names) {
    const file = join(dir, `${name}.md`);
    if (existsSync(file)) return file;
  }
  return null;
}

/** The trimmed prompt text and its file for a preset, or null when no file exists or it is empty. */
export function loadPrompt(preset: string, dir = DIR()): { text: string; file: string } | null {
  const file = promptFileFor(preset, dir);
  if (!file) return null;
  try {
    const text = readFileSync(file, "utf8").trim();
    return text ? { text, file } : null;
  } catch {
    return null;
  }
}

export default function (pi: ExtensionAPI) {
  if (disabled("MODEL_PROMPT")) return;
  let preset: string | null = null;
  let prompt: { text: string; file: string } | null = null;

  const sync = (ctx: any) => {
    const next = presetOf(ctx?.model);
    if (next === preset) return;
    preset = next;
    prompt = next ? loadPrompt(next) : null;
    LOG(pi, "model-prompt-harness", "loaded", {
      preset: next || "none",
      file: prompt?.file ?? null,
      chars: prompt?.text.length ?? 0,
    });
  };

  pi.on("session_start", async (_e: any, ctx: any) => {
    preset = null;
    prompt = null;
    sync(ctx);
  });

  pi.on("model_select", async (event: any, ctx: any) => {
    sync({ ...ctx, model: event?.model ?? ctx?.model });
  });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    if (process.env.PI_AGENT_LEAN === "1") return;
    const sections = event.systemPromptOptions?.sections;
    if (!sections) return;
    sync(ctx);
    if (prompt) sections["model-prompt"] = prompt.text;
    else delete sections["model-prompt"];
  });
}
