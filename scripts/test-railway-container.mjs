import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const { resolveContainerOrigin, validateContainerRequest, containerCanonicalRedirect, isContainerHealthRequest } = require("./container-origin.cjs");
const Server = require("next/dist/server/next-server").default;
const { NextRequestAdapter } = require("next/dist/server/web/spec-extension/adapters/next-request");
const base = { NODE_ENV: "production", PORT: "8080", RAILWAY_PROJECT_ID: "project", RAILWAY_ENVIRONMENT_ID: "environment",
  RAILWAY_PUBLIC_DOMAIN: "restore-test.up.railway.app", ALPHA_DEPLOYMENT_ENV: "preview", ALPHA_TRUSTED_INGRESS: "railway-public",
  NEXT_PUBLIC_SITE_URL: "https://restore-test.up.railway.app" };
const expected = resolveContainerOrigin(base);
const request = (options = {}) => ({ method: "GET", url: "/en/login", headers: {
  host: expected.hostname, "x-forwarded-host": expected.hostname, "x-forwarded-proto": "https" }, ...options });

test("a Railway process cannot preload local synthetic network hooks", () => {
  const source = readFileSync(new URL("./usdt-request-offline-network.cjs", import.meta.url), "utf8");
  for (const key of ["RAILWAY_PROJECT_ID", "RAILWAY_ENVIRONMENT_ID"]) {
    assert.throws(() => vm.runInNewContext(source, { require, process: { env: {
      ALPHA_USDT_OFFLINE_PREVIEW: "1", [key]: "hosted" } } }), /isolated local preview/);
  }
});
test("Railway preview pins the exact configured public origin", () => {
  assert.equal(expected.origin, base.NEXT_PUBLIC_SITE_URL);
  assert.deepEqual(expected.ingressHostnames, [base.RAILWAY_PUBLIC_DOMAIN]);
  for (const origin of ["https://www.alphatraders.co.il", "http://restore-test.up.railway.app", "https://evil.com/path"]) {
    assert.throws(() => resolveContainerOrigin({ ...base, NEXT_PUBLIC_SITE_URL: origin }));
  }
});
for (const [key, value] of [["ALPHA_DEPLOYMENT_ENV", ""], ["ALPHA_DEPLOYMENT_ENV", "staging"], ["ALPHA_TRUSTED_INGRESS", ""],
  ["RAILWAY_ENVIRONMENT_ID", ""], ["VERCEL", "1"], ["VERCEL_ENV", "preview"], ["PORT", "80"],
  ["RAILWAY_PUBLIC_DOMAIN", "https://restore-test.up.railway.app"], ["RAILWAY_PUBLIC_DOMAIN", "a.up.railway.app,evil.com"],
  ["ALPHA_CONTAINER_PRODUCTION_ALIAS", "www.alphatraders.co.il"]]) {
  test("Railway rejects unsafe configuration " + key + "=" + value, () => assert.throws(() => resolveContainerOrigin({ ...base, [key]: value })));
}
test("Railway exact host and HTTPS validation preserves the CSRF boundary", () => {
  const req = request({ method: "POST", url: "/api/auth/login", headers: {
    host: expected.hostname, "x-forwarded-proto": "https", origin: expected.origin, "sec-fetch-site": "same-origin" } });
  assert.equal(validateContainerRequest(req, expected), null);
  Server.prototype.attachRequestMeta.call({ fetchHostname: expected.hostname, port: expected.port, nextConfig: { experimental: {} } }, req, { query: {} }, true);
  const adapted = NextRequestAdapter.fromNodeNextRequest(req, new AbortController().signal);
  assert.equal(adapted.nextUrl.origin, expected.origin);
  assert.equal(adapted.headers.get("origin"), expected.origin);
  assert.equal(adapted.headers.get("sec-fetch-site"), "same-origin");
  for (const headers of [{ host: "evil.com", "x-forwarded-proto": "https" },
    { host: expected.hostname, "x-forwarded-host": "evil.com", "x-forwarded-proto": "https" },
    { host: expected.hostname, "x-forwarded-proto": "http" }]) assert.ok(validateContainerRequest(request({ headers }), expected));
});
test("the special health host can reach only the exact GET or HEAD liveness probe", () => {
  for (const method of ["GET", "HEAD"]) assert.equal(isContainerHealthRequest(request({
    method, url: "/health/live", headers: { host: "healthcheck.railway.app" } }), expected), true);
  for (const url of ["/api/health", "/api/auth/login", "/health/live?x=1", "/health/live/", "//health/live"]) {
    const req = request({ url, headers: { host: "healthcheck.railway.app" } });
    assert.equal(isContainerHealthRequest(req, expected), false);
    assert.equal(validateContainerRequest(req, expected), 421);
  }
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) assert.equal(isContainerHealthRequest(request({
    method, url: "/health/live", headers: { host: "healthcheck.railway.app" } }), expected), false);
  assert.equal(isContainerHealthRequest(request({ url: "/health/live", headers: { host: "evil.com" } }), expected), false);
  assert.equal(isContainerHealthRequest(request({ url: "/health/live", rawHeaders: ["Host", expected.hostname, "Host", expected.hostname] }), expected), false);
});
test("production aliases redirect pages but never broaden API origins", () => {
  const prod = resolveContainerOrigin({ ...base, ALPHA_DEPLOYMENT_ENV: "production",
    NEXT_PUBLIC_SITE_URL: "https://www.alphatraders.co.il", ALPHA_CONTAINER_PRODUCTION_ALIAS: "alphatraders.co.il" });
  assert.equal(containerCanonicalRedirect(request(), prod), "https://www.alphatraders.co.il/en/login");
  assert.equal(containerCanonicalRedirect(request({ url: "/api/health" }), prod), null);
  assert.equal(validateContainerRequest(request({ headers: { host: "another.up.railway.app", "x-forwarded-proto": "https" } }), prod), 421);
});
async function startTestContainer(readiness) {
  const events = [];
  let handler;
  const nextHandler = req => { events.push(req.url); };
  const app = { prepare: async () => events.push("prepared"), getRequestHandler: () => nextHandler,
    close: async () => events.push("after-drained") };
  const server = { once() {}, listen(_port, _host, ready) { events.push("listening"); ready(); },
    close(done) { events.push("closed"); done(); }, closeIdleConnections() {} };
  const fakeProcess = { versions: { node: "24.22.1" }, env: base, chdir() {}, once() {}, exit() {}, exitCode: undefined };
  const originModule = { exports: {} };
  vm.runInNewContext(readFileSync(new URL("./container-origin.cjs", import.meta.url), "utf8"),
    { module: originModule, process: fakeProcess, URL });
  const loaded = { exports: {} };
  const mockedRequire = name => {
    if (name === "node:http") return { createServer(fn) { handler = fn; return server; } };
    if (name === "node:path") return require(name);
    if (name === "./container-origin.cjs" && readiness) return {
      ...originModule.exports, resolveContainerOrigin: () => ({ ...expected, privateWorkerIngress: true }),
    };
    if (name === "./production-readiness.cjs" && readiness) return {
      startReadiness: () => readiness, startCertificateWatch: () => () => {},
    };
    if (name === "./container-origin.cjs") return originModule.exports;
    if (name === "next") return () => app;
    if (name.endsWith("next.config.js")) return {};
    throw new Error("Unexpected runtime import: " + name);
  };
  vm.runInNewContext(readFileSync(new URL("./container-server.cjs", import.meta.url), "utf8"),
    { module: loaded, require: mockedRequire, __dirname: "/fixture/scripts", process: fakeProcess,
      console: { log() {}, error() {} }, setTimeout, clearTimeout });
  const running = await loaded.exports.startContainerServer();
  return { running, events, handler };
}

test("liveness bypasses Next and database handlers only after app preparation, then drains on stop", async () => {
  const { running, events, handler } = await startTestContainer();
  assert.deepEqual(events, ["prepared", "listening"]);
  let status, body;
  handler(request({ url: "/health/live", headers: { host: "healthcheck.railway.app" } }),
    { writeHead(value) { status = value; }, end(value) { body = value; } });
  assert.equal(status, 200); assert.deepEqual(JSON.parse(body), { status: "ok" });
  assert.deepEqual(events, ["prepared", "listening"]);
  await running.stop();
  assert.deepEqual(events, ["prepared", "listening", "closed", "after-drained"]);
});

test("only a database health failure advances the local check, then Next screens the temporary destination", async () => {
  const { startReadiness } = require("./production-readiness.cjs");
  let check, delay;
  const results = [true, false, true];
  const gate = startReadiness(expected.hostname, async () => results.shift(), (fn, ms) => {
    check = fn;
    delay = ms;
    return { unref() {} };
  });
  const { running, events, handler } = await startTestContainer(gate);
  try {
    function healthResponse(statusCode, withTiming) {
      let finish;
      handler(request({ url: "/api/health" }), {
        once(event, callback) { assert.equal(event, "finish"); finish = callback; },
        statusCode, hasHeader: name => withTiming && name === "X-Health-Route-Ms",
      });
      finish();
    }
    healthResponse(503, false);
    healthResponse(200, true);
    assert.equal(delay, 300_000);
    healthResponse(503, true);
    assert.equal(delay, 5_000);
    await check();
    const page = () => request({ url: "/ar/profile?tab=fixture", headers: { ...request().headers, accept: "text/html" } });
    handler(page(), {});
    assert.equal(events.at(-1), "/maintenance?lang=ar");
    await check();
    handler(page(), {});
    assert.equal(events.at(-1), "/ar/profile?tab=fixture");
  } finally { await running.stop(); }
});

test("Railway config selects the web image and a numeric graceful drain", () => {
  const config = JSON.parse(readFileSync(new URL("../railway.web.json", import.meta.url), "utf8"));
  assert.equal(config.build.dockerfilePath, "Dockerfile.railway");
  assert.equal(config.deploy.healthcheckPath, "/health/live");
  assert.equal(typeof config.deploy.drainingSeconds, "number");
  assert.ok(config.deploy.drainingSeconds >= 30);
  assert.equal(typeof config.deploy.overlapSeconds, "number");
  assert.equal(config.deploy.preDeployCommand, undefined);
  assert.equal(config.deploy.cronSchedule, undefined);
});
