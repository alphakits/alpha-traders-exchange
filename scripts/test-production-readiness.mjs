import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setImmediate } from "node:timers/promises";
import { probe, startReadiness, certificateState } from "./production-readiness.cjs";

test("startup reads only the local no-credential health route and rejects incomplete checks", async (t) => {
  const valid = '{"status":"ok","checks":{"database":"ok"}}';
  let reply;
  const calls = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers.host, req.headers["x-forwarded-proto"], req.headers.authorization, req.headers.cookie]);
    if (reply) {
      res.writeHead(reply[0], {Location:"http://localhost/unexpected"});
      res.end(reply[1]);
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const check = (timeout) => probe("www.example.org", server.address().port, timeout);
  for (const [status, body, expected] of [
    [200,valid,true], [200,'{"status":"ok"}',false], [200,'<html>',false],
    [503,valid,false], [302,valid,false], [200,valid+" ".repeat(5000),false],
    [503,'{"status":"degraded","checks":{"screening":"unavailable"}}',false],
    [200,'{"status":"ok","checks":{"database":"error"}}',false],
  ]) {
    reply = [status,body];
    assert.equal(await check(),expected);
  }
  assert.equal(calls.length,8);
  for (const call of calls) assert.deepEqual(call,["GET","/api/health","www.example.org","https",undefined,undefined]);
  reply = null;
  assert.equal(await check(60),false);
});

test("only promotes after a good check, does not kill a warm instance on dependency outage, and stops cleanly", async () => {
  const results = [new Error(),false,true,false,false,true];
  let next, delay;
  const state = startReadiness("example.org",async () => {
    const value = results.shift();
    if (value instanceof Error) throw value;
    return value;
  }, (fn, ms) => { next=fn; delay=ms; return {unref(){}}; });
  assert.equal(state.ready(),false);
  await setImmediate();
  assert.equal(delay,5000);
  await next(); assert.equal(state.ready(),false);
  await next(); assert.equal(state.ready(),true); assert.equal(delay,300000);
  await next(); assert.equal(state.ready(),true); assert.equal(delay,5000);
  await next(); assert.equal(state.ready(),true); assert.equal(delay,30000);
  await next(); assert.equal(state.ready(),true);
  state.stop(); assert.equal(state.ready(),false);
});

test("confirms outages once, rewrites only documents and resumes the same warm service", async () => {
  const results = [true, true, false, true];
  const scheduled = [];
  const gate = startReadiness("example.org", async () => results.shift(), (fn, ms) => {
    scheduled.push({fn, ms});
    return {unref(){}};
  });
  const request = {method:"GET", url:"/ar/trade-room/fixture?state=private", headers:{accept:"text/html"}};
  await setImmediate();
  gate.databaseFailed();
  gate.databaseFailed();
  assert.deepEqual(scheduled.map(item => item.ms), [300000, 5000]);
  assert.equal(gate.maintenanceTarget(request), null);
  await scheduled.at(-1).fn();
  assert.equal(gate.maintenanceTarget(request), null);
  gate.databaseFailed();
  await scheduled.at(-1).fn();
  assert.equal(gate.ready(), true);
  assert.equal(gate.maintenanceTarget(request), "/maintenance?lang=ar");
  assert.equal(gate.maintenanceTarget({...request, url:"/he/start"}), "/maintenance?lang=he");
  assert.equal(gate.maintenanceTarget({...request, url:"/en/login"}), "/maintenance?lang=en");
  assert.equal(gate.maintenanceTarget({...request, url:"/"}), "/maintenance");
  for (const change of [{method:"POST"}, {method:"PATCH"}, {headers:{accept:"application/json"}},
    {headers:{accept:"text/html",rsc:"1"}}, {url:"/api/health"}, {url:"/api/auth/me"},
    {url:"/api/cron/trade-action-reminders"}, {url:"/offline"}, {url:"/_next/static/app.js"}]) {
    assert.equal(gate.maintenanceTarget({...request, ...change}), null);
  }
  await scheduled.at(-1).fn();
  assert.equal(gate.maintenanceTarget(request), null);
  assert.equal(scheduled.at(-1).ms, 300000);
  gate.stop();
});

test("certificate warning starts two weeks before expiry and rejects invalid timestamps", () => {
  const now=Date.parse("2026-12-01T12:00:00Z");
  assert.equal(certificateState("bad",now),"invalid");
  assert.equal(certificateState("2026-12-01T12:00:00Z",now),"invalid");
  assert.equal(certificateState("2026-12-15T12:00:00Z",now),"expires_soon");
  assert.equal(certificateState("2026-12-16T12:00:00Z",now),"healthy");
});
