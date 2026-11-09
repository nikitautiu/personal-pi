// read-harness / missing (was edit-hint's read part): a read of a missing file (ENOENT) gets up to 5 paths in the
// project with the same file name (git ls-files, else a shallow walk), so the model stops guessing paths.
// Env: READ_MISSING_DISABLE=1 (alias EDIT_HINT_DISABLE).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { HT, LOG, disabled } from "../_lib/harness.ts";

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
  if (disabled("READ_MISSING", "EDIT_HINT")) return;
  pi.on("tool_result", async (event: any, ctx: any) => {
    if (event.toolName !== "read" || !event.isError) return;
    const text = (event.content ?? []).map((c: any) => c.text ?? "").join("\n");
    const p = String(event.input?.path ?? "");
    if (!p || !/ENOENT|no such file/i.test(text)) return;
    const found = sameName(ctx.cwd, basename(p));
    LOG(pi, "read-harness", "missing-file", { path: p, found: found.length });
    const note = found.length ? `${HT(ctx)} ${p} doesn't exist. Files with that name in the project: ${found.join(", ")}`
      : `${HT(ctx)} ${p} doesn't exist, and no file named ${basename(p)} is in the project. Find the right path with rg --files | rg <part of the name>.`;
    return { content: [...(event.content ?? []), { type: "text", text: note }] };
  });
}
