// Host installers (docs/spec.md, "Host roles"), hermetic: a temporary HOME and stand-ins for podman and systemctl.
// They check what lands on disk: links, the listen / idle drop-ins and the refusals. Nothing is started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, TMP } from "../harness.mjs";

const TOOLS = ["bash", "sh", "env", "python3", "sed", "grep", "tr", "cat", "cp", "mv", "rm", "ln", "mkdir", "readlink",
  "dirname", "basename", "date", "cmp", "rmdir", "ls"];

function host() {
  const dir = fs.mkdtempSync(path.join(TMP, "hosts-"));
  const home = path.join(dir, "home"), bin = path.join(dir, "bin");
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(home, { recursive: true });
  for (const t of TOOLS) {
    const w = spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).stdout.trim();
    if (w.startsWith("/")) fs.symlinkSync(w, path.join(bin, t));
  }
  const log = path.join(dir, "calls");
  fs.writeFileSync(path.join(bin, "podman"), `#!/bin/sh\necho "podman $*" >> ${log}\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh\necho "systemctl $*" >> ${log}\ncase "$*" in *show*) echo "127.0.0.1:1 (Stream)";; esac\nexit 0\n`, { mode: 0o755 });
  const venv = path.join(home, "models/llm-helpers/.venv/bin");
  fs.mkdirSync(venv, { recursive: true }); fs.writeFileSync(path.join(venv, "python"), "#!/bin/sh\n", { mode: 0o755 });
  const run = (script, args, env = {}) => {
    const r = spawnSync(path.join(ROOT, script), args, { encoding: "utf8", env: { PATH: bin, HOME: home, ...env } });
    return { ...r, all: r.stdout + r.stderr };
  };
  const read = (rel) => { try { return fs.readFileSync(path.join(home, rel), "utf8"); } catch { return null; } };
  return { dir, home, run, read, calls: () => fs.readFileSync(log, "utf8") };
}
const DESKTOP = path.join(ROOT, "machines/desktop.env");
const U = ".config/systemd/user";

test("web: --config gives every socket the listed addresses and the idle setting (desktop: never); secrets made once, mode 600", () => {
  const h = host();
  const r = h.run("hosts/web/install.sh", ["--config", DESKTOP, "searxng", "crawl4ai"]);
  assert.equal(r.status, 0, r.all);
  const listen = h.read(`${U}/searxng.socket.d/listen.conf`);
  assert.match(listen, /FreeBind=true/);
  assert.match(listen, /ListenStream=192\.168\.10\.238:18731\nListenStream=100\.120\.193\.80:18731\n/);
  assert.match(h.read(`${U}/crawl4ai.socket.d/listen.conf`), /ListenStream=192\.168\.10\.238:11235/);
  assert.match(h.read(`${U}/searxng-proxy.service.d/idle.conf`), /ExecStart=\/usr\/lib\/systemd\/systemd-socket-proxyd 127\.0\.0\.1:18732\n$/);
  assert.equal(fs.readlinkSync(path.join(h.home, `${U}/searxng.socket`)), path.join(ROOT, "hosts/web/searxng.socket"));
  for (const f of [".config/searxng/settings.yml", ".config/crawl4ai/env"])
    assert.equal(fs.statSync(path.join(h.home, f)).mode & 0o777, 0o600, f);
  const token = h.read(".config/crawl4ai/env");
  h.run("hosts/web/install.sh", ["crawl4ai"]);
  assert.equal(h.read(".config/crawl4ai/env"), token, "an existing token is kept");
  assert.match(h.calls(), /systemctl --user enable searxng\.socket/);
  assert.doesNotMatch(h.calls(), /systemctl --user (enable|start) [a-z0-9]+(-proxy)?\.service/, "only sockets are enabled");
});

test("web: idle per service (never = no exit time, a span = that time); defaults again remove the drop-ins", () => {
  const h = host();
  assert.equal(h.run("hosts/web/install.sh", ["--crawl4ai-idle", "never", "searxng", "crawl4ai"], { SEARXNG_IDLE: "2h" }).status, 0);
  const c = h.read(`${U}/crawl4ai-proxy.service.d/idle.conf`);
  assert.match(c, /\[Service\]\nExecStart=\nExecStart=\/usr\/lib\/systemd\/systemd-socket-proxyd 127\.0\.0\.1:11236\n/);
  assert.match(h.read(`${U}/searxng-proxy.service.d/idle.conf`), /--exit-idle-time=2h 127\.0\.0\.1:18732\n/);
  assert.equal(h.read(`${U}/searxng.socket.d/listen.conf`), null, "no addresses = loopback only, from the unit");
  h.run("hosts/web/install.sh", ["--listen", "10.0.0.5", "searxng"]);
  assert.match(h.read(`${U}/searxng.socket.d/listen.conf`), /ListenStream=10\.0\.0\.5:18731/);
  assert.equal(h.run("hosts/web/install.sh", ["searxng", "crawl4ai"]).status, 0);
  for (const f of ["searxng-proxy.service.d/idle.conf", "crawl4ai-proxy.service.d/idle.conf", "searxng.socket.d/listen.conf"])
    assert.equal(h.read(`${U}/${f}`), null, f);
});

test("web: refuses all-interfaces, a bad idle value, unknown flags; nothing named = nothing installed", () => {
  const h = host();
  for (const [args, re] of [[["--listen", "0.0.0.0", "searxng"], /refusing to listen on 0\.0\.0\.0/],
                            [["--searxng-idle", "soon", "searxng"], /idle must be never or a time/],
                            [["--nope", "searxng"], /unknown argument/], [[], /hosts\/web\/install\.sh \[--config FILE\]/]]) {
    const r = h.run("hosts/web/install.sh", args);
    assert.equal(r.status, 2, args.join(" ")); assert.match(r.all, re);
  }
  assert.ok(!fs.existsSync(path.join(h.home, U)), "nothing written");
});

test("llm: links into place, the listen drop-in from --config, stale links of removed files pruned, 0.0.0.0 refused", () => {
  const h = host();
  fs.mkdirSync(path.join(h.home, "bin"), { recursive: true });
  fs.symlinkSync(path.join(ROOT, "hosts/llm/bin/claude-local"), path.join(h.home, "bin/claude-local"));
  fs.symlinkSync("/usr/bin/env", path.join(h.home, "bin/other"));
  const r = h.run("hosts/llm/install.sh", ["--config", DESKTOP]);
  assert.equal(r.status, 0, r.all);
  assert.equal(fs.readlinkSync(path.join(h.home, "bin/llm-serve.sh")), path.join(ROOT, "hosts/llm/bin/llm-serve.sh"));
  assert.equal(fs.readlinkSync(path.join(h.home, "models/llm-helpers/sched_proxy.py")), path.join(ROOT, "hosts/llm/helpers/sched_proxy.py"));
  assert.ok(!fs.existsSync(path.join(h.home, "bin/claude-local")) && !fs.lstatSync(path.join(h.home, "bin/claude-local"), { throwIfNoEntry: false }));
  assert.ok(fs.lstatSync(path.join(h.home, "bin/other")).isSymbolicLink(), "links elsewhere are left alone");
  assert.match(h.read(`${U}/llm-serve@.service.d/listen.conf`), /Environment="LLM_LISTEN=192\.168\.10\.238 100\.120\.193\.80"/);
  assert.equal(h.run("hosts/llm/install.sh", ["--listen", "127.0.0.1"]).status, 0);
  assert.equal(h.read(`${U}/llm-serve@.service.d/listen.conf`), null, "loopback = the script's default");
  const bad = h.run("hosts/llm/install.sh", [], { LLM_LISTEN: "0.0.0.0" });
  assert.equal(bad.status, 2); assert.match(bad.all, /refusing to listen on 0\.0\.0\.0/);
  assert.doesNotMatch(h.calls(), /systemctl --user (start|restart|enable)/, "the server is never started");
});

test("llm-serve.sh refuses to listen on all interfaces before touching podman", () => {
  const h = host();
  const r = h.run("hosts/llm/bin/llm-serve.sh", ["swift-128k"], { LLM_LISTEN: "192.168.1.5 0.0.0.0" });
  assert.equal(r.status, 2); assert.match(r.all, /refusing to listen on 0\.0\.0\.0/);
  assert.throws(() => h.calls(), "no podman call");
});
