import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

const note = (r) => (r.result.content.length > 1 ? r.result.content.at(-1).text : "");
const fail = (out, code = 1) => `${out}\n\nCommand exited with code ${code}`;

test("fix cards fire on a failed command with their signature (one hint, logged)", async () => {
  const h = await load(["bash-harness/hints"]);
  const cases = [
    ["pip install requests", fail("error: externally-managed-environment\n\n× This environment is externally managed"), /Use uv: `uv venv \.venv`/, "pip-managed"],
    ["python x.py", fail("bash: line 1: python: command not found", 127), /use python3/, "python3"],
    ["npm run dev", fail("Error: listen EADDRINUSE: address already in use :::3000"), /port is already in use.*don't kill a process you didn't start/, "port-in-use"],
    ["python3 train.py", fail("loading...\nKilled", 137), /killed \(exit 137, usually out of memory\)/, "killed"],
    ["rg foo", fail("bash: line 1: rg: command not found", 127), /`rg` is not installed here\. Don't install system packages/, "not-installed"],
  ];
  for (const [cmd, out, re, id] of cases) {
    const r = await h.call("bash", { command: cmd, timeout: 10 }, out, { isError: true });
    assert.ok(note(r).startsWith(TAG), cmd);
    assert.match(note(r), re, cmd);
    assert.equal(h.logsOf("bash-harness", id).length, 1, id);
  }
});

test("no card on success, even when the output contains the error text (grep of a log)", async () => {
  const h = await load(["bash-harness/hints"]);
  const r = await h.call("bash", { command: "grep -n EADDRINUSE app.log", timeout: 5 }, "12: Error: listen EADDRINUSE\n40: Killed");
  assert.equal(r.result.content.length, 1);
});

test("HTTP error page on curl/wget: title, status line, curl (22), wget ERROR; not on a body that mentions 404", async () => {
  const h = await load(["bash-harness/hints"]);
  const pages = [
    ["curl -s https://x.example/a", "<html><head><title>404 Not Found</title></head>", "404"],
    ["curl -sL https://x.example/b", "<title>Just a moment...</title><body>checking your browser", "Just a moment"],
    ["curl -sI https://x.example/c", "HTTP/2 403\ncontent-type: text/html", "403"],
    ["curl -sf https://x.example/d", "curl: (22) The requested URL returned error: 503", "503"],
    ["wget -q https://x.example/e", "ERROR 404: Not Found.", "404"],
  ];
  for (const [cmd, out, st] of pages) {
    const r = await h.call("bash", { command: cmd, timeout: 10 }, out);
    assert.match(note(r), new RegExp(`HTTP error page \\(${st}\\), not content: don't parse it\\. If it is a block page`), cmd);
  }
  for (const [cmd, out] of [["curl -s https://x.example/ok", "<title>Handling 404 errors in Express</title> body"],
    ["curl -s https://x.example/ok2", "<title>Docs</title> a 404 page is returned when..."], ["cat page.html", "<title>404 Not Found</title>"]]) {
    assert.equal((await h.call("bash", { command: cmd, timeout: 10 }, out)).result.content.length, 1, cmd);
  }
});

test("default timeout: only when none given; explicit timeouts kept; note only when OUR default fired", async () => {
  const h = await load(["bash-harness/hints"]);
  const a = await h.toolCall("bash", { command: "npm run dev" }, h.ctx(), "t1");
  assert.equal(a.input.timeout, 300);
  const b = await h.toolCall("bash", { command: "make all", timeout: 3600 }, h.ctx(), "t2");
  assert.equal(b.input.timeout, 3600, "explicit timeout kept, no cap");
  const to = (s) => `partial output\n\nCommand timed out after ${s} seconds`;
  const ra = await h.toolResult("bash", a.input, to(300), { isError: true, toolCallId: "t1" });
  assert.match(ra.content.at(-1).text, /timed out after 300 s \(harness default, not a limit\)\. It may have partly run.*timeout: <seconds>.*wait-and-watch/);
  const rb = await h.toolResult("bash", b.input, to(3600), { isError: true, toolCallId: "t2" });
  assert.equal(rb.content.length, 1, "the model's own timeout: no note");
  assert.equal(h.logsOf("bash-harness", "timeout").length, 1);
  const h0 = await load(["bash-harness/hints"], { env: { BASH_DEFAULT_TIMEOUT: "0" } });
  assert.equal((await h0.toolCall("bash", { command: "x" })).input.timeout, undefined);
});

test("saved full outputs are readable only by the user (bash-cap)", async () => {
  const h = await load(["bash-harness/cap"]);
  const big = Array.from({ length: 3000 }, (_, i) => `line ${i} ${"y".repeat(20)}`).join("\n");
  const r = await h.toolResult("bash", { command: "seq" }, big);
  const file = /Full output: (\S+) - search it/.exec(r.content.at(-1).text)[1];
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(file.startsWith(os.tmpdir()), path.dirname(file));
});
