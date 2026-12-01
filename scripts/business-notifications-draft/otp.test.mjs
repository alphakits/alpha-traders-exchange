import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createDraftOtpService, DRAFT_OTP_LIMITS, DRAFT_OTP_RECIPIENTS } from "./otp.mjs";

const BUYER = Object.freeze({ accountId: "AT-DEMO-1001", recipient: "test:buyer" });
const SELLER = Object.freeze({ accountId: "AT-DEMO-1002", recipient: "test:seller" });

function harness(codes = ["123456", "234567", "345678", "456789", "567890", "678901"]) {
  let timestamp = 1_800_000_000_000;
  let index = 0;
  const service = createDraftOtpService({ now: () => timestamp, randomCode: () => codes[index++ % codes.length] });
  return {
    service,
    advance: (milliseconds) => { timestamp += milliseconds; },
    get now() { return timestamp; },
  };
}

function verify(service, issued, fixture = BUYER, code = issued.demoCode) {
  return service.verify({ ...fixture, challengeId: issued.challengeId, code });
}

function assertOnlySimulation(result) {
  assert.equal(result.simulation, true);
  assert.equal(result.provider, "offline_mock");
  assert.equal(result.delivered, false);
  assert.equal(result.realPhoneVerified, false);
}

test("the fixed non-routable fixtures and safety limits cannot be changed", () => {
  assert.deepEqual(DRAFT_OTP_RECIPIENTS, [BUYER, SELLER]);
  assert.throws(() => { DRAFT_OTP_RECIPIENTS[0].recipient = "+972501234567"; }, TypeError);
  assert.throws(() => { DRAFT_OTP_LIMITS.maxFailedAttempts = 999; }, TypeError);
});

test("issue and verify are explicit simulations, with one-time challenge consumption", () => {
  const { service, now } = harness();
  const issued = service.issue(BUYER);
  assertOnlySimulation(issued);
  assert.equal(issued.status, "issued_for_simulation");
  assert.equal(issued.expiresAt, now + 5 * 60_000);
  assert.match(issued.demoCode, /^\d{6}$/);
  const accepted = verify(service, issued);
  assertOnlySimulation(accepted);
  assert.equal(accepted.status, "simulated_verified");
  assert.equal(accepted.simulationVerified, true);
  assert.equal("verified" in accepted, false);
  assert.equal(verify(service, issued).status, "already_used");
});

test("real numbers, production IDs, mismatched fixtures and malformed input are rejected", () => {
  const { service } = harness();
  for (const input of [
    { ...BUYER, recipient: "+972501234567" },
    { ...BUYER, recipient: "+40712345678" },
    { accountId: "AT-1001", recipient: "test:buyer" },
    { accountId: "AT-DEMO-1001", recipient: "test:seller" },
    { accountId: "AT-DEMO-1003", recipient: "test:buyer" },
    { accountId: "AT-DEMO-1001 ", recipient: "test:buyer" },
    { accountId: { toString: () => BUYER.accountId }, recipient: BUYER.recipient },
    null, undefined, "test:buyer", {},
  ]) {
    const issued = service.issue(input);
    const checked = service.verify(input);
    assert.equal(issued.status, "invalid_fixture");
    assert.equal(checked.status, "invalid_fixture");
    assertOnlySimulation(issued);
    assertOnlySimulation(checked);
    assert.equal("demoCode" in issued, false);
  }
});

test("resend cooldown is enforced at its exact boundary", () => {
  const { service, advance } = harness();
  service.issue(BUYER);
  assert.equal(service.issue(BUYER).retryAfterMs, 60_000);
  advance(59_999);
  assert.equal(service.issue(BUYER).status, "cooldown");
  assert.equal(service.issue(BUYER).retryAfterMs, 1);
  advance(1);
  assert.equal(service.issue(BUYER).status, "issued_for_simulation");
});

test("a resend supersedes the old challenge and old code", () => {
  const { service, advance } = harness();
  const first = service.issue(BUYER);
  advance(60_000);
  const second = service.issue(BUYER);
  assert.notEqual(first.challengeId, second.challengeId);
  assert.notEqual(first.demoCode, second.demoCode);
  assert.equal(verify(service, first).status, "superseded");
  assert.equal(verify(service, second, BUYER, first.demoCode).status, "invalid_code");
  assert.equal(verify(service, second).status, "simulated_verified");
});

test("codes expire at exactly five minutes", () => {
  const fresh = harness();
  const valid = fresh.service.issue(BUYER);
  fresh.advance(5 * 60_000 - 1);
  assert.equal(verify(fresh.service, valid).status, "simulated_verified");

  const expired = harness();
  const invalid = expired.service.issue(BUYER);
  expired.advance(5 * 60_000);
  assert.equal(verify(expired.service, invalid).status, "expired");
});

test("five wrong attempts lock verification and new requests, including the correct code", () => {
  const { service } = harness();
  const issued = service.issue(BUYER);
  for (let i = 1; i < 5; i += 1) {
    const failure = verify(service, issued, BUYER, "000000");
    assert.equal(failure.status, "invalid_code");
    assert.equal(failure.remainingAttempts, 5 - i);
  }
  const locked = verify(service, issued, BUYER, "000000");
  assert.equal(locked.status, "attempts_locked");
  assert.equal(locked.remainingAttempts, 0);
  assert.equal(locked.retryAfterMs, 15 * 60_000);
  assert.equal(verify(service, issued).status, "attempts_locked");
  assert.equal(service.issue(BUYER).status, "attempts_locked");
});

test("resending cannot reset the account/recipient wrong-attempt budget", () => {
  const { service, advance } = harness();
  const first = service.issue(BUYER);
  for (let i = 0; i < 3; i += 1) verify(service, first, BUYER, "000000");
  advance(60_000);
  const second = service.issue(BUYER);
  assert.equal(second.ok, true);
  assert.equal(verify(service, second, BUYER, "000000").remainingAttempts, 1);
  assert.equal(verify(service, second, BUYER, "000000").status, "attempts_locked");
});

test("lockout ends only after its full duration and the prior code stays expired", () => {
  const { service, advance } = harness();
  const first = service.issue(BUYER);
  for (let i = 0; i < 5; i += 1) verify(service, first, BUYER, "000000");
  advance(DRAFT_OTP_LIMITS.lockoutMs - 1);
  assert.equal(service.issue(BUYER).status, "attempts_locked");
  advance(1);
  assert.equal(verify(service, first).status, "expired");
  const next = service.issue(BUYER);
  assert.equal(next.ok, true);
  assert.equal(verify(service, next).status, "simulated_verified");
});

test("unknown and malformed challenge attempts also count toward the lockout", () => {
  const { service } = harness();
  service.issue(BUYER);
  for (let i = 0; i < 4; i += 1) {
    assert.equal(service.verify({ ...BUYER, challengeId: "not-a-challenge", code: "123456" }).status, "invalid_challenge");
  }
  assert.equal(service.verify({ ...BUYER, challengeId: null, code: "123456" }).status, "attempts_locked");
});

test("non-string, oversized and non-six-digit codes cannot pass or bypass attempt limits", () => {
  const { service } = harness();
  const issued = service.issue(BUYER);
  const invalidCodes = [123456, "1234567", "１２３４５６", "12345", "x".repeat(10_000)];
  for (const [index, code] of invalidCodes.entries()) {
    assert.equal(verify(service, issued, BUYER, code).status, index === 4 ? "attempts_locked" : "invalid_code");
  }
});

test("a challenge is bound to its account and recipient without locking the rightful account", () => {
  const { service } = harness();
  const buyerChallenge = service.issue(BUYER);
  const sellerChallenge = service.issue(SELLER);
  for (let i = 0; i < 5; i += 1) verify(service, buyerChallenge, SELLER);
  assert.equal(verify(service, sellerChallenge, SELLER).status, "attempts_locked");
  assert.equal(verify(service, buyerChallenge, BUYER).status, "simulated_verified");
});

test("new challenge IDs, successful checks and expiries do not bypass the hourly issue budget", () => {
  const { service, advance } = harness();
  for (let i = 0; i < 5; i += 1) {
    const issued = service.issue(BUYER);
    assert.equal(issued.ok, true);
    assert.equal(verify(service, issued).status, "simulated_verified");
    advance(60_000);
  }
  const blocked = service.issue(BUYER);
  assert.equal(blocked.status, "issue_rate_limited");
  assert.equal(blocked.retryAfterMs, 55 * 60_000);
  assert.equal(service.issue(SELLER).ok, true);
  advance(55 * 60_000 - 1);
  assert.equal(service.issue(BUYER).status, "issue_rate_limited");
  advance(1);
  assert.equal(service.issue(BUYER).ok, true);
});

test("a backwards clock cannot shorten a cooldown or unlock attempts", () => {
  const { service, advance } = harness();
  const issued = service.issue(BUYER);
  advance(-100_000);
  assert.equal(service.issue(BUYER).retryAfterMs, 60_000);
  for (let i = 0; i < 5; i += 1) verify(service, issued, BUYER, "000000");
  advance(-100_000);
  assert.equal(service.issue(BUYER).retryAfterMs, 15 * 60_000);
});

test("separate simulation instances cannot verify one another's challenges", () => {
  const first = harness();
  const second = harness();
  const issued = first.service.issue(BUYER);
  assert.equal(verify(second.service, issued).status, "invalid_challenge");
  assert.equal(verify(first.service, issued).status, "simulated_verified");
});

test("a repeated code generator fails closed without invalidating the existing challenge", () => {
  const { service, advance } = harness(["000000"]);
  const first = service.issue(BUYER);
  assert.equal(first.demoCode, "000000");
  advance(60_000);
  assert.equal(service.issue(BUYER).status, "generation_failed");
  assert.equal(verify(service, first).status, "simulated_verified");
});

test("malformed and throwing generators fail without publishing a challenge", () => {
  for (const randomCode of [() => "12345", () => 123456, () => { throw new Error("private generator details"); }]) {
    const service = createDraftOtpService({ randomCode });
    assert.equal(service.issue(BUYER).status, "generation_failed");
    assert.equal(JSON.stringify(service.getAudit()).includes("private generator"), false);
  }
});

test("default generation produces six digit random rehearsal codes", () => {
  const first = createDraftOtpService().issue(BUYER);
  const second = createDraftOtpService().issue(SELLER);
  assert.match(first.demoCode, /^\d{6}$/);
  assert.match(second.demoCode, /^\d{6}$/);
  assert.notEqual(first.challengeId, second.challengeId);
});

test("audit snapshots omit OTPs, recipients, challenge IDs and secret material", () => {
  const { service } = harness();
  const issued = service.issue(BUYER);
  verify(service, issued, BUYER, "000000");
  verify(service, issued);
  const snapshot = service.getAudit();
  const serialized = JSON.stringify(snapshot);
  for (const privateValue of [issued.demoCode, "000000", BUYER.recipient, BUYER.accountId, issued.challengeId, "digest", "salt", "secret"]) {
    assert.equal(serialized.includes(JSON.stringify(privateValue)), false, privateValue);
  }
  assert.throws(() => { snapshot[0].status = "delivered"; }, TypeError);
  assert.throws(() => { snapshot.push({}); }, TypeError);
  assert.equal(service.getAudit()[0].status, "issued_for_simulation");
  assert.equal("demoCode" in verify(service, issued), false);
});

test("audit retention is bounded without providing a limit-reset API", () => {
  const { service } = harness();
  for (let i = 0; i < 250; i += 1) service.issue({ accountId: "invalid", recipient: "invalid" });
  assert.equal(service.getAudit().length, DRAFT_OTP_LIMITS.maxAuditEntries);
  assert.deepEqual(Object.keys(service).sort(), ["getAudit", "issue", "verify"]);
});

test("invalid test clocks fail closed before creating or verifying a challenge", () => {
  for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5, "1800000000000"]) {
    const service = createDraftOtpService({ now: () => value });
    assert.throws(() => service.issue(BUYER), TypeError);
    assert.throws(() => service.verify({ ...BUYER, challengeId: "unknown", code: "123456" }), TypeError);
    assert.deepEqual(service.getAudit(), []);
  }
});

test("the module has no delivery, production-store or credential access imports", async () => {
  const source = await readFile(new URL("./otp.mjs", import.meta.url), "utf8");
  assert.deepEqual([...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]), ["node:crypto"]);
  assert.equal(/\bfetch\s*\(|process\.env|\bimport\s*\(|\brequire\s*\(/.test(source), false);
  assert.equal(source.includes("+972"), false);
});
