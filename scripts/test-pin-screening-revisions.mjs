import test from "node:test";
import assert from "node:assert/strict";
import { collectPins } from "./pin-screening-revisions.mjs";

const sha = "a".repeat(40);
const row = (date, id = sha) => ({ sha: id, commit: { committer: { date: new Date(date).toISOString() } } });

test("collects only two public revision identifiers and original timestamps", async () => {
  const seen = [];
  const date = Date.now() - 3_600_000;
  const pins = await collectPins(async (url, opts) => {
    seen.push(url);
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    assert.deepEqual(Object.keys(opts.headers), ["User-Agent"]);
    return Response.json([{ ...row(date), ignored: "must not be copied" }]);
  });
  assert.deepEqual(seen.sort(), [
    "https://api.github.com/repos/X4BNet/lists_vpn/commits?path=output%2Fvpn&per_page=1",
    "https://api.github.com/repos/fschaefer/tor-exits/commits?path=meta.json&per_page=1",
  ]);
  assert.deepEqual(Object.keys(pins).sort(), ["X4BNet/lists_vpn", "fschaefer/tor-exits"]);
  for (const pin of Object.values(pins)) {
    assert.ok(pin.checkedAt >= date && pin.checkedAt <= Date.now());
    assert.deepEqual(pin, { sha, date, checkedAt: pin.checkedAt });
  }
});

for (const [reason, bad] of Object.entries({
  offline: () => { throw Error("offline"); },
  oversized: () => new Response(" ".repeat(65537) + JSON.stringify([row(Date.now() - 1000)])),
  unavailable: () => new Response(null, { status: 503 }),
  malformed: () => Response.json([row(Date.now() - 1000, "main")]),
  old: () => Response.json([row(Date.now() - 86_401_000)]),
  future: () => Response.json([row(Date.now() + 60_000)]),
  empty: () => Response.json([]),
  duplicate: () => Response.json([row(Date.now()), row(Date.now())]),
})) {
  test("leaves pins empty if one source is " + reason, async () => {
    const pins = await collectPins(async url => url.includes("fschaefer") ? bad() : Response.json([row(Date.now() - 1000)]));
    assert.deepEqual(pins, {});
  });
}
