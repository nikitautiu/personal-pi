// llm-serve-plan.py (hosts/llm/bin): instance name -> cache choice, spec validation. Pure parts only, no GPU.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const PLAN = fileURLToPath(new URL("../../hosts/llm/bin/llm-serve-plan.py", import.meta.url));
const run = (...args) => spawnSync("python3", ["-I", PLAN, ...args], { encoding: "utf8" });

function table(desktop) {
  const r = run("--table", String(desktop));
  assert.equal(r.status, 0, r.stderr);
  const rows = {};
  for (const line of r.stdout.split("\n")) {
    const m = line.match(/^\s*(\d+)K\s+(\d,\d)\s+(-?\d+)( X)?\s+(\d,\d)\s+(-?\d+)( X)?/);
    if (m) rows[m[1]] = { df: m[2], dfFits: !m[4], mtp: m[5], mtpFits: !m[7] };
  }
  return rows;
}

test("planning desktop 1.25 GB keeps today's tiers: 128K -> 8,6, 192K -> 4,4 with DFlash2", () => {
  const t = table(1250);
  assert.equal(t["128"].df, "8,6");
  assert.equal(t["144"].df, "8,4");
  assert.equal(t["192"].df, "4,4");
  assert.ok(t["208"].dfFits);
  assert.ok(!t["240"].dfFits, "240K DFlash2 needs a quieter desktop");
});

test("headless desktop fits the full 256K with DFlash2", () => {
  assert.ok(table(300)["256"].dfFits);
});

test("bad specs are refused before touching the GPU", () => {
  for (const spec of ["bogus-128k", "swift-200k", "swift-272k", "swift-128k-nosuchflag"]) {
    const r = run(spec, "/dev/null");
    assert.notEqual(r.status, 0, spec);
  }
});
