// pi loads pi-web-access from its bundle dist/index.js (package.json "pi.extensions": ["./dist"]), not from the .ts
// sources. The answer agent is written and unit-tested in page-query.ts (patches/0001); this script carries it into
// the bundle and writes patches/0002-dist-answer-agent.patch:
//   - the 0001 helpers and answerWithTools(), types stripped (node's stripTypeScriptTypes), go in front of the
//     bundle's answerFromPage();
//   - answerFromPage() gets the dispatch to answerWithTools() before upstream's one-shot call.
// The bundle keeps page-query's identifiers (getWebSearchConfigPath, responseText, awaitWithAbort, ...) and imports
// readFileSync / mkdirSync / writeFileSync / createHash / tmpdir / join at module scope, so the code runs as is.
// Usage: node gen-dist-patch.mjs [--check]   (after changing patches/0001; then ./apply.sh --apply)
//        --check: exit 1 if patches/0002 is not what 0001 generates (unit test)
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const H = dirname(fileURLToPath(import.meta.url));
const T = mkdtempSync(join(tmpdir(), "pwa-dist-"));
execFileSync("tar", ["-xzf", join(H, "pi-web-access-0.46.0.tgz"), "-C", T]);
const pristine = join(T, "package");
const work = join(T, "work");
cpSync(pristine, work, { recursive: true });
execFileSync("patch", ["-s", "-p1", "-i", join(H, "patches", "0001-answer-agent.patch")], { cwd: work });
const ts = readFileSync(join(work, "page-query.ts"), "utf8");

const cut = (from, to) => {
  const a = ts.indexOf(from), b = to ? ts.indexOf(to, a) : ts.length;
  if (a < 0 || b < 0) throw new Error(`marker not found: ${from} / ${to}`);
  return ts.slice(a, b);
};
const helpers = cut("// LOCAL PATCH 0001", "function parseModelSelector(");
const agentFn = cut("async function answerWithTools(");
const js = stripTypeScriptTypes(helpers + "\n" + agentFn, { mode: "strip" }).replace(/^export /gm, "");

const dispatch = `  // LOCAL PATCH 0002 (pi-config): answer agent for long pages (see patches/0001, page-query.ts).
  const agentCfg = loadAnswerAgentConfig();
  if (agentCfg && input.pageText.length > agentCfg.windowChars) {
    const agentThinking = await awaitWithAbort(resolveThinkingLevel(model, "off"), signal);
    const agentReasoning = agentThinking && agentThinking !== "off" ? agentThinking : void 0;
    const agentOptions = { sessionId, cacheRetention: "none", signal, maxTokens: OUTPUT_TOKENS };
    const agentCall = async (context) => {
      const response = usesRegistryStreamSimple ? await registry.streamSimple(model, context, { ...agentOptions, ...agentReasoning ? { reasoning: agentReasoning } : {} }).result() : usesRegistryComplete ? await completeFn(model, context, { ...agentOptions, ...agentReasoning ? { reasoning: agentReasoning, reasoningEffort: agentReasoning } : {} }) : agentReasoning ? await (await awaitWithAbort(import("@earendil-works/pi-ai/compat"), signal)).completeSimple(model, context, { apiKey: auth.apiKey, headers: auth.headers, ...agentOptions, reasoning: agentReasoning }) : await completeFn(model, context, { apiKey: auth.apiKey, headers: auth.headers, ...agentOptions });
      if (response.stopReason === "aborted") throw new Error("Aborted");
      if (response.stopReason === "error") throw new Error(response.errorMessage || "Page answer model failed");
      return response;
    };
    return answerWithTools(input, agentCfg, agentCall, model);
  }
`;

const distFile = join(work, "dist", "index.js");
let dist = readFileSync(join(pristine, "dist", "index.js"), "utf8");
const fnStart = "async function answerFromPage(input, ctx, signal) {";
const anchor = '  if (signal?.aborted) throw new Error("Aborted");\n  const contextTokens = model.contextWindow';
if (dist.split(fnStart).length !== 2 || dist.split(anchor).length !== 2) throw new Error("bundle anchors moved: update gen-dist-patch.mjs");
dist = dist.replace(fnStart, `${js}\n${fnStart}`);
dist = dist.replace(anchor, anchor.replace("  const contextTokens", `${dispatch}  const contextTokens`));
mkdirSync(dirname(distFile), { recursive: true });
writeFileSync(distFile, dist);

let diff = "";
try { execFileSync("diff", ["-u", "--label", "a/dist/index.js", "--label", "b/dist/index.js", join(pristine, "dist", "index.js"), distFile]); }
catch (e) { diff = e.stdout.toString(); }
const out = join(H, "patches", "0002-dist-answer-agent.patch");
if (process.argv.includes("--check")) {
  if (readFileSync(out, "utf8") !== diff) { console.error("patches/0002 is out of date: run node gen-dist-patch.mjs"); process.exit(1); }
  console.log("0002 up to date");
} else {
  writeFileSync(out, diff);
  console.log(`wrote patches/0002-dist-answer-agent.patch (${diff.split("\n").length} lines)`);
}
