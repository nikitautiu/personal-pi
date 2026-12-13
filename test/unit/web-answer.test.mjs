// pi-web-access patch 0001 (answer agent): runs the patched page-query.ts against a scripted fake model.
// node can't strip types under node_modules, so the pristine tarball + our patches are unpacked into a tmp dir;
// its imports resolve through a symlink to pi's installed npm packages (skipped when they are not installed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, TMP } from "../harness.mjs";

const NPM = path.join(os.homedir(), ".pi/agent/npm/node_modules");
const INSTALL = path.join(os.homedir(), ".pi/agent/install");
const CUR = fs.existsSync(path.join(INSTALL, "current-version")) ? fs.readFileSync(path.join(INSTALL, "current-version"), "utf8").trim() : "";
const PI = path.join(INSTALL, "releases", CUR || "none", "node_modules");   // the active pi release: @earendil-works/*, typebox
const PATCHES = path.join(ROOT, "npm-patches/pi-web-access-0.46.0");
const skip = !(fs.existsSync(path.join(NPM, "pi-web-access")) && fs.existsSync(PI)) && "pi / pi-web-access not installed";

async function loadPatched(config) {
  const dir = fs.mkdtempSync(path.join(TMP, "pwa-"));
  execFileSync("tar", ["-xzf", path.join(PATCHES, "pi-web-access-0.46.0.tgz"), "-C", dir]);
  const pkg = path.join(dir, "package");
  for (const p of fs.readdirSync(path.join(PATCHES, "patches")).sort()) {
    execFileSync("patch", ["-s", "-p1", "-i", path.join(PATCHES, "patches", p)], { cwd: pkg });
  }
  const nm = path.join(pkg, "node_modules");
  fs.mkdirSync(nm);
  for (const base of [PI, NPM]) for (const d of fs.readdirSync(base)) if (!fs.existsSync(path.join(nm, d))) fs.symlinkSync(path.join(base, d), path.join(nm, d));
  const agentDir = path.join(dir, "agent");
  fs.mkdirSync(agentDir);
  fs.writeFileSync(path.join(agentDir, "web-search.json"), JSON.stringify({ fetch: config }));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  return import(path.join(pkg, "page-query.ts"));
}

// fake ctx: streamSimple returns scripted assistant messages and records each request
function fakeCtx(script) {
  const requests = [];
  const model = { provider: "local-128k", id: "qwen", contextWindow: 131072, input: ["text"], reasoning: false };
  return {
    requests,
    ctx: {
      model, scopedModels: [],
      sessionManager: { getSessionId: () => "s1" },
      modelRegistry: {
        getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "k", headers: {} }),
        streamSimple: (_m, context) => {
          requests.push(JSON.parse(JSON.stringify(context)));
          const content = script.shift() ?? [{ type: "text", text: "done" }];
          return { result: async () => ({ role: "assistant", content, stopReason: content.some((c) => c.type === "toolCall") ? "toolUse" : "stop" }) };
        },
      },
    },
  };
}
const call = (name, args, id = name) => ({ type: "toolCall", id, name, arguments: args });
const page = () => {
  const out = ["# Episodes", "Intro line"];
  for (let i = 1; i <= 400; i++) out.push(i % 100 === 0 ? `## Part ${i / 100}` : `filler row ${i} with some words to pad the line out`);
  out.push("## Stone Ocean", "Stone Ocean has 38 episodes.", "end");
  return out.join("\n");
};

test("small page: one call, upstream prompt, no tools", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 8000, answerSoftNudgeCalls: 5, answerHardNudgeCalls: 15 });
  const f = fakeCtx([[{ type: "text", text: "9 episodes" }]]);
  const r = await m.answerFromPage({ question: "q?", pageText: "short page", sourceUrl: "https://a.example/x" }, f.ctx);
  assert.equal(r.text, "9 episodes");
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].tools, undefined);
  assert.match(f.requests[0].systemPrompt, /^Answer the question using only the supplied page content/);
});

test("long page: outline + first window, the agent searches and reads the file, trailer names it", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 1000, answerSoftNudgeCalls: 5, answerHardNudgeCalls: 15 });
  const text = page();
  const f = fakeCtx([
    [call("find_in_page", { terms: ["stone ocean"] })],
    [call("read_page", { from_line: 406, lines: 3 })],
    [{ type: "text", text: "Stone Ocean: 38 episodes (lines 406-407)." }],
  ]);
  const url = "https://jojo.example/List_of_Episodes";
  const r = await m.answerFromPage({ question: "Stone Ocean episodes?", pageText: text, sourceUrl: url }, f.ctx);
  const first = f.requests[0];
  assert.deepEqual(first.tools.map((t) => t.name), ["find_in_page", "read_page"]);
  const msg = first.messages[0].content[0].text;
  assert.match(msg, /Page: 408 lines .* Shown below: lines 1-\d+; use the tools for the rest\./);
  assert.match(msg, /Outline \(line, heading\):\n1\t# https:.*\n4\t# Episodes\n.*\n406\t## Stone Ocean/s);
  assert.ok(msg.length < 1000 * 3 + 2500, "window + outline stay small");
  const findResult = f.requests[1].messages.at(-1);
  assert.equal(findResult.role, "toolResult");
  assert.match(findResult.content[0].text, /^404\t.*\n405\t## Part 4\n406\t## Stone Ocean\n407\tStone Ocean has 38 episodes\.\n408\tend$/);
  assert.match(f.requests[2].messages.at(-1).content[0].text, /^406\t## Stone Ocean\n407\t.*\n408\tend$/);
  assert.match(r.text, /^Stone Ocean: 38 episodes \(lines 406-407\)\.\n\n---\n\(answer agent: read lines 1-\d+; searched "stone ocean" \(2 lines\); read 406-408; 2 calls, ~\d+K tokens read, \d+ s, 0 soft nudges; answered\. Full page: (\S+), 408 lines\.\)$/);
  const file = /Full page: (\S+),/.exec(r.text)[1];
  assert.equal(file, m.savedPagePath(url));
  assert.ok(fs.readFileSync(file, "utf8").split("\n")[406].startsWith("Stone Ocean has 38"), "line numbers are file lines");
});

const reads = (n) => Array.from({ length: n }, (_, i) => [call("read_page", { from_line: (i + 1) * 10, lines: 5 }, `c${i}`)]);
const lastNote = (req) => req.messages.at(-1).role === "user" ? req.messages.at(-1).content[0].text : null;

test("nudges: a soft note every N calls, tools stay; the hard nudge is one strong message", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 1000, answerSoftNudgeCalls: 2, answerHardNudgeCalls: 5 });
  const f = fakeCtx([...reads(5), [{ type: "text", text: "partial" }]]);
  const r = await m.answerFromPage({ question: "q?", pageText: page(), sourceUrl: "https://a.example/y" }, f.ctx);
  assert.equal(f.requests.length, 6);
  assert.ok(f.requests.every((q) => q.tools?.length === 2), "tools are never taken away (warm prefix)");
  assert.equal(lastNote(f.requests[1]), null);
  assert.match(lastNote(f.requests[2]), /^You have made 2 tool calls \(~\d+K tokens read\)\. If you can answer now/);
  assert.match(lastNote(f.requests[4]), /^You have made 4 tool calls/);
  assert.match(lastNote(f.requests[5]), /^STOP searching now\. You have made 5 tool calls/);
  assert.match(r.text, /^partial\n\n---\n\(answer agent: .*; 5 calls, ~\d+K tokens read, \d+ s, 2 soft nudges, hard nudge; answered\./);
});

test("a tool call after the hard nudge: not answered, with the saved file", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 1000, answerSoftNudgeCalls: null, answerHardNudgeCalls: 3 });
  const f = fakeCtx(reads(4));
  const r = await m.answerFromPage({ question: "q?", pageText: page(), sourceUrl: "https://a.example/z" }, f.ctx);
  assert.equal(f.requests.length, 4);
  assert.match(r.text, /^Not answered: the page reader kept calling tools after it was told to answer\. Search the saved page yourself \(rg -n '<term>' \S+\)\.\n\n---\n.*3 calls, .*0 soft nudges, hard nudge; not answered\./s);
});

test("both nudges null: no notes at all", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 1000, answerSoftNudgeCalls: null, answerHardNudgeCalls: null });
  const f = fakeCtx([...reads(12), [{ type: "text", text: "late" }]]);
  const r = await m.answerFromPage({ question: "q?", pageText: page(), sourceUrl: "https://a.example/w" }, f.ctx);
  assert.equal(f.requests.length, 13);
  assert.ok(f.requests.every((q) => lastNote(q) === null || q === f.requests[0]));
  assert.match(r.text, /12 calls, .*0 soft nudges; answered\./);
});

test("web-save names the same file as the patch", { skip }, async () => {
  const m = await loadPatched({ answerWindowTokens: 1000, answerSoftNudgeCalls: 5, answerHardNudgeCalls: 15 });
  const src = fs.readFileSync(path.join(ROOT, "extensions/web-harness/index.ts"), "utf8");
  const slug = /function fileName\(url: string\): string \{([\s\S]*?)\n\}/.exec(src)[1];
  const fn = new Function("URL", "createHash", `return function (url) {${slug.replace(/: any/g, "")}}`)(URL, (await import("node:crypto")).createHash);
  const url = "https://docs.example.com/guide/install?x=1";
  assert.equal(m.savedPagePath(url), path.join(os.tmpdir(), "pi-web", fn(url)));
});

test("the bundle patch (0002, what pi loads) is generated from the tested 0001", () => {
  const out = execFileSync("node", ["--no-warnings", path.join(PATCHES, "gen-dist-patch.mjs"), "--check"], { encoding: "utf8" });
  assert.match(out, /0002 up to date/);
});
