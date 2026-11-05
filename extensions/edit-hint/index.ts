// edit-hint: miss hints for edit and read.
// - an edit fails with "Could not find ...": append the closest matching lines (with numbers) so the model can fix
//   oldText without re-reading the file; without a close match, how to pick oldText.
// - a read of a missing file (ENOENT): up to 5 paths in the project with the same file name (git ls-files, else a
//   shallow walk), so the model stops guessing paths. Env: EDIT_HINT_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { HT, LOG, normPath } from "../_lib/harness.ts";

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
// character-bigram Dice similarity (0..1), for "almost the same line" matches
function dice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bg = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; };
  const A = bg(a), B = bg(b); let inter = 0;
  for (const [k, n] of A) inter += Math.min(n, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

const SKIP = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".agent", "target"]);
/** Project files named `name` (case-insensitive), relative to cwd: git ls-files, else a walk (depth 5, 20K entries). */
export function sameName(cwd: string, name: string, max = 5): string[] {
  const want = name.toLowerCase();
  let files: string[] = [];
  try {
    files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd, encoding: "utf8", timeout: 5000, maxBuffer: 64 << 20,
      stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    let seen = 0;
    const walk = (d: string, depth: number) => {
      if (depth > 5 || seen > 20000) return;
      let ents: any[] = []; try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        seen++;
        if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(join(d, e.name), depth + 1); }
        else files.push(relative(cwd, join(d, e.name)));
      }
    };
    walk(cwd, 0);
  }
  return files.filter((f) => basename(f).toLowerCase() === want).slice(0, max);
}

export default function (pi: ExtensionAPI) {
  if (process.env.EDIT_HINT_DISABLE === "1") return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "read" || !event.isError) return;
    const text = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
    const p = String(event.input?.path ?? "");
    if (!p || !/ENOENT|no such file/i.test(text)) return;
    const found = sameName(ctx.cwd, basename(p));
    LOG(pi, "edit-hint", "missing-file", { path: p, found: found.length });
    const note = found.length ? `${HT(ctx)} ${p} doesn't exist. Files with that name in the project: ${found.join(", ")}`
      : `${HT(ctx)} ${p} doesn't exist, and no file named ${basename(p)} is in the project. Find the right path with rg --files | rg <part of the name>.`;
    return { content: [...(event.content ?? []), { type: "text", text: note }] };
  });
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "edit" || !event.isError) return;
    const text = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
    if (!/Could not find/.test(text)) return;
    let file: string[];
    try { file = (await readFile(normPath(ctx.cwd, event.input.path), "utf8")).split("\n"); } catch { return; }
    const hints: string[] = [];
    for (const e of (event.input.edits ?? []).slice(0, 3)) {
      const want = String(e.oldText ?? "").split("\n").map(norm).filter((l: string) => l.length > 3);
      if (!want.length) continue;
      // score each start line by how many of the wanted lines match (normalized) in order
      // score each start line: sum of per-line similarity of the wanted block placed there
      let best = -1, bestScore = 0;
      for (let i = 0; i < file.length; i++) {
        let s = 0;
        for (let j = 0; j < want.length && i + j < file.length; j++) s += dice(norm(file[i + j]), want[j]);
        if (s > bestScore) { bestScore = s; best = i; }
      }
      if (best < 0 || bestScore / want.length < 0.5) continue;
      const a = Math.max(0, best - 1), b = Math.min(file.length, best + want.length + 1);
      hints.push(file.slice(a, b).map((l, k) => `${a + k + 1}: ${l}`).join("\n"));
    }
    if (!hints.length) {
      LOG(pi, "edit-hint", "no-match", { path: event.input?.path });
      return { content: [...(event.content ?? []), { type: "text", text: `${HT(ctx)} no close match in ${event.input.path}. ` +
        `Read the range you want to change, then copy 1-3 unique lines from it verbatim as oldText.` }] };
    }
    const note = `${HT(ctx)} closest lines in ${event.input.path} (copy oldText from these exactly; 1-3 unique lines are enough):\n` + hints.join("\n---\n");
    LOG(pi, "edit-hint", "hint", { path: event.input?.path });
    return { content: [...(event.content ?? []), { type: "text", text: note }] };
  });
}
