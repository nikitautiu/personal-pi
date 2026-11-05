import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { load, TMP } from "../harness.mjs";

function dirs() {
  const root = fs.mkdtempSync(path.join(TMP, "sharch-"));
  const src = path.join(root, "cache"), dst = path.join(root, "shell-logs");
  fs.mkdirSync(src);
  process.env.SHELL_ARCHIVE_SRC = src; process.env.SHELL_ARCHIVE_DIR = dst;
  return { src, dst };
}
const day = (t = Date.now()) => new Date(t).toLocaleDateString("sv-SE");

test("new session/snapshot logs are archived gzipped (mode 600) once each, logged in the pi session", async () => {
  const { src, dst } = dirs();
  const h = await load(["shell-archive"]);
  fs.writeFileSync(path.join(src, "session-calm-reef-2026-11-05T20-00-00-000Z.log"), "build output\nFAILED test_x\n");
  fs.writeFileSync(path.join(src, "snapshot-2026-11-05T20-01-00-000Z-pid42.log"), "tail\n");
  fs.writeFileSync(path.join(src, "unrelated.txt"), "x");
  await h.emit("session_start", { reason: "startup" });
  const out = path.join(dst, day(), "session-calm-reef-2026-11-05T20-00-00-000Z.log.gz");
  assert.equal(gunzipSync(fs.readFileSync(out)).toString(), "build output\nFAILED test_x\n");
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  assert.ok(fs.existsSync(path.join(dst, day(), "snapshot-2026-11-05T20-01-00-000Z-pid42.log.gz")));
  assert.equal(fs.readdirSync(path.join(dst, day())).length, 2, "unrelated files ignored");
  assert.equal(h.logsOf("shell-archive", "archived").length, 2);
  // a later log is picked up after an interactive_shell result; already archived ones are not repeated
  fs.writeFileSync(path.join(src, "session-wild-delta-2026-11-05T21-00-00-000Z.log"), "x\n");
  await h.toolResult("interactive_shell", { sessionId: "wild-delta" }, "done");
  await h.toolResult("bash", { command: "ls" }, "x");
  assert.equal(h.logsOf("shell-archive", "archived").length, 3);
  assert.equal(h.logsOf("shell-archive", "archived")[2].file, "session-wild-delta-2026-11-05T21-00-00-000Z.log");
});

test("retention: days past SHELL_ARCHIVE_DAYS are deleted, then the oldest files over the size cap", async () => {
  const { dst } = dirs();
  const mk = (d, n, bytes) => { fs.mkdirSync(path.join(dst, d), { recursive: true }); fs.writeFileSync(path.join(dst, d, n), Buffer.alloc(bytes)); };
  const old = day(Date.now() - 40 * 86400000), a = day(Date.now() - 5 * 86400000), b = day();
  mk(old, "session-a.log.gz", 10); mk(a, "session-b.log.gz", 700 * 1024); mk(b, "session-c.log.gz", 700 * 1024);
  const h = await load(["shell-archive"], { env: { SHELL_ARCHIVE_MAX_MB: "1" } });
  await h.emit("session_start", { reason: "startup" });
  assert.ok(!fs.existsSync(path.join(dst, old)), "old day removed");
  assert.ok(!fs.existsSync(path.join(dst, a, "session-b.log.gz")), "oldest file over the cap removed");
  assert.ok(fs.existsSync(path.join(dst, b, "session-c.log.gz")));
  assert.equal(h.logsOf("shell-archive", "pruned")[0].files, 2);
});
