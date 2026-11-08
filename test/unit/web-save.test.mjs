import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, TAG, TMP } from "../harness.mjs";

// a fake pi-web-access cache: <root>/web-search-cache/<responseId>.json {urls: [{url, title, content}]}
function cache(pages) {
  const root = fs.mkdtempSync(path.join(TMP, "webcache-"));
  fs.mkdirSync(path.join(root, "web-search-cache"));
  fs.writeFileSync(path.join(root, "web-search-cache", "r1.json"), JSON.stringify({ id: "r1", type: "fetch", urls: pages }));
  return root;
}
const ENV = (root) => ({ PI_WEB_ACCESS_CACHE_ROOT: root, WEB_SAVE_SHOWN_CHARS: "6000" });
const shown = (t) => [{ type: "text", text: t.slice(0, 6000) }];

test("a page longer than what was shown is saved to a file; tagged note with sizes and path (logged)", async () => {
  const content = "# Install\n" + "step text ".repeat(3700);              // ~37K chars
  const root = cache([{ url: "https://docs.example.com/guide/install", title: "Install", content }]);
  const h = await load(["web-save"], { env: ENV(root) });
  const r = await h.toolResult("fetch_content", { url: "https://docs.example.com/guide/install" }, shown(content),
    { details: { responseId: "r1", truncated: true, totalChars: content.length } });
  const note = r.content.at(-1).text;
  assert.ok(note.startsWith(`${TAG} page shown up to 6,000 of ${content.length.toLocaleString("en-US")} chars.`), note);
  const file = /Full text: (\S+?)\. /.exec(note)[1];
  assert.ok(file.startsWith(path.join(os.tmpdir(), "pi-web")), file);
  assert.match(path.basename(file), /^docs\.example\.com-guide-install-[0-9a-f]{8}\.md$/);
  const saved = fs.readFileSync(file, "utf8");
  assert.ok(saved.startsWith("# Install\nSource: https://docs.example.com/guide/install\n"));
  assert.ok(saved.endsWith(content));
  assert.match(note, /If the answer depends on a part not shown, search that file \(rg -n '<term>'\) or read it with an offset\./);
  assert.equal(h.logsOf("web-save", "saved").length, 1);
});

test("short pages, answer mode and failed fetches: nothing added", async () => {
  const root = cache([{ url: "https://a.example/x", title: "x", content: "short page" }]);
  const h = await load(["web-save"], { env: ENV(root) });
  const d = { details: { responseId: "r1" } };
  assert.equal((await h.toolResult("fetch_content", { url: "https://a.example/x" }, "short page", d)).content.length, 1);
  assert.equal((await h.toolResult("fetch_content", { url: "https://a.example/x", mode: "answer", prompt: "q?" }, "answer", d)).content.length, 1);
  assert.equal((await h.toolResult("fetch_content", { url: "https://a.example/x" }, "error", { ...d, isError: true })).content.length, 1);
});

test("answer mode: nothing added, every call logged (agent trailer = read on); a prompt without mode is readable", async () => {
  const big = "Stone Ocean 38 episodes ".repeat(3000);
  const root = cache([{ url: "https://fr.example/jojo", title: "jojo", content: big }]);
  const h = await load(["web-save"], { env: ENV(root) });
  const d = { details: { responseId: "r1" } };
  const agent = "Stone Ocean: 38.\n\n---\n(answer agent: read lines 1-410; searched \"Stone Ocean\" (2 lines); read 406-408; 2 calls, ~3K tokens read, 9 s, 0 soft nudges; answered. Full page: /tmp/pi-web/x.md, 900 lines.)";
  const r = await h.toolResult("fetch_content", { url: "https://fr.example/jojo", mode: "answer", prompt: "episodes?" }, agent, d);
  assert.equal(r.content.length, 1, "the answer agent names its own file");
  assert.equal((await h.toolResult("fetch_content", { url: "https://fr.example/jojo", mode: "answer", prompt: "q?" }, "38", d)).content.length, 1);
  const logs = h.logsOf("web-save", "answer");
  assert.deepEqual([logs[0].agent, logs[0].calls, logs[0].readK, logs[0].seconds, logs[0].soft, logs[0].hard, logs[0].answered], [true, 2, 3, 9, 0, false, true]);
  assert.equal(logs[1].agent, false);
  const readable = await h.toolResult("fetch_content", { url: "https://fr.example/jojo", prompt: "episodes?" }, shown(big), { details: { responseId: "r1", truncated: true } });
  assert.match(readable.content.at(-1).text, /page shown up to 6,000 of/, "prompt without mode = readable: saved");
});

test("several long pages in one fetch: one note listing each file", async () => {
  const long = (n) => `${n} `.repeat(5000);
  const root = cache([{ url: "https://a.example/one", title: "one", content: long("a") }, { url: "https://b.example/two", title: "two", content: long("b") }]);
  const h = await load(["web-save"], { env: ENV(root) });
  const r = await h.toolResult("fetch_content", { urls: ["https://a.example/one", "https://b.example/two"] }, "slices",
    { details: { responseId: "r1", truncated: true } });
  const note = r.content.at(-1).text;
  assert.match(note, /a\.example-one-/); assert.match(note, /b\.example-two-/);
  assert.equal(note.split(TAG).length - 1, 1, "one tag");
});

test("missing cache entry: nothing added, logged as cache-miss", async () => {
  const root = fs.mkdtempSync(path.join(TMP, "webcache-empty-"));
  const h = await load(["web-save"], { env: ENV(root) });
  const r = await h.toolResult("fetch_content", { url: "https://a.example/x" }, "x".repeat(6000), { details: { responseId: "nope", truncated: true } });
  assert.equal(r.content.length, 1);
  assert.equal(h.logsOf("web-save", "cache-miss").length, 1);
});
