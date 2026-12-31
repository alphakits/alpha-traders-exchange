import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import timers from "node:timers/promises";
import { hydratePublicMedia, hydratePublicStaticAssets, MEDIA_ASSETS, MEDIA_REVISION } from "./hydrate-public-media.mjs";

const payload = Buffer.from("verified immutable video test bytes");
const asset = { path: "files/course/example.mp4", bytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex") };
async function fixture(run) {
  const root = await mkdtemp(path.join(tmpdir(), "alpha-hydrate-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
const goodFetch = async (url, options) => {
  assert.equal(url, "https://media.githubusercontent.com/media/alphakits/alpha-traders-exchange/" + MEDIA_REVISION + "/public/" + asset.path);
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
  return new Response(payload, { status: 200, headers: { "content-length": String(payload.length) } });
};

test("media download is pinned, streamed, verified and reused without network", () => fixture(async root => {
  assert.deepEqual(await hydratePublicMedia({ root, assets: [asset], fetchImpl: goodFetch }), { revision: MEDIA_REVISION, verified: 1, downloaded: 1 });
  assert.deepEqual(await readFile(path.join(root, asset.path)), payload);
  assert.equal((await hydratePublicMedia({ root, assets: [asset], fetchImpl: () => { throw Error("Unexpected network"); } })).downloaded, 0);
}));
test("original exact LFS pointers can be hydrated", () => fixture(async root => {
  await mkdir(path.dirname(path.join(root, asset.path)), { recursive: true });
  await writeFile(path.join(root, asset.path), "version https://git-lfs.github.com/spec/v1\noid sha256:" + asset.sha256 + "\nsize " + asset.bytes + "\n");
  assert.equal((await hydratePublicMedia({ root, assets: [asset], fetchImpl: goodFetch })).downloaded, 1);
}));
test("corrupt existing media and incorrect LFS pointers are rejected", () => fixture(async root => {
  await mkdir(path.dirname(path.join(root, asset.path)), { recursive: true });
  await writeFile(path.join(root, asset.path), Buffer.alloc(asset.bytes));
  await assert.rejects(hydratePublicMedia({ root, assets: [asset], fetchImpl: goodFetch }), /Existing media checksum mismatch/);
  await writeFile(path.join(root, asset.path), "version https://git-lfs.github.com/spec/v1\noid sha256:" + "0".repeat(64) + "\nsize " + asset.bytes + "\n");
  await assert.rejects(hydratePublicMedia({ root, assets: [asset], fetchImpl: goodFetch }), /Unexpected existing media bytes/);
}));
for (const [name, response, pattern] of [
  ["http failure", () => new Response("not found", { status: 404 }), /Media download failed/],
  ["wrong declared length", () => new Response(payload, { headers: { "content-length": "1" } }), /content length mismatch/],
  ["truncated bytes", () => new Response(payload.subarray(0, -1)), /size mismatch/],
  ["extra bytes", () => new Response(Buffer.concat([payload, payload])), /exceeds expected size/],
  ["wrong checksum", () => new Response(Buffer.alloc(payload.length)), /checksum mismatch/],
  ["network failure", () => { throw new Error("download interrupted"); }, /download interrupted/],
]) {
  test("rejects " + name + " without final or temporary files", () => fixture(async root => {
    await assert.rejects(hydratePublicMedia({ root, assets: [asset], fetchImpl: response }), pattern);
    assert.deepEqual(await readdir(path.dirname(path.join(root, asset.path))), []);
  }));
}
test("rejects paths escaping the fixed public media directories", () => fixture(async root => {
  for (const badPath of ["../secret.mp4", "files/course/../escape.mp4", "/files/course/a.mp4", "files/course/a.mp4?x", "other/a.mp4"]) {
    await assert.rejects(hydratePublicMedia({ root, assets: [{ ...asset, path: badPath }], fetchImpl: goodFetch }), /Invalid media manifest/);
  }
}));
test("production manifest has six unique fixed hashes and expected byte total", () => {
  assert.equal(MEDIA_ASSETS.length, 6);
  assert.equal(new Set(MEDIA_ASSETS.map(item => item.path)).size, 6);
  assert.equal(MEDIA_ASSETS.reduce((sum, item) => sum + item.bytes, 0), 2009571882);
  for (const item of MEDIA_ASSETS) assert.match(item.sha256, /^[a-f0-9]{64}$/);
});


test("static assets use immutable raw URLs and the same size/checksum verification", () => fixture(async root => {
  const item = { ...asset, path: "images/brand/example.png" };
  let calls = 0;
  const staticFetch = async (url, options) => {
    calls++;
    assert.equal(url, "https://raw.githubusercontent.com/alphakits/alpha-traders-exchange/" + MEDIA_REVISION + "/public/" + item.path);
    assert.equal(options.redirect, "error");
    return new Response(payload);
  };
  assert.equal((await hydratePublicStaticAssets({ root, assets: [item], fetchImpl: staticFetch })).downloaded, 1);
  assert.deepEqual(await readFile(path.join(root, item.path)), payload);
  assert.equal((await hydratePublicStaticAssets({ root, assets: [item], fetchImpl: staticFetch })).downloaded, 0);
  assert.equal(calls, 1);
}));
test("static manifest rejects escape paths, duplicates and invalid checksums before any fetch", () => fixture(async root => {
  const failFetch = () => { throw Error("Unexpected network"); };
  for (const badPath of ["../secret", "/absolute", "images/../escape", "images\\escape", ".env", "images/x?token=1"]) {
    await assert.rejects(hydratePublicStaticAssets({ root, assets: [{ ...asset, path: badPath }], fetchImpl: failFetch }), /Invalid static asset/);
  }
  await assert.rejects(hydratePublicStaticAssets({ root, assets: [asset, asset], fetchImpl: failFetch }), /Invalid static asset/);
  await assert.rejects(hydratePublicStaticAssets({ root, assets: [{ ...asset, sha256: "invalid" }], fetchImpl: failFetch }), /Invalid static asset/);
}));
test("static download corruption fails closed and leaves no final payload", () => fixture(async root => {
  const item = { ...asset, path: "images/example.png" };
  await assert.rejects(hydratePublicStaticAssets({ root, assets: [item], fetchImpl: () => new Response(Buffer.alloc(payload.length)) }), /checksum mismatch/);
  assert.deepEqual(await readdir(path.dirname(path.join(root, item.path))), []);
}));

const staticItem = { ...asset, path: ".well-known/security.txt" };
test("static retries release error bodies, respect cooldowns and share the original deadline", t => fixture(async root => {
  const waits = t.mock.method(timers, "setTimeout", async () => {});
  const warnings = t.mock.method(console, "warn", () => {});
  const rejected = [
    new Response("upstream details", { status: 503, statusText: "upstream details" }),
    new Response("upstream details", { status: 429, headers: { "retry-after": "2" } }),
  ];
  const signals = [];
  const fetchImpl = async (url, options) => {
    assert.equal(url, `https://raw.githubusercontent.com/alphakits/alpha-traders-exchange/${MEDIA_REVISION}/public/${staticItem.path}`);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["accept-encoding"], "identity");
    if (signals.length) assert.ok(rejected[signals.length - 1].bodyUsed);
    signals.push(options.signal);
    return rejected[signals.length - 1] ?? new Response(payload);
  };
  assert.deepEqual(await hydratePublicStaticAssets({ root, assets: [staticItem], fetchImpl }), { revision: MEDIA_REVISION, verified: 1, downloaded: 1 });
  assert.deepEqual(await readFile(path.join(root, staticItem.path)), payload);
  assert.equal(signals.length, 3);
  assert.ok(signals[0] instanceof AbortSignal && signals.every(signal => signal === signals[0]));
  assert.deepEqual(waits.mock.calls.map(call => call.arguments[0]), [250, 2000]);
  assert.ok(waits.mock.calls.every(call => call.arguments[2].signal === signals[0]));
  const messages = warnings.mock.calls.map(call => call.arguments.join(" ")).join("\n");
  assert.match(messages, /HTTP 503/);
  assert.match(messages, /HTTP 429/);
  assert.doesNotMatch(messages, /upstream details|https:/);
}));

test("static retries stop on exhaustion, permanent responses or unsafe cooldowns", t => fixture(async root => {
  t.mock.method(timers, "setTimeout", async () => {});
  t.mock.method(console, "warn", () => {});
  for (const [status, retryAfter, expected] of [
    [502, null, 3], [408, null, 3], [504, null, 3], [404, null, 1], [403, null, 1], [302, null, 1], [206, null, 1],
    [429, "120", 1], [503, "invalid", 1], [503, "Wed, 01 Jan 2098 00:00:00 GMT", 1],
  ]) {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return new Response("upstream details", { status, statusText: "upstream details", headers: retryAfter ? { "retry-after": retryAfter } : {} });
    };
    await assert.rejects(hydratePublicStaticAssets({ root, assets: [staticItem], fetchImpl }), {
      message: `Media download failed: ${staticItem.path} (HTTP ${status})`,
    });
    assert.equal(calls, expected);
    assert.deepEqual(await readdir(path.join(root, ".well-known")), []);
  }
}));

test("an expired static download deadline prevents the next attempt", t => fixture(async root => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  t.mock.method(console, "warn", () => {});
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    deadline.abort();
    return new Response(null, { status: 503 });
  };
  await assert.rejects(hydratePublicStaticAssets({ root, assets: [staticItem], fetchImpl }), { name: "AbortError" });
  assert.equal(calls, 1);
  assert.deepEqual(await readdir(path.join(root, ".well-known")), []);
}));

test("a transient response cannot bypass verification or trigger retries of invalid bytes or transport errors", t => fixture(async root => {
  t.mock.method(timers, "setTimeout", async () => {});
  t.mock.method(console, "warn", () => {});
  for (const [next, pattern] of [
    [() => new Response(payload, { headers: { "content-length": "1" } }), /content length mismatch/],
    [() => new Response(payload.subarray(1)), /size mismatch/],
    [() => new Response(Buffer.alloc(payload.length)), /checksum mismatch/],
    [() => new Response(null), /Media download failed/],
    [() => { throw new Error("fetch failed"); }, /fetch failed/],
  ]) {
    let calls = 0;
    const fetchImpl = async () => ++calls === 1 ? new Response(null, { status: 503 }) : next();
    await assert.rejects(hydratePublicStaticAssets({ root, assets: [staticItem], fetchImpl }), pattern);
    assert.equal(calls, 2);
    assert.deepEqual(await readdir(path.join(root, ".well-known")), []);
  }
}));

test("media downloads remain single attempt even on a transient HTTP failure", () => fixture(async root => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response(null, { status: 503 }); };
  await assert.rejects(hydratePublicMedia({ root, assets: [asset], fetchImpl }), /Media download failed/);
  assert.equal(calls, 1);
  assert.deepEqual(await readdir(path.dirname(path.join(root, asset.path))), []);
}));
