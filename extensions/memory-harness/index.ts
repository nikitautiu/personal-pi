// memory: what earlier sessions saved, loaded by the harness (the model doesn't have to remember to read it), plus
// today's date. Flat one-line facts, no sections: detail lives in note files (.agent/notes/<topic>.md), read on demand.
// - session_start: read ~/.pi/agent/memory.md (shared: user preferences) and <cwd>/.agent/memory.md (project) ONCE and
//   freeze the text for the session: editing the files mid-session never changes the system prompt (prefix cache).
// - before_agent_start: sets the custom sections `memory` (only when a file has lines) and `today` on every run, with
//   identical text, so pi sends no patch. Loads early so request rewrites see the sections.
// - budget ~4,000 chars (~1,000 tokens) PER FILE: when a file is over, the oldest lines are left out with
//   "... N older lines in <file>" and the user gets a one-time "merge or prune" notice. Nothing is deleted.
// - save_memory / update_memory tools: append or replace one validated line (secrets, duplicates, length, budget).
//   A tool_call guard blocks model write/edit to the memory files, so these tools are the only agent write path.
// - /remember [-g] <text>: appends via the same save path (default project; -g: shared).
// - sets process.env.PI_SESSION_ID (bash inherits it): the recall skill skips the current session.
// Env: MEMORY_SHARED_FILE, MEMORY_MAX_CHARS (4000 per file), MEMORY_MAX_LINE (400), MEMORY_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureAgentDir, HT, LOG, TAG_RE, disabled, normPath } from "../_lib/harness.ts";
import { endpointOf, isTabby } from "../_lib/agents.ts";
import { sideCall } from "../_lib/side-call.ts";

const MAX = Number(process.env.MEMORY_MAX_CHARS ?? 4000);
const MAX_LINE = Number(process.env.MEMORY_MAX_LINE ?? 400);
const DREAM_IDLE_MS = Number(process.env.MEMORY_DREAM_IDLE_MS ?? 180000);
const DREAM_COOLDOWN_MS = Number(process.env.MEMORY_DREAM_COOLDOWN_MS ?? 24 * 60 * 60 * 1000);
const DREAM_SCHEMA = {
  type: "object", required: ["summary", "shared", "project", "promotions"],
  properties: {
    summary: { type: "string" },
    shared: { type: "array", items: { type: "string" } },
    project: { type: "array", items: { type: "string" } },
    promotions: { type: "array", items: { type: "string" } },
  },
};
const dreamStateFile = () => process.env.MEMORY_DREAM_STATE ?? join(homedir(), ".pi/agent/memory-dream.json");
const RECALL_PY = fileURLToPath(new URL("../../skills/recall/recall.py", import.meta.url));
const sharedFile = () => process.env.MEMORY_SHARED_FILE ?? join(homedir(), ".pi/agent/memory.md");
const projectFile = (cwd: string) => join(cwd, ".agent/memory.md");
/** Local date YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("sv-SE");
const quote = (s: string) => s.replace(TAG_RE, (m) => m.replace(/^\[harness/i, "[quoted-harness"));
const oneLine = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();
const STAMP_RE = /\s*\(\d{4}-\d{2}-\d{2}(?:\s*·\s*s:[^)]+)?\)\s*$/i;
const SECRET_RE = /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)-(?:ant-)?[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bxox[baprs]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\bBearer\s+[A-Za-z0-9._-]{20,}|\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*\S{6,})/i;

type Scope = "project" | "shared";

function lines(file: string): string[] {
  try { return readFileSync(file, "utf8").split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()); }
  catch { return []; }
}
function core(line: string): string {
  return String(line).replace(/^\s*-\s*/, "").replace(STAMP_RE, "").trim().toLowerCase();
}
function fileFor(scope: Scope, cwd: string): { file: string; label: string } {
  return scope === "shared"
    ? { file: sharedFile(), label: "~/.pi/agent/memory.md" }
    : { file: projectFile(cwd), label: ".agent/memory.md" };
}
function formatLine(body: string, id: string): string {
  return `- ${body} (${today()}${id ? ` · s:${id.slice(-8)}` : ""})`;
}
function validate(text: string, why: string | undefined): { ok: true; body: string } | { ok: false; reason: string } {
  const t = oneLine(text), w = why ? oneLine(why) : "";
  if (!t) return { ok: false, reason: "text is empty" };
  const body = w ? `${t} — ${w}` : t;
  if (SECRET_RE.test(body)) return { ok: false, reason: "looks like a secret or credential; not saved" };
  return { ok: true, body };
}

/** The frozen <memory> text (or "" when both files are empty) and how many lines were left out. */
export function buildMemory(cwd: string, max = MAX): { text: string; shared: number; project: number; omitted: number } {
  const parts = [
    { label: "Shared (~/.pi/agent/memory.md)", file: "~/.pi/agent/memory.md", ls: lines(sharedFile()) },
    { label: "Project (.agent/memory.md)", file: ".agent/memory.md", ls: lines(projectFile(cwd)) },
  ];
  if (!parts.some((p) => p.ls.length)) return { text: "", shared: 0, project: 0, omitted: 0 };
  const out = ["Saved by earlier sessions; may be outdated: check before relying on it."];
  let omitted = 0;
  for (const p of parts) {
    if (!p.ls.length) continue;
    out.push(`${p.label}:`);
    let used = 0, cut = 0;
    const kept: string[] = [];
    for (let i = p.ls.length - 1; i >= 0; i--) {   // keep newest lines, omit the oldest
      const line = p.ls[i];
      if (used + line.length + 1 > max) { cut = i + 1; break; }
      kept.push(line); used += line.length + 1;
    }
    kept.reverse();
    if (cut) { out.push(`... ${cut} older lines in ${p.file}`); omitted += cut; }
    for (const line of kept) out.push(quote(line));
  }
  return { text: out.join("\n"), shared: parts[0].ls.length, project: parts[1].ls.length, omitted };
}

type SaveResult =
  | { ok: true; scope: Scope; file: string; label: string; line: string; chars: number; max: number }
  | { ok: false; scope: Scope; reason: string; max: number; file?: string; label?: string; chars?: number; duplicate?: boolean };

async function saveToMemory(pi: any, ctx: any, scope: Scope, text: string, why: string | undefined, logKind: string): Promise<SaveResult> {
  const cwd = ctx?.cwd ?? process.cwd();
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
  const v = validate(text, why);
  if (!v.ok) return { ok: false, scope, reason: v.reason, max: MAX };
  const line = formatLine(v.body, id);
  if (line.length > MAX_LINE) return { ok: false, scope, reason: `line is ${line.length} chars (limit ${MAX_LINE}); shorten it or move detail to .agent/notes/<topic>.md`, max: MAX };
  const { file, label } = fileFor(scope, cwd);
  const abs = resolve(file);
  return withFileMutationQueue(abs, async () => {
    if (scope === "shared") mkdirSync(dirname(file), { recursive: true });
    else ensureAgentDir(cwd);
    const ls = lines(file);
    const dup = ls.find((l) => core(l) === v.body.toLowerCase());
    if (dup) return { ok: false, scope, reason: `already in memory: ${dup}`, max: MAX, file, label, duplicate: true };
    const used = ls.reduce((n, l) => n + l.length + 1, 0);
    if (used + line.length + 1 > MAX) {
      return { ok: false, scope, reason: `memory is full (${used}/${MAX} chars); run /dream or move detail to .agent/notes/<topic>.md`, max: MAX, file, label, chars: used };
    }
    let prev = ""; try { prev = readFileSync(file, "utf8"); } catch {}
    appendFileSync(file, `${prev && !prev.endsWith("\n") ? "\n" : ""}${line}\n`);
    const chars = used + line.length + 1;
    LOG(pi, "memory-harness", logKind, { scope, chars, max: MAX });
    return { ok: true, scope, file, label, line, chars, max: MAX };
  });
}

async function updateInMemory(pi: any, ctx: any, scope: Scope, old: string, text: string, why: string | undefined): Promise<SaveResult> {
  const cwd = ctx?.cwd ?? process.cwd();
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
  const v = validate(text, why);
  if (!v.ok) return { ok: false, scope, reason: v.reason, max: MAX };
  const line = formatLine(v.body, id);
  if (line.length > MAX_LINE) return { ok: false, scope, reason: `line is ${line.length} chars (limit ${MAX_LINE}); shorten it or move detail to .agent/notes/<topic>.md`, max: MAX };
  const oldTrim = String(old ?? "").trim();
  if (!oldTrim) return { ok: false, scope, reason: "old line is empty", max: MAX };
  const oldCore = core(oldTrim);
  const { file, label } = fileFor(scope, cwd);
  const abs = resolve(file);
  return withFileMutationQueue(abs, async () => {
    let raw = ""; try { raw = readFileSync(file, "utf8"); } catch { return { ok: false, scope, reason: `no memory file at ${label}`, max: MAX, file, label }; }
    const arr = raw.split("\n");
    const matches: number[] = [];
    arr.forEach((l, i) => { if (!l.trim()) return; if (l.trim() === oldTrim || core(l) === oldCore) matches.push(i); });
    if (!matches.length) return { ok: false, scope, reason: `no existing line matches: ${oldTrim}`, max: MAX, file, label };
    if (matches.length > 1) return { ok: false, scope, reason: `${matches.length} lines match; pass a longer exact line`, max: MAX, file, label };
    const idx = matches[0];
    const dup = arr.findIndex((l, i) => i !== idx && l.trim() && core(l) === v.body.toLowerCase());
    if (dup >= 0) return { ok: false, scope, reason: `already in memory: ${arr[dup]}`, max: MAX, file, label, duplicate: true };
    const ls = arr.map((l) => l.trimEnd()).filter((l) => l.trim());
    const used = ls.reduce((n, l) => n + l.length + 1, 0);
    const delta = line.length - arr[idx].trimEnd().length;
    if (used + delta > MAX) return { ok: false, scope, reason: `memory is full (${used}/${MAX} chars); run /dream or move detail to .agent/notes/<topic>.md`, max: MAX, file, label, chars: used };
    arr[idx] = line;
    writeFileSync(file, arr.join("\n"));
    const chars = used + delta;
    LOG(pi, "memory-harness", "update", { scope, chars, max: MAX });
    return { ok: true, scope, file, label, line, chars, max: MAX };
  });
}

function toolResult(ctx: any, r: SaveResult, verb: string) {
  const details = { ok: r.ok, scope: r.scope, max: r.max, chars: r.ok ? r.chars : r.chars, reason: r.ok ? undefined : r.reason };
  if (!r.ok) return { content: [{ type: "text", text: `${HT(ctx)} not ${verb}: ${r.reason}` }], details, isError: true };
  return { content: [{ type: "text", text: `${HT(ctx)} ${verb} ${r.label} (${r.chars}/${r.max} chars): ${r.line}` }], details };
}

// ---- dream: consolidate memory files into proposals (never AGENTS.md) -----------------------------------------
const proposalFor = (file: string) => `${file}.proposed`;
function readDreamState(): any {
  try { return JSON.parse(readFileSync(dreamStateFile(), "utf8")); } catch { return {}; }
}
function writeDreamState(patch: any) {
  const f = dreamStateFile();
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ ...readDreamState(), ...patch }, null, 2) + "\n");
}
function memoryChangedSinceDream(cwd: string): boolean {
  const st = readDreamState();
  if (!st.lastProposalAt) return false;
  let mt = 0;
  for (const f of [sharedFile(), projectFile(cwd)]) { try { mt = Math.max(mt, statSync(f).mtimeMs); } catch {} }
  return mt > Number(st.lastProposalAt);
}
function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((l, i) => l.trim() === b[i].trim());
}
function diffCounts(oldLs: string[], newLs: string[]) {
  const o = new Set(oldLs.map((l) => l.trim())), n = new Set(newLs.map((l) => l.trim()));
  return { removed: [...o].filter((x) => !n.has(x)).length, added: [...n].filter((x) => !o.has(x)).length };
}
function dreamInput(cwd: string): string {
  const sh = lines(sharedFile()), pr = lines(projectFile(cwd));
  return `Shared (~/.pi/agent/memory.md):\n${sh.length ? sh.join("\n") : "(empty)"}\n\n` +
    `Project (.agent/memory.md):\n${pr.length ? pr.join("\n") : "(empty)"}`;
}
function cleanDreamLines(raw: any): { lines: string[]; dropped: number } {
  const out: string[] = [], seen = new Set<string>();
  let dropped = 0;
  for (const x of Array.isArray(raw) ? raw : []) {
    if (typeof x !== "string") { dropped++; continue; }
    const body = oneLine(x).replace(/^\s*-\s*/, "");
    if (!body || SECRET_RE.test(body) || body.length + 2 > MAX_LINE) { dropped++; continue; }
    const key = body.toLowerCase();
    if (seen.has(key)) { dropped++; continue; }
    seen.add(key);
    out.push(`- ${body}`);
  }
  let used = out.reduce((n, l) => n + l.length + 1, 0);
  while (out.length && used > MAX) { const l = out.shift()!; used -= l.length + 1; dropped++; }
  return { lines: out, dropped };
}

async function generateDream(pi: any, ctx: any): Promise<any> {
  const cwd = ctx?.cwd ?? process.cwd();
  const oldShared = lines(sharedFile()), oldProject = lines(projectFile(cwd));
  if (!oldShared.length && !oldProject.length) return { ok: false, reason: "no memory to tidy" };
  const r = await sideCall(pi, ctx, "memory-dream", dreamInput(cwd), { timeoutMs: 120000, label: "Tidying memory…", schema: DREAM_SCHEMA });
  if (!r.ok) return { ok: false, reason: r.error ?? "side call failed" };
  const j = r.json ?? {};
  const shared = cleanDreamLines(j.shared), project = cleanDreamLines(j.project);
  const promotions = (Array.isArray(j.promotions) ? j.promotions : []).map((x: any) => oneLine(String(x ?? "")))
    .filter((x: string) => x && !SECRET_RE.test(x)).slice(0, 3);
  const changedShared = !sameLines(oldShared, shared.lines), changedProject = !sameLines(oldProject, project.lines);
  if (changedShared) {
    mkdirSync(dirname(sharedFile()), { recursive: true });
    writeFileSync(proposalFor(sharedFile()), shared.lines.join("\n") + (shared.lines.length ? "\n" : ""));
  }
  if (changedProject) {
    ensureAgentDir(cwd);
    writeFileSync(proposalFor(projectFile(cwd)), project.lines.join("\n") + (project.lines.length ? "\n" : ""));
  }
  const changes = (changedShared ? 1 : 0) + (changedProject ? 1 : 0);
  const summary = oneLine(String(j.summary ?? "")).slice(0, 300);
  const result = { ok: true, changed: changes > 0, changes, changedShared, changedProject,
    shared: shared.lines.length, project: project.lines.length, promotions, summary,
    diff: { shared: diffCounts(oldShared, shared.lines), project: diffCounts(oldProject, project.lines) },
    dropped: shared.dropped + project.dropped };
  writeDreamState({ lastProposalAt: Date.now() });
  LOG(pi, "memory-harness", "dream-proposal", { changed: result.changed, changes, shared: result.shared,
    project: result.project, promotions: promotions.length, dropped: result.dropped, summary });
  return result;
}

function applyDream(pi: any, ctx: any): { ok: true; applied: string[] } | { ok: false; reason: string } {
  const cwd = ctx?.cwd ?? process.cwd();
  const pending: { file: string; prop: string; content: string }[] = [];
  for (const file of [sharedFile(), projectFile(cwd)]) {
    const prop = proposalFor(file);
    if (!existsSync(prop)) continue;
    let txt = ""; try { txt = readFileSync(prop, "utf8"); } catch { continue; }
    const ls = txt.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    for (const l of ls) {
      const body = l.replace(/^\s*-\s*/, "");
      if (SECRET_RE.test(body) || l.length > MAX_LINE) return { ok: false, reason: `proposal for ${file} failed validation` };
    }
    const used = ls.reduce((n, l) => n + l.length + 1, 0);
    if (used > MAX) return { ok: false, reason: `proposal for ${file} is over ${MAX} chars` };
    pending.push({ file, prop, content: ls.length ? ls.join("\n") + "\n" : "" });
  }
  if (!pending.length) return { ok: false, reason: "no dream proposal to apply" };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const applied: string[] = [];
  for (const p of pending) {
    if (existsSync(p.file)) copyFileSync(p.file, `${p.file}.bak-${stamp}`);
    mkdirSync(dirname(p.file), { recursive: true });
    writeFileSync(p.file, p.content);
    unlinkSync(p.prop);
    applied.push(p.file);
  }
  writeDreamState({ lastProposalAt: Date.now() });
  LOG(pi, "memory-harness", "dream-apply", { files: applied.length });
  return { ok: true, applied };
}

function recentExcerpts(cwd: string, sinceMs: number): { ok: true; text: string } | { ok: false; reason: string } {
  if (!existsSync(RECALL_PY)) return { ok: false, reason: `recall.py not found at ${RECALL_PY}` };
  try {
    const out = execFileSync("python3", ["-I", RECALL_PY, "recent", "--since-ms", String(sinceMs), "--limit", "5", "--max-chars", "10000"],
      { cwd, env: process.env, encoding: "utf8", timeout: 8000 });
    return { ok: true, text: out.trim() };
  } catch (e: any) {
    return { ok: false, reason: String(e?.message ?? e).slice(0, 200) };
  }
}

async function generateDeepDream(pi: any, ctx: any, days?: number): Promise<any> {
  const cwd = ctx?.cwd ?? process.cwd();
  const st = readDreamState();
  const sinceMs = days && days > 0 ? Date.now() - days * 86400000 : (Number(st.lastDeepDreamAt) || Date.now() - 7 * 86400000);
  const ex = recentExcerpts(cwd, sinceMs);
  if (!ex.ok) return { ok: false, reason: `could not read recent sessions: ${ex.reason}` };
  if (!ex.text) return { ok: false, reason: "no recent sessions to mine" };
  const oldShared = lines(sharedFile()), oldProject = lines(projectFile(cwd));
  const input = `Current shared memory (~/.pi/agent/memory.md):\n${oldShared.length ? oldShared.join("\n") : "(empty)"}\n\n` +
    `Current project memory (.agent/memory.md):\n${oldProject.length ? oldProject.join("\n") : "(empty)"}\n\n` +
    `Recent session excerpts (s:<id> is the source session):\n${ex.text}`;
  const r = await sideCall(pi, ctx, "memory-mine", input, { timeoutMs: 120000, label: "Mining recent sessions…", schema: DREAM_SCHEMA });
  if (!r.ok) return { ok: false, reason: r.error ?? "side call failed" };
  const j = r.json ?? {};
  const shared = cleanDreamLines(j.shared), project = cleanDreamLines(j.project);
  const promotions = (Array.isArray(j.promotions) ? j.promotions : []).map((x: any) => oneLine(String(x ?? "")))
    .filter((x: string) => x && !SECRET_RE.test(x)).slice(0, 3);
  const changedShared = !sameLines(oldShared, shared.lines), changedProject = !sameLines(oldProject, project.lines);
  if (changedShared) {
    mkdirSync(dirname(sharedFile()), { recursive: true });
    writeFileSync(proposalFor(sharedFile()), shared.lines.join("\n") + (shared.lines.length ? "\n" : ""));
  }
  if (changedProject) {
    ensureAgentDir(cwd);
    writeFileSync(proposalFor(projectFile(cwd)), project.lines.join("\n") + (project.lines.length ? "\n" : ""));
  }
  const changes = (changedShared ? 1 : 0) + (changedProject ? 1 : 0);
  const summary = oneLine(String(j.summary ?? "")).slice(0, 300);
  const result = { ok: true, deep: true, changed: changes > 0, changes, changedShared, changedProject,
    shared: shared.lines.length, project: project.lines.length, promotions, summary,
    diff: { shared: diffCounts(oldShared, shared.lines), project: diffCounts(oldProject, project.lines) },
    dropped: shared.dropped + project.dropped };
  writeDreamState({ lastProposalAt: Date.now(), lastDeepDreamAt: Date.now() });
  LOG(pi, "memory-harness", "dream-deep", { changed: result.changed, changes, shared: result.shared,
    project: result.project, promotions: promotions.length, dropped: result.dropped, summary });
  return result;
}

async function tabbyIdle(ctx: any): Promise<boolean> {
  if (!isTabby(ctx?.model)) return true;
  const e = await endpointOf(ctx);
  if (!e) return true;
  try {
    const r = await fetch(`${e.base.replace(/\/v1\/?$/, "")}/v1/status`, { headers: e.headers });
    const j = await r.json();
    return !(j?.jobs ?? []).length;
  } catch { return false; }
}

export default function (pi: ExtensionAPI) {
  if (disabled("MEMORY")) return;
  let frozenFor: string | null = null, memory = "", date = "";
  let dirty = false, dreamTimer: ReturnType<typeof setTimeout> | null = null;
  const clearDreamTimer = () => { if (dreamTimer) { clearTimeout(dreamTimer); dreamTimer = null; } };

  const freeze = (ctx: any) => {
    const id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
    if (frozenFor === id && date) return;
    frozenFor = id;
    if (id) process.env.PI_SESSION_ID = id;
    date = today();
    const m = buildMemory(ctx?.cwd ?? process.cwd());
    memory = m.text;
    if (memory) LOG(pi, "memory-harness", "loaded", { shared: m.shared, project: m.project, chars: memory.length, omitted: m.omitted });
    if (m.omitted) {
      LOG(pi, "memory-harness", "oversize", { omitted: m.omitted });
      try { ctx.ui?.notify?.(`memory is over its ~${Math.round(MAX / 4)}-token budget per file: ${m.omitted} older line(s) not loaded. ` +
        `Merge or prune ~/.pi/agent/memory.md / .agent/memory.md.`, "warning"); } catch {}
    }
  };

  const lean = process.env.PI_AGENT_LEAN === "1";
  async function idleDream(ctx: any) {
    dreamTimer = null;
    const cwd = ctx?.cwd ?? process.cwd();
    const skip = (why: string) => LOG(pi, "memory-harness", "dream-skip", { why });
    if (!dirty) return skip("clean");
    if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return skip("busy");
    if (existsSync(proposalFor(sharedFile())) || existsSync(proposalFor(projectFile(cwd)))) return skip("proposal-pending");
    const st = readDreamState();
    if (st.lastProposalAt && Date.now() - Number(st.lastProposalAt) < DREAM_COOLDOWN_MS) return skip("cooldown");
    if (!(await tabbyIdle(ctx))) return skip("gpu-busy");
    if (typeof ctx?.isIdle === "function" && !ctx.isIdle()) return skip("busy");
    const r = await generateDream(pi, ctx);
    if (!r.ok) return skip(`error: ${String(r.reason).slice(0, 80)}`);
    dirty = false;
    if (r.changed) {
      try { ctx?.ui?.notify?.(`memory tidy proposal ready (${r.changes} file(s), ${r.promotions.length} promotion candidate(s)): review with /dream --apply`, "info"); } catch {}
    }
  }

  pi.on("session_start", async (_e: any, ctx: any) => {
    frozenFor = null; clearDreamTimer(); freeze(ctx);
    dirty = memoryChangedSinceDream(ctx?.cwd ?? process.cwd());
  });
  pi.on("input", async () => clearDreamTimer());
  pi.on("agent_start", async () => clearDreamTimer());
  pi.on("session_shutdown", async () => clearDreamTimer());
  pi.on("before_agent_start", async (event: any, ctx: any) => {
    clearDreamTimer();
    freeze(ctx);   // no-op unless session_start was missed
    const s = event.systemPromptOptions?.sections;
    if (!s) return;
    if (memory && !lean) s.memory = memory;   // lean agent types (PI_AGENT_LEAN): minimal prompt
    s.today = date;
  });
  pi.on("agent_settled", async (event: any, ctx: any) => {
    clearDreamTimer();
    if (event?.aborted || lean || process.env.PI_SPAWNED === "1") return;
    dreamTimer = setTimeout(() => { idleDream(ctx).catch((e) => LOG(pi, "memory-harness", "dream-skip", { why: `error: ${String(e).slice(0, 80)}` })); }, DREAM_IDLE_MS);
    (dreamTimer as any).unref?.();
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;
    const p = String(event.input?.path ?? ""); if (!p) return;
    const cwd = ctx?.cwd ?? process.cwd();
    const abs = normPath(cwd, p);
    const targets = [sharedFile(), projectFile(cwd)].map((f) => resolve(f));
    if (!targets.includes(abs)) return;
    LOG(pi, "memory-harness", "write-block", { tool: event.toolName, path: p });
    return { block: true, reason: `${HT(ctx)} memory files are managed by the harness: use save_memory to add a line or update_memory to replace an existing line.` };
  });

  const scopeSchema = Type.Union([Type.Literal("project"), Type.Literal("shared")], {
    description: "project: facts about this repo (.agent/memory.md); shared: preferences that hold in every project (~/.pi/agent/memory.md)",
  });

  pi.registerTool({
    name: "save_memory",
    label: "Save memory",
    description: "Save one durable fact or rule to memory for future sessions. Use for user corrections, durable " +
      "preferences, or non-obvious project facts; not task progress, what code/git shows, or secrets.",
    promptSnippet: "save_memory: save one durable fact or rule to project or shared memory",
    promptGuidelines: [
      "Save without being asked, before finishing the turn, when the user corrects you, states a durable preference, or quietly confirms an approach (and immediately on 'remember X'). Also save a non-obvious fact a future session needs (command, path, gotcha). One line, why when useful; skip task progress, what code/git shows, and secrets.",
      "scope=shared for preferences that hold in every project; scope=project for facts about this repo. Use update_memory to replace an existing line.",
    ],
    parameters: Type.Object({
      scope: scopeSchema,
      text: Type.String({ minLength: 1, description: "One-line fact or rule to save" }),
      why: Type.Optional(Type.String({ description: "Why/how to apply, if useful" })),
    }),
    executionMode: "sequential",
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      const r = await saveToMemory(pi, ctx, p.scope, p.text, p.why, "save");
      if (r.ok) dirty = true;
      return toolResult(ctx, r, "saved to");
    },
  } as any);

  pi.registerTool({
    name: "update_memory",
    label: "Update memory",
    description: "Replace one existing memory line with an updated one (exact old line required).",
    promptSnippet: "update_memory: replace one existing memory line (exact old line)",
    promptGuidelines: ["Use update_memory when an existing memory line is wrong or outdated; old must match one existing line."],
    parameters: Type.Object({
      scope: scopeSchema,
      old: Type.String({ minLength: 1, description: "Exact existing memory line to replace" }),
      text: Type.String({ minLength: 1, description: "Replacement one-line fact or rule" }),
      why: Type.Optional(Type.String({ description: "Why/how to apply, if useful" })),
    }),
    executionMode: "sequential",
    async execute(_id: string, p: any, _signal: any, _onUpdate: any, ctx: any) {
      const r = await updateInMemory(pi, ctx, p.scope, p.old, p.text, p.why);
      if (r.ok) dirty = true;
      return toolResult(ctx, r, "updated");
    },
  } as any);

  pi.registerCommand("remember", {
    description: "Save a one-line fact to memory for future sessions: /remember [-g] <text> (-g: shared preferences)",
    handler: async (args: string, ctx: any) => {
      let text = String(args ?? "").trim();
      const shared = /^-g\s+/.test(text);
      if (shared) text = text.replace(/^-g\s+/, "");
      if (!text) { ctx.ui?.notify?.("usage: /remember [-g] <one-line fact>", "warning"); return; }
      const r = await saveToMemory(pi, ctx, shared ? "shared" : "project", text, undefined, "remember");
      if (!r.ok) { ctx.ui?.notify?.(`not saved: ${r.reason}`, "warning"); return; }
      dirty = true;
      ctx.ui?.notify?.(`remembered in ${r.label}`, "info");
      pi.sendMessage({ customType: "memory", content: `${HT(ctx)} saved to memory for future sessions: ${text}`, display: true },
        { deliverAs: "nextTurn" });
    },
  });

  pi.registerCommand("dream", {
    description: "Tidy memory (dedupe/merge/prune) into a proposal; /dream --apply applies it after a backup",
    handler: async (args: string, ctx: any) => {
      const a = String(args ?? "").trim();
      if (a === "--apply") {
        const r = applyDream(pi, ctx);
        if (!r.ok) { ctx.ui?.notify?.(`dream: ${r.reason}`, "warning"); return; }
        dirty = false;
        ctx.ui?.notify?.(`applied memory tidy to ${r.applied.length} file(s); backup kept`, "info");
        return;
      }
      if (a === "--deep" || a.startsWith("--deep ")) {
        const rest = a.slice("--deep".length).trim();
        const days = rest ? Number(rest) : 0;
        if (rest && (!Number.isFinite(days) || days <= 0)) {
          ctx.ui?.notify?.("usage: /dream --deep [days]", "warning"); return;
        }
        const r = await generateDeepDream(pi, ctx, days || undefined);
        if (!r.ok) { ctx.ui?.notify?.(`dream --deep: ${r.reason}`, "warning"); return; }
        if (r.changed) dirty = false;
        const msg = r.changed
          ? `deep dream proposal ready (${r.changes} file(s), ${r.promotions.length} promotion candidate(s)): /dream --apply to apply`
          : `deep dream: no new memory${r.promotions.length ? `; ${r.promotions.length} promotion candidate(s)` : ""}`;
        ctx.ui?.notify?.(msg + (r.promotions.length ? `\nPromotions: ${r.promotions.join(" | ")}` : ""), "info");
        return;
      }
      const r = await generateDream(pi, ctx);
      if (!r.ok) { ctx.ui?.notify?.(`dream: ${r.reason}`, "warning"); return; }
      if (r.changed) dirty = false;
      const msg = r.changed
        ? `memory tidy proposal ready (${r.changes} file(s), ${r.promotions.length} promotion candidate(s)): /dream --apply to apply`
        : `memory is tidy (no changes)${r.promotions.length ? `; ${r.promotions.length} promotion candidate(s)` : ""}`;
      ctx.ui?.notify?.(msg + (r.promotions.length ? `\nPromotions: ${r.promotions.join(" | ")}` : ""), "info");
    },
  });
}
