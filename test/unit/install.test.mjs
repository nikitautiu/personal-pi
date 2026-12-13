// install.sh per machine profile, hermetic: `--check` writes the config it would install into PI_INSTALL_OUT (nothing
// on this machine changes), with a temporary HOME and a PATH of tools SteamOS ships (no `patch`, no curl-impersonate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, TMP } from "../harness.mjs";

const BASE_TOOLS = ["bash", "sh", "env", "python3", "git", "curl", "tar", "gzip", "diff", "cmp", "sed", "grep", "tr", "cut",
  "head", "tail", "cat", "cp", "mv", "rm", "ln", "mkdir", "mktemp", "readlink", "dirname", "basename", "uname", "date",
  "ls", "wc", "sort", "find", "chmod", "stat", "id"];

function run(profile, { crawl4aiToken = true } = {}) {
  const dir = fs.mkdtempSync(path.join(TMP, `install-${profile}-`));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin"), out = path.join(dir, "out"), agent = path.join(home, ".pi/agent");
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(agent, { recursive: true });
  for (const t of BASE_TOOLS) {
    const w = spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    if (w.startsWith("/")) fs.symlinkSync(w, path.join(bin, t));
  }
  const pin = fs.readFileSync(path.join(ROOT, "config/pi-version"), "utf8").trim();
  fs.writeFileSync(path.join(bin, "pi"), `#!/bin/sh\necho ${pin}\n`, { mode: 0o755 });   // stand-in: version only
  fs.mkdirSync(path.join(home, ".config/llm-serve"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config/llm-serve/api_tokens.yml"), "api_key: test-not-a-key\n");
  if (crawl4aiToken) {
    fs.mkdirSync(path.join(home, ".config/crawl4ai"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config/crawl4ai/env"), "CRAWL4AI_API_TOKEN=x\n");
  }
  const r = spawnSync(path.join(ROOT, "install.sh"), [profile, "--check"], {
    encoding: "utf8", env: { PATH: bin, HOME: home, PI_CODING_AGENT_DIR: agent, PI_INSTALL_OUT: out },
  });
  const read = (f) => JSON.parse(fs.readFileSync(path.join(out, f), "utf8"));
  return { r, read, out, agent };
}

test("deck profile: remote-only, DeepSeek default, the desktop's web services with narrow ssrf ranges", () => {
  const { r, read } = run("deck");
  assert.match(r.stdout, /profile: deck/, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /command not found/, "only SteamOS base tools");
  const m = read("models.json"), s = read("settings.json"), w = read("web-search.json");
  assert.ok(Object.keys(m.providers).length && Object.keys(m.providers).every((k) => k.startsWith("remote-")), "no local-* providers");
  assert.equal(s.defaultProvider, "remote-400k");
  assert.match(s.packages[0], /pi-config$/, "this repo is the first package");
  assert.equal(w.searxngBaseUrl, "http://cachyos-x8664:18731");
  assert.equal(w.crawl4aiBaseUrl, "http://cachyos-x8664:11235");
  assert.deepEqual(w.ssrf.allowRanges, ["192.168.10.238/32", "100.120.193.80/32"]);
  assert.equal(w.fetchContent?.curl, undefined, "curl-impersonate missing: plain fetch");
});

test("deck profile without the Crawl4AI token: SearXNG only", () => {
  const { read } = run("deck", { crawl4aiToken: false });
  const w = read("web-search.json");
  assert.equal(w.searxngBaseUrl, "http://cachyos-x8664:18731");
  assert.equal(w.crawl4aiBaseUrl, undefined); assert.equal(w.crawl4aiApiToken, undefined);
});

test("desktop profile: local providers on 127.0.0.1 with the server-file key command, local web services", () => {
  const { r, read } = run("desktop");
  assert.match(r.stdout, /profile: desktop/, r.stderr);
  const m = read("models.json"), w = read("web-search.json");
  const local = Object.entries(m.providers).filter(([k]) => k.startsWith("local-"));
  assert.ok(local.length > 0);
  for (const [, p] of local) {
    assert.equal(p.baseUrl, "http://127.0.0.1:8183/v1");
    assert.match(p.apiKey, /^!sed -n .*api_tokens\.yml$/, "key read per request, never stored");
  }
  assert.equal(w.searxngBaseUrl, "http://127.0.0.1:18731");
  assert.equal(w.ssrf, undefined, "loopback needs no ssrf ranges");
});

test("--check changes nothing in the pi config dir and reports drift for an empty one", () => {
  const { r, agent } = run("deck");
  assert.equal(r.status, 1);
  assert.deepEqual(fs.readdirSync(agent), [], "nothing written to the pi config dir");
  assert.match(r.stdout, /DRIFT: settings\.json \(missing\)/);
  assert.match(r.stdout, /DRIFT: package npm:/);
  assert.match(r.stdout, /DRIFT: pi-web-access-0\.46\.0: not installed/, "npm patches checked too");
});
