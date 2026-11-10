// Held-out test for the benchmark task `multifile` (run.py copies it into test/unit/ of the finished work dir).
// The task: a nudge rule `fetch-streak` (three fetch_content failures in a row on three different URLs).
// Each test is one point of the score; it only uses the rule's id, the config file and the tool events.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { load, ROOT, tmpdir } from "../harness.mjs";

function asNote() {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/nudges.json"), "utf8"));
  for (const r of Object.values(cfg.rules)) r.mode = "shadow";
  Object.assign(cfg.rules["fetch-streak"] ??= {}, { mode: "note" });
  const f = path.join(tmpdir("hidden-"), "nudges.json");
  fs.writeFileSync(f, JSON.stringify(cfg));
  return { env: { NUDGES_CONFIG: f } };
}
const fail = (h, url) => h.toolResult("fetch_content", { url }, "Error: HTTP 404: the page may have moved", { isError: true });
const good = (h, url) => h.toolResult("fetch_content", { url }, "# A page\nSome text.");
const fired = (h) => h.logsOf("nudges-harness", "fetch-streak").length;

test("hidden: fires at the third failure in a row on different URLs, with a note on that result", async () => {
  const h = await load(["nudges-harness"], asNote());
  await fail(h, "https://a.example/1"); await fail(h, "https://b.example/2");
  assert.equal(fired(h), 0, "two failures are not a streak");
  const r = await fail(h, "https://c.example/3");
  assert.equal(fired(h), 1);
  assert.ok(r.content.length > 1 && /3/.test(r.content.at(-1).text), "the note names the count");
});

test("hidden: a successful fetch ends the streak", async () => {
  const h = await load(["nudges-harness"], asNote());
  await fail(h, "https://a.example/1"); await fail(h, "https://b.example/2"); await good(h, "https://ok.example/");
  await fail(h, "https://c.example/3"); await fail(h, "https://d.example/4");
  assert.equal(fired(h), 0);
  await fail(h, "https://e.example/5");
  assert.equal(fired(h), 1, "and three more in a row fire");
});

test("hidden: calls of other tools in between don't end the streak", async () => {
  const h = await load(["nudges-harness"], asNote());
  await fail(h, "https://a.example/1"); await h.toolResult("bash", { command: "echo hi" }, "hi");
  await fail(h, "https://b.example/2"); await h.toolResult("web_search", { query: "x" }, "results");
  await fail(h, "https://c.example/3");
  assert.equal(fired(h), 1);
});

test("hidden: the same URL retried is not a new failure", async () => {
  const h = await load(["nudges-harness"], asNote());
  for (let i = 0; i < 4; i++) await fail(h, "https://a.example/1");
  assert.equal(fired(h), 0);
  await fail(h, "https://b.example/2"); await fail(h, "https://c.example/3");
  assert.equal(fired(h), 1, "three different URLs have failed now");
});

test("hidden: shipped in shadow with a text that carries {n}; the README names the rule", () => {
  const rule = JSON.parse(fs.readFileSync(path.join(ROOT, "config/nudges.json"), "utf8")).rules["fetch-streak"];
  assert.equal(rule?.mode, "shadow");
  assert.match(rule.text, /\{n\}/);
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /fetch-streak/);
});
