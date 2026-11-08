// Agent types for spawned pi helpers: config/agents/<type>.md (flat frontmatter + role prompt) and limits.json.
// Same format as tools/agents.py (the launcher and generator); spawn-guard reads it for keys, nudges and limits.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface AgentType {
  name: string; key: string; description: string; location: string; thinking: string; spawn: string;
  nudge: boolean; [k: string]: unknown;
}

export const AGENTS_DIR = (): string =>
  process.env.PI_AGENTS_DIR ?? fileURLToPath(new URL("../../config/agents/", import.meta.url));

export function parseAgent(text: string): AgentType | null {
  if (!text.startsWith("---\n")) return null;
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return null;
  const meta: Record<string, unknown> = {};
  for (const line of text.slice(4, end).split("\n")) {
    const i = line.indexOf(":");
    if (i < 0 || line.trimStart().startsWith("#")) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    meta[k] = v === "true" ? true : v === "false" ? false : v;
  }
  meta.body = text.slice(end + 5).trim();
  return meta.name && meta.key ? (meta as AgentType) : null;
}

/** spawn key -> type (re-read on every call: the files are tiny and may be edited while pi runs). */
export function agentsByKey(dir = AGENTS_DIR()): Map<string, AgentType> {
  const out = new Map<string, AgentType>();
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".md")) continue;
      const a = parseAgent(readFileSync(join(dir, f), "utf8"));
      if (a) out.set(a.key, a);
    }
  } catch {}
  return out;
}

export function agentLimits(dir = AGENTS_DIR()): Record<string, number> {
  try { return JSON.parse(readFileSync(join(dir, "limits.json"), "utf8")); } catch { return { local: 2, remote: 2 }; }
}

/** Live spawned children per location: pid files written by tools/pi-agent; dead pids are removed. */
export function spawnedDir(): string {
  return join(process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`, "pi-spawned");
}
export function liveChildren(location: string, unlink: (p: string) => void): number {
  const d = join(spawnedDir(), location);
  if (!existsSync(d)) return 0;
  let n = 0;
  for (const f of readdirSync(d)) {
    const pid = Number(f);
    let alive = false;
    try { if (pid > 0) { process.kill(pid, 0); alive = true; } } catch (e: any) { alive = e?.code === "EPERM"; }
    if (alive) n++; else try { unlink(join(d, f)); } catch {}
  }
  return n;
}
