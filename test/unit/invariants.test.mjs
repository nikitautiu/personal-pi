// Cross-extension invariants for the whole stack (all manifest entries loaded together, manifest order).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, MANIFEST, TAG } from "../harness.mjs";

test("every manifest entry exists and the whole stack loads", async () => {
  for (const e of MANIFEST) assert.ok(fs.existsSync(path.join(ROOT, e)), e);
  const h = await load();
  assert.ok(h.hs("tool_call").length >= 6);
  assert.ok(h.tools.zoom_image);
});

function convo(n) {
  const messages = [{ role: "system", content: "sys" }, { role: "user", content: "task" }];
  for (let i = 0; i < n; i++) {
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: `c${i}`, type: "function", function: { name: "bash", arguments: `{"command":"ls ${i}"}` } }] });
    messages.push({ role: "tool", tool_call_id: `c${i}`, content: i === 1 ? "[Blocked by pi-guard: Security policy]" : `out ${i}` });
  }
  messages.push({ role: "user", content: "loop-guard: you have called the same tool" });
  return { model: "q", messages };
}

test("payload rewrite is deterministic and append-only (prefix cache): request n+1 starts with request n", async () => {
  const h = await load();
  const a = await h.payload(convo(4));
  assert.deepEqual(await h.payload(convo(4)), a, "same input -> same output");
  const b = await h.payload(convo(5));
  // convo(5) = convo(4) minus its trailing user message + one more call; compare the shared part
  const shared = a.messages.length - 1;
  assert.deepEqual(b.messages.slice(0, shared), a.messages.slice(0, shared));
  assert.ok(a.messages.some((m) => typeof m.content === "string" && m.content.startsWith(TAG)), "third-party notes tagged");
});

// third-party extensions shipped here with local fixes (their own README/LOCAL-PATCH.md), not harness extensions
const THIRD_PARTY = new Set(["pi-plan"]);

test("every extension in the manifest writes harness-log entries (audit trail)", () => {
  for (const e of MANIFEST.filter((x) => !THIRD_PARTY.has(x.split("/")[2]))) {
    const src = fs.readFileSync(path.join(ROOT, e), "utf8");
    assert.ok(/\bLOG\(/.test(src) || src.includes('"harness-log"'), `${e} never logs`);
  }
});

test("every extension in the manifest has a row in the README overview", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  for (const e of MANIFEST) {
    const name = e.split("/")[2];   // ./extensions/<name>/...
    assert.ok(readme.includes(`| \`${name}\` |`), `README.md has no row for ${name}`);
  }
});

test("every skill has a SKILL.md whose name matches its dir and a short description", () => {
  const dir = path.join(ROOT, "skills");
  for (const name of fs.readdirSync(dir)) {
    const md = fs.readFileSync(path.join(dir, name, "SKILL.md"), "utf8");
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
    assert.ok(fm, `${name}: frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${name}$`, "m"));
    const desc = /^description: (.+)$/m.exec(fm[1])?.[1] ?? "";
    assert.ok(desc.length > 20 && desc.length < 400, `${name}: description length ${desc.length}`);
  }
});
