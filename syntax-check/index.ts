// syntax-check: after edit/write, run a fast pure parser on the file; report ONLY errors, neutrally.
// Python ast.parse (no __pycache__), node --check, bash -n, JSON.parse. Other languages: skipped.
// Same file+error reported at most 3 times. Env: SYNTAX_CHECK_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((res) => execFile(cmd, args, { timeout: 3000 }, (err, _o, stderr) => res(err ? String(stderr || err.message) : "")));
}
const PY = "import ast,sys\nsrc=open(sys.argv[1],encoding='utf-8',errors='replace').read()\ntry:\n ast.parse(src,sys.argv[1])\nexcept SyntaxError as e:\n print(f'line {e.lineno}: {e.msg}',file=sys.stderr); sys.exit(1)";

async function check(path: string): Promise<string> {
  const ext = extname(path).toLowerCase();
  if (ext === ".py") return (await run("python3", ["-I", "-c", PY, path])).trim();
  if ([".js", ".mjs", ".cjs"].includes(ext)) return (await run("node", ["--check", path])).split("\n").slice(0, 4).join(" ").trim();
  if ([".sh", ".bash"].includes(ext)) return (await run("bash", ["-n", path])).trim();
  if (ext === ".json") { try { JSON.parse(await readFile(path, "utf8")); return ""; } catch (e: any) { return String(e.message); } }
  return "";
}

// [harness:xxxx] tag: stable per session, so ours can be told apart from "[harness" text inside tool output
// (harness-guard neutralises the latter). Same function in every extension (no shared module).
const HT = (ctx: any): string => {
  const id = String(ctx?.sessionManager?.getSessionId?.() ?? "x"); let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `[harness:${(h >>> 0).toString(36).slice(-4)}]`;
};

// harness-log: one session entry per firing (pi.appendEntry: saved in the session file, never sent to the model).
const LOG = (pi: any, ext: string, kind: string, data: Record<string, unknown> = {}) => {
  try { pi.appendEntry("harness-log", { ext, kind, ...data, at: new Date().toISOString() }); } catch {}
};

export default function (pi: ExtensionAPI) {
  if (process.env.SYNTAX_CHECK_DISABLE === "1") return;
  const seen = new Map<string, number>();
  pi.on("session_start", async () => seen.clear());
  pi.on("tool_result", async (event: any, ctx: any) => {
    if ((event.toolName !== "edit" && event.toolName !== "write") || event.isError) return;
    const p = event.input?.path; if (!p) return;
    const abs = resolve(ctx.cwd, p);
    const err = await check(abs).catch(() => "");
    if (!err) return;
    const key = `${abs}|${err.slice(0, 120)}`;
    const n = (seen.get(key) ?? 0) + 1; seen.set(key, n);
    if (n > 3) return;
    const note = `${HT(ctx)} syntax check ${p}: ${err.slice(0, 300)} (ignore if you are in the middle of a multi-step change)`;
    LOG(pi, "syntax-check", "error", { path: p });
    return { content: [...(event.content ?? []), { type: "text", text: note }] };
  });
}
