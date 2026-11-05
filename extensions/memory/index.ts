// memory: what earlier sessions saved, loaded by the harness (the model doesn't have to remember to read it), plus
// today's date. Claude Code's model: an always-loaded INDEX of one-line facts; detail lives in note files the lines
// point to (.agent/notes/<topic>.md), read on demand. No per-query picker (an LLM classifier is a dead end locally).
// - session_start: read ~/.pi/agent/memory.md (shared: user preferences) and <cwd>/.agent/memory.md (project) ONCE and
//   freeze the text for the session: editing the files mid-session never changes the system prompt (prefix cache).
// - before_agent_start: sets the custom sections `memory` (only when a file has lines) and `today` on every run, with
//   identical text, so pi sends no patch. MUST load before pi-plan: pi-plan returns a forced systemPrompt rendered at
//   that moment (runner.js emitBeforeAgentStart), so sections added after it never reach the request.
// - budget ~1,600 chars (~400 tokens) for both files: lines past it are left out with "... N more lines in <file>" and
//   the user gets a one-time "merge or prune" notice. Nothing is ever deleted automatically.
// - /remember [-g] <text>: appends "- <text> (YYYY-MM-DD · s:<last 8 of session id>)" to the project memory (-g:
//   shared), creates .agent/ and lists it in .git/info/exclude; the current session is told with a nextTurn message.
// - sets process.env.PI_SESSION_ID (bash inherits it): the recall skill skips the current session.
// Env: MEMORY_SHARED_FILE, MEMORY_MAX_CHARS (1600), MEMORY_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HT, LOG, TAG_RE } from "../_lib/harness.ts";

const MAX = Number(process.env.MEMORY_MAX_CHARS ?? 1600);
const sharedFile = () => process.env.MEMORY_SHARED_FILE ?? join(homedir(), ".pi/agent/memory.md");
const projectFile = (cwd: string) => join(cwd, ".agent/memory.md");
/** Local date YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("sv-SE");
const quote = (s: string) => s.replace(TAG_RE, (m) => m.replace(/^\[harness/i, "[quoted-harness"));

function lines(file: string): string[] {
  try { return readFileSync(file, "utf8").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()); }
  catch { return []; }
}

/** The frozen <memory> text (or "" when both files are empty) and how many lines were left out. */
export function buildMemory(cwd: string, max = MAX): { text: string; shared: number; project: number; omitted: number } {
  const parts = [
    { label: "Shared (~/.pi/agent/memory.md)", file: "~/.pi/agent/memory.md", ls: lines(sharedFile()) },
    { label: "Project (.agent/memory.md)", file: ".agent/memory.md", ls: lines(projectFile(cwd)) },
  ];
  if (!parts.some((p) => p.ls.length)) return { text: "", shared: 0, project: 0, omitted: 0 };
  const out = ["Saved by earlier sessions; may be outdated: check before relying on it."];
  let used = 0, omitted = 0;
  for (const p of parts) {
    if (!p.ls.length) continue;
    out.push(`${p.label}:`);
    let k = 0;
    for (; k < p.ls.length; k++) {
      if (used + p.ls[k].length + 1 > max) break;
      out.push(quote(p.ls[k])); used += p.ls[k].length + 1;
    }
    if (k < p.ls.length) { out.push(`... ${p.ls.length - k} more lines in ${p.file}`); omitted += p.ls.length - k; }
  }
  return { text: out.join("\n"), shared: parts[0].ls.length, project: parts[1].ls.length, omitted };
}

export default function (pi: ExtensionAPI) {
  if (process.env.MEMORY_DISABLE === "1") return;
  let frozenFor: string | null = null, memory = "", date = "";

  const freeze = (ctx: any) => {
    const id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
    if (frozenFor === id && date) return;
    frozenFor = id;
    if (id) process.env.PI_SESSION_ID = id;
    date = today();
    const m = buildMemory(ctx?.cwd ?? process.cwd());
    memory = m.text;
    if (memory) LOG(pi, "memory", "loaded", { shared: m.shared, project: m.project, chars: memory.length, omitted: m.omitted });
    if (m.omitted) {
      LOG(pi, "memory", "oversize", { omitted: m.omitted });
      try { ctx.ui?.notify?.(`memory is over its ~${Math.round(MAX / 4)}-token budget: ${m.omitted} line(s) not loaded. ` +
        `Merge or prune ~/.pi/agent/memory.md / .agent/memory.md.`, "warning"); } catch {}
    }
  };

  pi.on("session_start", async (_e: any, ctx: any) => { frozenFor = null; freeze(ctx); });
  pi.on("before_agent_start", async (event: any, ctx: any) => {
    freeze(ctx);   // no-op unless session_start was missed
    const s = event.systemPromptOptions?.sections;
    if (!s) return;
    if (memory) s.memory = memory;
    s.today = date;
  });

  pi.registerCommand("remember", {
    description: "Save a one-line fact to memory for future sessions: /remember [-g] <text> (-g: shared preferences)",
    handler: async (args: string, ctx: any) => {
      let text = String(args ?? "").trim();
      const shared = /^-g\s+/.test(text);
      if (shared) text = text.replace(/^-g\s+/, "");
      if (!text) { ctx.ui?.notify?.("usage: /remember [-g] <one-line fact>", "warning"); return; }
      const cwd = ctx.cwd ?? process.cwd();
      const file = shared ? sharedFile() : projectFile(cwd);
      const id = String(ctx.sessionManager?.getSessionId?.() ?? "");
      const line = `- ${text.replace(/\s*\n\s*/g, " ")} (${today()}${id ? ` · s:${id.slice(-8)}` : ""})`;
      mkdirSync(join(file, ".."), { recursive: true });
      let prev = "";
      try { prev = readFileSync(file, "utf8"); } catch {}
      appendFileSync(file, `${prev && !prev.endsWith("\n") ? "\n" : ""}${line}\n`);
      if (!shared) {
        try {
          if (statSync(join(cwd, ".git")).isDirectory()) {
            const ex = join(cwd, ".git/info/exclude");
            const cur = existsSync(ex) ? readFileSync(ex, "utf8") : "";
            if (!/^\/?\.agent\/?$/m.test(cur)) {
              mkdirSync(join(cwd, ".git/info"), { recursive: true });
              writeFileSync(ex, `${cur}${cur && !cur.endsWith("\n") ? "\n" : ""}.agent/\n`);
            }
          }
        } catch {}
      }
      LOG(pi, "memory", "remember", { scope: shared ? "shared" : "project" });
      ctx.ui?.notify?.(`remembered in ${shared ? "~/.pi/agent/memory.md" : ".agent/memory.md"}`, "info");
      pi.sendMessage({ customType: "memory", content: `${HT(ctx)} saved to memory for future sessions: ${text}`, display: true },
        { deliverAs: "nextTurn" });
    },
  });
}
