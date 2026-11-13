// plate-harness: the working-environment snapshot the model would otherwise guess at (pi-plate, adapted 2026-11-13).
// Static per session -> the `env` prompt section, built once and byte-identical: platform, kernel, shell semantics,
// timezone, uv/python. pi renders a custom section as <env>...</env> and diffs sections, so an unchanged one costs
// nothing after the first turn. Changing facts -> a hidden message before the run, only when the git note changed
// (branch, HEAD, dirty count, ahead/behind, repo root). Date is memory-harness's `today`; cwd is pi's `cwd` section.
// Env: PLATE_DISABLE=1.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { join } from "node:path";
import { HT, LOG, disabled } from "../_lib/harness.ts";

const NOTE_TYPE = "harness-note";
const GIT_TIMEOUT = 1000;

// Product names carry denser associations than `darwin` does; the kernel name reconciles with `uname -s`.
const PLATFORM: Record<string, string> = { darwin: "macOS (Darwin)", linux: "Linux", win32: "Windows" };

/** `+01:00` for a UTC offset of -60 minutes, DST-aware because it reads the current date. */
export const tzOffset = (d: Date = new Date()): string => {
  const m = -d.getTimezoneOffset();
  const a = Math.abs(m);
  return `${m >= 0 ? "+" : "-"}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
};

export const tzName = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"; } catch { return "UTC"; }
};

/** The shell pi's bash tool starts (pi's own order, dist/utils/shell.js: shellPath, /bin/bash, bash, sh). */
export const shellPath = (): string => {
  if (process.platform === "win32") return "bash";
  if (existsSync("/bin/bash")) return "/bin/bash";
  try {
    const found = String(execFileSync("which", ["bash"], { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] })).trim();
    return found || "sh";
  } catch { return "sh"; }
};

/** A version string from `<cmd> --version`, or null when the tool is missing. */
export const toolVersion = (cmd: string, args = ["--version"]): string | null => {
  try {
    const out = String(execFileSync(cmd, args, { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] }));
    return /(\d+\.\d+(?:\.\d+)?)/.exec(out)?.[1] ?? null;
  } catch { return null; }
};

/** PEP 668 marker: `pip install` is refused for a system interpreter that carries it. */
export const externallyManaged = (version: string, roots = ["/usr/lib", "/usr/local/lib"]): boolean => {
  const m = /^(\d+)\.(\d+)/.exec(version);
  if (!m) return false;
  const dir = `python${m[1]}.${m[2]}`;
  return roots.some((root) => { try { return existsSync(join(root, dir, "EXTERNALLY-MANAGED")); } catch { return false; } });
};

export interface EnvInput {
  cwd: string; platform: string; arch: string; kernel: string; shell: string;
  timezone: string; offset: string; uv?: string | null; python?: string | null; managed?: boolean;
}

/** The static section body (HT(ctx) is prepended by the caller). Facts only: no workflow advice. */
export const buildEnvSection = (i: EnvInput): string => {
  const parts = [
    `Environment: ${PLATFORM[i.platform] ?? i.platform} ${i.arch} (kernel ${i.kernel}).`,
    `Each bash call starts a new ${i.shell} in ${i.cwd}; cd, export and shell variables do not carry between calls.`,
    `Timezone: ${i.timezone} (UTC${i.offset}).`,
  ];
  const py: string[] = [];
  if (i.uv) py.push(`uv ${i.uv}`);
  if (i.python) py.push(`system python3 ${i.python}${i.managed ? " (externally managed: pip install is refused)" : ""}`);
  if (py.length) parts.push(`Python: ${py.join("; ")}.`);
  return parts.join(" ");
};

/** Run `git <args>` in `cwd`; null on any failure (not a repo, git missing, timeout). */
const git = (cwd: string, args: string[]): string | null => {
  try {
    return String(execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8", timeout: GIT_TIMEOUT, stdio: ["ignore", "pipe", "ignore"],
    })).trim();
  } catch { return null; }
};

/** Work-tree root of `cwd` (from git), or null when cwd is not inside a repository. */
export const repoRoot = (cwd: string): string | null => {
  const out = git(cwd, ["rev-parse", "--show-toplevel"]);
  return out ? out.replace(/\\/g, "/") : null;
};

/** One line from `git status --porcelain=v2 --branch`, without the `Git:` label; null when nothing parses. */
export const parsePorcelainV2 = (out: string): string | null => {
  let branch: string | undefined, head: string | undefined, upstream: string | undefined;
  let ahead = 0, behind = 0, dirty = 0, sawHeader = false;
  for (const raw of out.split("\n")) {
    const line = raw.trimEnd();
    if (!line) continue;
    if (line.startsWith("# branch.head ")) { branch = line.slice(14).trim(); sawHeader = true; }
    else if (line.startsWith("# branch.oid ")) head = line.slice(13).trim();
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18).trim();
    else if (line.startsWith("# branch.ab ")) { const m = /\+(\d+) -(\d+)/.exec(line); if (m) { ahead = Number(m[1]); behind = Number(m[2]); } }
    else if (!line.startsWith("#")) dirty++;
  }
  if (!sawHeader) return null;
  const parts = [branch && branch !== "(detached)" ? `branch ${branch}` : "detached HEAD"];
  parts.push(head && head !== "(initial)" ? `at ${head.slice(0, 8)}` : "no commits yet");
  parts.push(dirty > 0 ? `${dirty} uncommitted change${dirty === 1 ? "" : "s"}` : "clean");
  const divergence = [ahead > 0 ? `${ahead} ahead` : "", behind > 0 ? `${behind} behind` : ""].filter(Boolean);
  if (upstream && divergence.length > 0) parts.push(`${divergence.join(", ")} of ${upstream}`);
  return `Git: ${parts.join(", ")}`;
};

/** The git note for `cwd`, with the repo root restated when it is not cwd itself. */
export const buildGitNote = (cwd: string, root: string | null = null): string | null => {
  const out = git(cwd, ["status", "--porcelain=v2", "--branch"]);
  if (!out) return null;
  const note = parsePorcelainV2(out);
  if (!note) return null;
  return root && root !== cwd.replace(/\\/g, "/") ? `${note}. Repo root: ${root}` : note;
};

export default function (pi: ExtensionAPI) {
  if (disabled("PLATE")) return;
  let env: string | undefined;              // built once per session: byte-stable prompt section
  let root: string | null | undefined;      // undefined = not probed yet
  let lastGit: string | undefined;          // restating an unchanged repo only adds tokens

  pi.on("session_start", async () => { env = undefined; root = undefined; lastGit = undefined; });

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const sections = event.systemPromptOptions?.sections;
    if (!sections) return;                  // lean prompt: no sections to fill
    const cwd = String(ctx?.cwd ?? process.cwd());
    const tag = HT(ctx);
    if (env === undefined) {
      const python = toolVersion("python3");
      env = `${tag} ${buildEnvSection({
        cwd, platform: platform(), arch: arch(), kernel: release(), shell: shellPath(),
        timezone: tzName(), offset: tzOffset(),
        uv: toolVersion("uv"), python, managed: python ? externallyManaged(python) : false,
      })}`;
      root = repoRoot(cwd);
      LOG(pi, "plate-harness", "env", { chars: env.length, repo: root ?? null });
    }
    sections.env = env;
    const note = buildGitNote(cwd, root ?? null);
    if (!note || note === lastGit) return;
    lastGit = note;
    LOG(pi, "plate-harness", "git", { chars: note.length });
    return { message: { customType: NOTE_TYPE, content: `${tag} ${note}`, display: false } };
  });
}
