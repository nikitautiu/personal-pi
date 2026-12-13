// usage: HOME=<fake> node run.mjs <cases.json>  — loads pi-guard with a mock pi, runs tool_call cases
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// jiti from the active pi release (PI_INSTALL=<.../node_modules> overrides); HOME may be a fake one, so ask the real one
const realHome = os.userInfo().homedir;
const piInstall = path.join(realHome, ".pi/agent/install");
const NM = process.env.PI_INSTALL ??
  path.join(piInstall, "releases", fs.readFileSync(path.join(piInstall, "current-version"), "utf8").trim(), "node_modules");
const { createJiti } = await import(path.join(NM, "jiti/lib/jiti.mjs"));
const S = new URL(".", import.meta.url).pathname;
const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false });
const ext = await jiti.import(S + "pi-guard/src/index.ts", { default: true });
const handlers = {}, log = [];
const pi = { on: (e, f) => (handlers[e] = f), registerCommand() {}, events: { emit() {} },
  appendEntry: (t, d) => log.push(d) };
ext(pi);
// LOCAL PATCH 0011 test: a parent's session_start publishes PI_GUARD_INHERIT (children skip it)
await handlers.session_start?.({}, { cwd: S + "proj", hasUI: false, sessionManager: { getSessionId: () => "test-parent" } });
const cases = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let fail = 0;
for (const c of cases) {
  let dialogs = 0;
  const ctx = { cwd: c.cwd ?? S + "proj", hasUI: !!c.ui, isProjectTrusted: () => !!c.trusted, signal: undefined,
    ui: { custom: async () => { dialogs++; return c.ui; }, editor: async (t, pre) => c.edit ?? pre,
          confirm: async () => false, notify() {} } };
  const r = await handlers.tool_call({ toolName: c.tool ?? "bash", input: c.input }, ctx);
  const got = r?.block ? r.reason.replace(/^\[Blocked by pi-guard: |\]$/g, "") : "ALLOW";
  const ok = got === c.want && (c.dialogs === undefined || c.dialogs === dialogs);
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${(c.tool ?? "bash").padEnd(17)} ${JSON.stringify(c.input).slice(0, 70).padEnd(70)} -> ${got}${c.dialogs !== undefined ? ` (dialogs ${dialogs})` : ""}`);
}
console.log(`log entries: ${log.length}; last: ${JSON.stringify(log.at(-1) ?? {})}`);
console.log(fail ? `${fail} FAILED` : "all passed");
process.exit(fail ? 1 : 0);
