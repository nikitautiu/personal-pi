import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { load, TAG } from "../harness.mjs";

const mk = (dir, name, size) => { const f = path.join(dir, name); execFileSync("magick", ["-size", size, "xc:white", f]); return name; };
const img = [{ type: "text", text: "Read image file [image/png]" }, { type: "image", data: "AAAA", mimeType: "image/png" }];

test("large image read is downscaled to 768 with a tagged note (logged)", async () => {
  const h = await load(["images-harness"]);
  const r = await h.toolResult("read", { path: mk(h.cwd, "big.png", "2000x1000") }, img);
  const note = r.content.find((c) => c.type === "text" && c.text.startsWith(TAG));
  assert.match(note.text, /^\S+ small text and fine detail are unreliable at this size: before concluding on them, call zoom_image/, "the warning leads");
  assert.match(note.text, /Shown at 768x384 \(original 2000x1000/);
  assert.equal(h.logsOf("images-harness", "downscaled").length, 1);
});

test("tiny image is enlarged to >= 64 px per side", async () => {
  const h = await load(["images-harness"]);
  const r = await h.toolResult("read", { path: mk(h.cwd, "tiny.png", "20x10") }, img);
  assert.ok(r.content.some((c) => c.type === "text" && c.text.startsWith(`${TAG} small image 20x10`)));
});

test("zoom_image requires a reason of >= 15 chars (schema)", async () => {
  const h = await load(["images-harness"]);
  assert.equal(h.tools.zoom_image.parameters.properties.reason.minLength, 15);
});

test("regression: if ImageMagick fails, the image is replaced by a tagged note (never passed through unchecked)", async () => {
  const h = await load(["images-harness"]);
  const prev = process.env.PATH; process.env.PATH = "/nonexistent";
  try {
    const r = await h.toolResult("read", { path: "x.png" }, img);
    assert.ok(!r.content.some((c) => c.type === "image"), "image removed");
    assert.ok(r.content.some((c) => c.type === "text" && c.text.startsWith(`${TAG} image could not be checked`)));
    assert.equal(h.logsOf("images-harness", "magick-failed").length, 1);
  } finally { process.env.PATH = prev; }
});

test("regression: zoom_image writes nothing into the project (reason goes to the session log)", async () => {
  const fs = await import("node:fs");
  const h = await load(["images-harness"]);
  const name = mk(h.cwd, "z.png", "300x200");
  const r = await h.tools.zoom_image.execute("id", { path: name, reason: "read the small build id text" }, undefined, undefined, h.ctx());
  assert.ok(r.content[0].text.startsWith(TAG));
  assert.equal(fs.existsSync(path.join(h.cwd, ".agent")), false);
  assert.equal(h.logsOf("images-harness", "zoom")[0].reason, "read the small build id text");
});
