// opencode-quota-harness: on an opencode-go session, the footer shows API used rolling/weekly/monthly percentages
// from OpenCode Go's usage endpoint, authenticated with the provider credential pi resolves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../harness.mjs";

const MODEL = { provider: "opencode-go", id: "deepseek-v4.1-flash", contextWindow: 409600,
  baseUrl: "https://opencode.ai/inference/go/v1" };
const KEY = "test-not-a-real-key";
const USAGE = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-12-29T17:00:00.000Z" },
    weekly: { status: "ok", percent: 50, resetsAt: "2027-01-04T00:00:00.000Z" },
    monthly: { status: "ok", percent: 40, resetsAt: "2027-01-01T00:00:00.000Z" },
  },
};

function authHeader(headers) {
  if (!headers) return undefined;
  if (typeof headers.get === "function") return headers.get("authorization");
  const pair = Object.entries(headers).find(([k]) => k.toLowerCase() === "authorization");
  return pair?.[1];
}

test("opencode-go session_start shows API used rolling/weekly/monthly percentages in the footer", async () => {
  const h = await load(["opencode-quota-harness"]);
  const authCalls = [], fetches = [], statuses = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    fetches.push({ url: String(url), method: opts.method, auth: authHeader(opts.headers) });
    return { ok: true, status: 200, json: async () => USAGE };
  };
  let ctx;
  try {
    ctx = h.ctx({
      hasUI: true,
      model: MODEL,
      modelRegistry: {
        getProviderAuth: async (provider) => {
          authCalls.push(provider);
          return { auth: { apiKey: KEY }, source: "test" };
        },
      },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, ctx);

    assert.deepEqual(authCalls, ["opencode-go"], "credential resolved through modelRegistry.getProviderAuth");
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0].url, "https://opencode.ai/inference/go/v1/usage");
    assert.equal(fetches[0].method ?? "GET", "GET");
    assert.equal(fetches[0].auth, `Bearer ${KEY}`);

    const footer = statuses.map(([, v]) => v).filter((v) => typeof v === "string" && v).at(-1);
    assert.equal(typeof footer, "string", "setStatus called with the quota footer");
    assert.doesNotMatch(footer, /\n/, "footer is a single compact line");
    assert.ok(footer.length <= 80, `footer is compact (got ${footer.length} chars: ${JSON.stringify(footer)})`);
    assert.equal(footer, "5h 30% · wk 50% · mo 40%",
      "compact API-used-percentage footer structure without labels or normal countdowns");
    assert.doesNotMatch(footer, /left|used|Go|\(/i, "normal footer has no labels or reset countdown");
  } finally {
    globalThis.fetch = real;
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
  }
});

const TABBY = { provider: "tabby", id: "qwen3.8-27b", contextWindow: 131072, baseUrl: "http://127.0.0.1:1/v1" };

function usageWith(percents, now = Date.now()) {
  const [rolling, weekly, monthly] = percents;
  return {
    usage: {
      rolling: { status: "ok", percent: rolling, resetsAt: new Date(now + 4 * 3600_000).toISOString() },
      weekly: { status: "ok", percent: weekly, resetsAt: new Date(now + 3 * 86400_000).toISOString() },
      monthly: { status: "ok", percent: monthly, resetsAt: new Date(now + 12 * 86400_000).toISOString() },
    },
  };
}

function response(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

function lastStatus(statuses) {
  return statuses.at(-1)?.[1];
}

test("non-Go model clears the quota status and never resolves credentials or fetches", async () => {
  const h = await load(["opencode-quota-harness"]);
  const authCalls = [], fetches = [], statuses = [];
  const real = globalThis.fetch;
  let ctx;
  try {
    let nextUsage = USAGE;
    globalThis.fetch = async (url) => { fetches.push(String(url)); return response(nextUsage); };
    const modelRegistry = {
      getProviderAuth: async (provider) => { authCalls.push(provider); return { auth: { apiKey: KEY }, source: "test" }; },
    };
    const ui = { setStatus: (k, v) => statuses.push([k, v]), notify() {} };
    ctx = h.ctx({ hasUI: true, model: MODEL, modelRegistry, ui });
    await h.emit("session_start", {}, ctx);
    assert.equal(lastStatus(statuses), "5h 30% · wk 50% · mo 40%");

    const beforeAuth = authCalls.length, beforeFetch = fetches.length;
    const tabbyCtx = h.ctx({ hasUI: true, model: TABBY, modelRegistry, ui });
    await h.emit("model_select", { model: TABBY }, tabbyCtx);
    assert.equal(lastStatus(statuses), undefined, "status cleared on non-Go model");
    assert.equal(authCalls.length, beforeAuth, "non-Go does not resolve credentials");
    assert.equal(fetches.length, beforeFetch, "non-Go does not fetch");

    await h.emit("agent_settled", {}, tabbyCtx);
    assert.equal(fetches.length, beforeFetch, "non-Go run settle does not fetch");
    assert.equal(lastStatus(statuses), undefined);

    const freshH = await load(["opencode-quota-harness"]);
    const freshStatuses = [];
    const nonGoCtx = freshH.ctx({ hasUI: true, model: TABBY, modelRegistry, ui: { setStatus: (k, v) => freshStatuses.push([k, v]), notify() {} } });
    try {
      await freshH.emit("session_start", {}, nonGoCtx);
      assert.equal(lastStatus(freshStatuses), undefined, "non-Go session_start leaves status clear");
      assert.equal(authCalls.length, beforeAuth);
      assert.equal(fetches.length, beforeFetch);
    } finally {
      await freshH.emit("session_shutdown", {}, nonGoCtx);
    }
  } finally {
    globalThis.fetch = real;
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
  }
});

test("no UI or no credential skips network; missing credential shows concise unavailable state", async () => {
  const h = await load(["opencode-quota-harness"]);
  const real = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return response(USAGE); };
  let noUi, noCredCtx;
  try {
    const authCalls = [], statuses = [];
    const modelRegistry = { getProviderAuth: async (p) => { authCalls.push(p); return { auth: { apiKey: KEY } }; } };
    noUi = h.ctx({
      hasUI: false, model: MODEL, modelRegistry,
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, noUi);
    assert.equal(authCalls.length, 0, "no credentials resolved without UI");
    assert.equal(fetches, 0, "no network without UI");
    assert.equal(statuses.length, 0, "no status updates without UI");

    noCredCtx = h.ctx({
      hasUI: true, model: MODEL,
      modelRegistry: { getProviderAuth: async () => undefined },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, noCredCtx);
    assert.equal(fetches, 0, "no network without credential");
    const shown = lastStatus(statuses);
    assert.equal(typeof shown, "string");
    assert.match(shown, /unavailable/i, "concise unavailable state");
    assert.ok(shown.length <= 80);
    assert.ok(h.logsOf("opencode-quota-harness", "skip").some((l) => l.why === "no-credential"));
  } finally {
    globalThis.fetch = real;
    await h.emit("session_shutdown", {}, noCredCtx ?? noUi ?? h.ctx());
  }
});

test("invalid schema and HTTP errors show concise unavailable state and never expose key or response body", async () => {
  const h = await load(["opencode-quota-harness"]);
  const real = globalThis.fetch;
  const SECRET_BODY = "BODY_SECRET_MARKER_123";
  let ctx;
  try {
    const statuses = [];
    const valid = () => JSON.parse(JSON.stringify(usageWith([30, 50, 40])));
    const noMonthly = valid(); delete noMonthly.usage.monthly;
    const badPercent = valid(); badPercent.usage.rolling.percent = "30";
    const overPercent = valid(); overPercent.usage.weekly.percent = 101;
    const badStatus = valid(); badStatus.usage.monthly.status = 7;
    const badReset = valid(); badReset.usage.rolling.resetsAt = "not-a-date";
    const badResetType = valid(); badResetType.usage.weekly.resetsAt = 123;
    const malformed = [noMonthly, badPercent, overPercent, badStatus, badReset, badResetType];
    let mode = "bad-schema", index = 0;
    globalThis.fetch = async () => {
      if (mode === "bad-schema") {
        return response({ ...malformed[index++], note: SECRET_BODY });
      }
      return { ok: false, status: 500, json: async () => ({ error: SECRET_BODY }), text: async () => SECRET_BODY };
    };
    ctx = h.ctx({
      hasUI: true, model: MODEL,
      modelRegistry: { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, ctx);
    let shown = lastStatus(statuses);
    assert.match(shown, /unavailable/i);
    assert.ok(shown.length <= 80);

    while (index < malformed.length) {
      await h.emit("agent_settled", {}, ctx);
      shown = lastStatus(statuses);
      assert.match(shown, /unavailable/i, `malformed response ${index} rejected`);
    }

    mode = "http-error";
    await h.emit("agent_settled", {}, ctx);
    shown = lastStatus(statuses);
    assert.match(shown, /unavailable/i);

    assert.ok(h.logsOf("opencode-quota-harness", "error").length >= malformed.length + 1);
    const audit = JSON.stringify({ statuses, logs: h.entries, notes: h.notes });
    assert.doesNotMatch(audit, new RegExp(SECRET_BODY), "response body never exposed");
    assert.doesNotMatch(audit, new RegExp(KEY), "api key never exposed");
  } finally {
    globalThis.fetch = real;
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
  }
});

test("transient error keeps last good footer marked stale; next success replaces it fresh", async () => {
  const h = await load(["opencode-quota-harness"]);
  const real = globalThis.fetch;
  const statuses = [];
  let mode = "ok1";
  let ctx;
  try {
    globalThis.fetch = async () => {
      if (mode === "ok1") return response(usageWith([30, 50, 40]));
      if (mode === "fail") throw new Error("network unavailable");
      return response(usageWith([20, 30, 40]));
    };
    ctx = h.ctx({
      hasUI: true, model: MODEL,
      modelRegistry: { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, ctx);
    assert.equal(lastStatus(statuses), "5h 30% · wk 50% · mo 40%");
    assert.doesNotMatch(lastStatus(statuses), /stale/i);

    mode = "fail";
    await h.emit("agent_settled", {}, ctx);
    const stale = lastStatus(statuses);
    assert.equal(stale, "5h 30% · wk 50% · mo 40% · stale", "last good used percentages retained with stale marker");
    assert.doesNotMatch(stale, /unavailable/i);
    assert.ok(stale.length <= 80);

    mode = "ok2";
    await h.emit("agent_settled", {}, ctx);
    const fresh = lastStatus(statuses);
    assert.equal(fresh, "5h 20% · wk 30% · mo 40%");
    assert.doesNotMatch(fresh, /stale/i);
  } finally {
    globalThis.fetch = real;
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
  }
});

async function until(fn, label = "condition") {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function fakeIntervals() {
  const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
  let nextId = 1;
  const map = new Map();
  globalThis.setInterval = (fn, ms) => {
    const id = nextId++;
    map.set(id, { fn, ms, cleared: false });
    return id;
  };
  globalThis.clearInterval = (id) => {
    const rec = map.get(id);
    if (rec) rec.cleared = true;
  };
  return {
    active: () => [...map.values()].filter((x) => !x.cleared),
    activeMs: (ms) => [...map.values()].filter((x) => !x.cleared && x.ms === ms).length,
    async fire(ms) {
      const active = [...map.values()].filter((x) => !x.cleared && x.ms === ms);
      for (const rec of active) {
        const r = rec.fn();
        if (r && typeof r.then === "function") await r;
      }
    },
    restore() {
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
    },
  };
}

test("timers: minute countdown updates locally, 5-minute refresh fetches, shutdown clears timers", async () => {
  const base = Date.UTC(2026, 11, 29, 12, 0, 0);
  const realDateNow = Date.now, realFetch = globalThis.fetch;
  let elapsed = 0;
  const timers = fakeIntervals();
  const h = await load(["opencode-quota-harness"]);
  const fetches = [], authCalls = [], statuses = [];
  let ctx;
  const initial = usageWith([30, 50, 40], base);
  initial.usage.rolling.status = "rate-limited";
  let responses = [initial, usageWith([10, 20, 30], base)];
  globalThis.fetch = async (url, opts = {}) => {
    fetches.push({ url: String(url), auth: authHeader(opts.headers) });
    return response(responses.length > 1 ? responses.shift() : responses[0]);
  };
  Date.now = () => base + elapsed;
  try {
    ctx = h.ctx({
      hasUI: true, model: MODEL,
      modelRegistry: { getProviderAuth: async (p) => { authCalls.push(p); return { auth: { apiKey: KEY } }; } },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, ctx);
    assert.equal(fetches.length, 1);
    assert.equal(authCalls.length, 1);
    assert.equal(timers.activeMs(300_000), 1, "one 5-minute refresh timer");
    assert.equal(timers.activeMs(60_000), 1, "one 1-minute tick timer");
    const first = lastStatus(statuses);
    assert.equal(first, "5h LIMIT 4h · wk 50% · mo 40%", "limited window shows countdown; normal windows compact");

    elapsed += 60_000;
    await timers.fire(60_000);
    await until(() => lastStatus(statuses) !== first, "minute tick re-renders footer");
    const ticked = lastStatus(statuses);
    assert.equal(fetches.length, 1, "minute tick does not fetch");
    assert.equal(ticked, "5h LIMIT 3h59m · wk 50% · mo 40%",
      "limited countdown decreases locally by one minute; normal windows unchanged");

    await timers.fire(300_000);
    await until(() => fetches.length === 2 && lastStatus(statuses) === "5h 10% · wk 20% · mo 30%", "5-minute remote refresh");
    assert.equal(authCalls.length, 2, "refresh resolves credential again");
    assert.equal(timers.activeMs(300_000), 1, "no duplicate refresh timers");
    assert.equal(timers.activeMs(60_000), 1, "no duplicate tick timers");

    await h.emit("session_shutdown", {}, ctx);
    assert.equal(timers.active().length, 0, "all timers cleared on shutdown");
  } finally {
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
    timers.restore();
    Date.now = realDateNow;
    globalThis.fetch = realFetch;
  }
});

test("model_select fetches fresh quota; an in-flight response from the previous Go model is ignored without overlapping", async () => {
  const h = await load(["opencode-quota-harness"]);
  const realFetch = globalThis.fetch;
  const fetches = [], deferred = [], statuses = [];
  let activeFetch = 0, maxActiveFetch = 0;
  globalThis.fetch = (url, opts = {}) => {
    fetches.push({ url: String(url), auth: authHeader(opts.headers) });
    activeFetch++;
    maxActiveFetch = Math.max(maxActiveFetch, activeFetch);
    return new Promise((resolve, reject) => {
      deferred.push({
        resolve: (body) => { activeFetch--; resolve(response(body)); },
        reject: (err) => { activeFetch--; reject(err); },
      });
    });
  };
  const modelRegistry = { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) };
  const ui = { setStatus: (k, v) => statuses.push([k, v]), notify() {} };
  const ctxA = h.ctx({ hasUI: true, model: MODEL, modelRegistry, ui });
  const modelB = { ...MODEL, id: "glm-5.4" };
  const ctxB = h.ctx({ hasUI: true, model: modelB, modelRegistry, ui });
  try {
    const startP = h.emit("session_start", {}, ctxA);
    await until(() => fetches.length === 1, "initial fetch");
    const switchP = h.emit("model_select", { model: modelB }, ctxB);
    await Promise.resolve();
    assert.equal(fetches.length, 1, "no second concurrent fetch while first is in flight");

    deferred[0].resolve(usageWith([30, 50, 40]));
    await until(() => fetches.length === 2, "queued refresh after old fetch settles");
    assert.equal(maxActiveFetch, 1, "fetches never overlap");
    assert.ok(!statuses.some(([, v]) => typeof v === "string" && v === "5h 30% · wk 50% · mo 40%"),
      "stale response from the previous model is not rendered");

    deferred[1].resolve(usageWith([20, 30, 40]));
    await startP;
    await switchP;
    await until(() => lastStatus(statuses) === "5h 20% · wk 30% · mo 40%", "fresh footer for new model");

    const modelC = { ...MODEL, id: "deepseek-v4.1-flash-fast" };
    const ctxC = h.ctx({ hasUI: true, model: modelC, modelRegistry, ui });
    const switchC = h.emit("model_select", { model: modelC }, ctxC);
    await until(() => fetches.length === 3, "model_select fetch");
    deferred[2].resolve(usageWith([0, 0, 0]));
    await switchC;
    await until(() => lastStatus(statuses) === "5h 0% · wk 0% · mo 0%", "model_select updates footer");
    assert.equal(maxActiveFetch, 1);
  } finally {
    globalThis.fetch = realFetch;
    await h.emit("session_shutdown", {}, ctxB);
  }
});

test("switching to non-Go while a fetch is in flight clears status and ignores the late response", async () => {
  const h = await load(["opencode-quota-harness"]);
  const realFetch = globalThis.fetch;
  const statuses = [], fetches = [];
  let release;
  globalThis.fetch = (url) => {
    fetches.push(String(url));
    return new Promise((resolve) => { release = () => resolve(response(usageWith([30, 50, 40]))); });
  };
  const modelRegistry = { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) };
  const ui = { setStatus: (k, v) => statuses.push([k, v]), notify() {} };
  const ctxGo = h.ctx({ hasUI: true, model: MODEL, modelRegistry, ui });
  const ctxTabby = h.ctx({ hasUI: true, model: TABBY, modelRegistry, ui });
  try {
    const startP = h.emit("session_start", {}, ctxGo);
    await until(() => fetches.length === 1, "initial fetch");
    await h.emit("model_select", { model: TABBY }, ctxTabby);
    assert.equal(lastStatus(statuses), undefined, "status cleared on switch to non-Go");

    release();
    await startP;
    await until(() => fetches.length === 1);
    await new Promise((r) => setImmediate(r));
    assert.equal(lastStatus(statuses), undefined, "late Go response ignored after switching away");
  } finally {
    globalThis.fetch = realFetch;
    await h.emit("session_shutdown", {}, ctxTabby);
  }
});


test("agent_settled queues a post-run refresh while a fetch is in flight", async () => {
  const h = await load(["opencode-quota-harness"]);
  const realFetch = globalThis.fetch;
  const fetches = [], deferred = [], statuses = [];
  let active = 0, maxActive = 0;
  globalThis.fetch = (url, opts = {}) => {
    fetches.push(String(url));
    active++;
    maxActive = Math.max(maxActive, active);
    return new Promise((resolve, reject) => {
      deferred.push({
        resolve: (body) => { active--; resolve(response(body)); },
        reject: (err) => { active--; reject(err); },
      });
    });
  };
  const modelRegistry = { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) };
  const ctx = h.ctx({
    hasUI: true, model: MODEL, modelRegistry,
    ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
  });
  try {
    const startP = h.emit("session_start", {}, ctx);
    await until(() => fetches.length === 1, "initial fetch");
    const settledP = h.emit("agent_settled", {}, ctx);
    await new Promise((r) => setImmediate(r));
    assert.equal(fetches.length, 1, "agent_settled does not overlap an in-flight fetch");

    deferred[0].resolve(usageWith([30, 50, 40]));
    await until(() => fetches.length === 2, "queued post-run refresh starts after the in-flight fetch");
    assert.equal(maxActive, 1, "fetches never overlap");
    deferred[1].resolve(usageWith([60, 70, 80]));
    await startP;
    await settledP;
    await until(() => lastStatus(statuses) === "5h 60% · wk 70% · mo 80%",
      "post-run refresh result rendered compactly");
    assert.equal(fetches.length, 2);
  } finally {
    globalThis.fetch = realFetch;
    await h.emit("session_shutdown", {}, ctx);
  }
});

test("shutdown mid-flight: new session serializes behind old request and keeps its queued refresh", async () => {
  const h = await load(["opencode-quota-harness"]);
  const realFetch = globalThis.fetch;
  const fetches = [], deferred = [], statusesA = [], statusesB1 = [], statusesB2 = [];
  let active = 0, maxActive = 0;
  globalThis.fetch = (url) => {
    fetches.push(String(url));
    active++;
    maxActive = Math.max(maxActive, active);
    return new Promise((resolve, reject) => {
      deferred.push({
        resolve: (body) => { active--; resolve(response(body)); },
        reject: (err) => { active--; reject(err); },
      });
    });
  };
  const modelRegistry = { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) };
  const modelB1 = { ...MODEL, id: "glm-5.4" };
  const modelB2 = { ...MODEL, id: "kimi-k3.1-pro" };
  const ui = (statuses) => ({ setStatus: (k, v) => statuses.push([k, v]), notify() {} });
  const ctxA = h.ctx({ hasUI: true, model: MODEL, modelRegistry, ui: ui(statusesA) });
  const ctxB1 = h.ctx({ hasUI: true, model: modelB1, modelRegistry, ui: ui(statusesB1) });
  const ctxB2 = h.ctx({ hasUI: true, model: modelB2, modelRegistry, ui: ui(statusesB2) });
  try {
    const startA = h.emit("session_start", {}, ctxA);
    await until(() => fetches.length === 1, "session A fetch");
    await h.emit("session_shutdown", {}, ctxA);

    const startB = h.emit("session_start", {}, ctxB1);
    await new Promise((r) => setImmediate(r));
    assert.equal(fetches.length, 1, "new session does not overlap the previous in-flight request");

    const switchB = h.emit("model_select", { model: modelB2 }, ctxB2);
    await new Promise((r) => setImmediate(r));
    assert.equal(fetches.length, 1, "new session refresh stays queued behind the old request");

    deferred[0].resolve(usageWith([30, 50, 40]));
    await until(() => fetches.length === 2, "queued new refresh starts after old request settles");
    assert.equal(maxActive, 1, "requests never overlap across sessions");
    const oldShown = statusesA.concat(statusesB1).some(([, v]) =>
      typeof v === "string" && v === "5h 30% · wk 50% · mo 40%");
    assert.equal(oldShown, false, "old session response is not rendered");

    deferred[1].resolve(usageWith([20, 30, 40]));
    await startA;
    await startB;
    await switchB;
    await until(() => lastStatus(statusesB2) === "5h 20% · wk 30% · mo 40%",
      "new session queued refresh rendered compactly");
    assert.equal(statusesB1.length, 0, "superseded new-session refresh queue not rendered on old new-session ctx");
  } finally {
    globalThis.fetch = realFetch;
    await h.emit("session_shutdown", {}, ctxB2);
  }
});

test("rate-limited status or 100% used renders LIMIT with countdown; null resetsAt is absent", async () => {
  const h = await load(["opencode-quota-harness"]);
  const realFetch = globalThis.fetch, realNow = Date.now;
  const base = Date.UTC(2026, 11, 29, 12, 0, 0);
  Date.now = () => base;
  const statuses = [];
  let ctx;
  globalThis.fetch = async () => response({
    usage: {
      rolling: { status: "rate-limited", percent: 20, resetsAt: new Date(base + 2 * 3600_000 + 45 * 60_000).toISOString() },
      weekly: { status: "ok", percent: 100, resetsAt: new Date(base + 5 * 86400_000 + 14 * 3600_000).toISOString() },
      monthly: { status: "ok", percent: 40, resetsAt: null },
    },
  });
  try {
    ctx = h.ctx({
      hasUI: true, model: MODEL,
      modelRegistry: { getProviderAuth: async () => ({ auth: { apiKey: KEY } }) },
      ui: { setStatus: (k, v) => statuses.push([k, v]), notify() {} },
    });
    await h.emit("session_start", {}, ctx);
    const footer = String(lastStatus(statuses));
    assert.ok(footer.length <= 80, `footer is compact (${footer.length} chars: ${JSON.stringify(footer)})`);
    assert.equal(footer, "5h LIMIT 2h45m · wk LIMIT 5d14h · mo 40%",
      "limited windows keep LIMIT countdown; normal window shows API used percent without null countdown");
    assert.doesNotMatch(footer, /20\s*%|left|\/ /, "rate-limited status overrides used percent; no left label");
  } finally {
    Date.now = realNow;
    globalThis.fetch = realFetch;
    await h.emit("session_shutdown", {}, ctx ?? h.ctx());
  }
});
