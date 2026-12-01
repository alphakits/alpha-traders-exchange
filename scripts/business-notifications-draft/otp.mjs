/**
 * Alpha Traders' local OTP rehearsal. This is deliberately not an SMS provider.
 *
 * The only recipients are fixed, non-routable fixtures. No function accepts a
 * transport, reads credentials, updates an account, or reports real delivery.
 * demoCode is for the local rehearsal UI only; never expose this module through
 * a production route. The existing account verification flow is unchanged.
 */
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

export const DRAFT_OTP_RECIPIENTS = Object.freeze([
  Object.freeze({ accountId: "AT-DEMO-1001", recipient: "test:buyer" }),
  Object.freeze({ accountId: "AT-DEMO-1002", recipient: "test:seller" }),
]);

export const DRAFT_OTP_LIMITS = Object.freeze({
  codeLength: 6,
  codeTtlMs: 5 * 60_000,
  resendCooldownMs: 60_000,
  maxFailedAttempts: 5,
  attemptWindowMs: 15 * 60_000,
  lockoutMs: 15 * 60_000,
  maxIssuesPerWindow: 5,
  issueWindowMs: 60 * 60_000,
  maxAuditEntries: 200,
});

const FIXTURES = new Map(DRAFT_OTP_RECIPIENTS.map(({ accountId, recipient }) => [accountId, recipient]));
const CODE_PATTERN = /^\d{6}$/;
const CHALLENGE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SIMULATION = Object.freeze({
  simulation: true,
  provider: "offline_mock",
  delivered: false,
  realPhoneVerified: false,
});

function fixtureIsAllowed(input) {
  return input !== null
    && typeof input === "object"
    && typeof input.accountId === "string"
    && typeof input.recipient === "string"
    && FIXTURES.get(input.accountId) === input.recipient;
}

function randomSixDigitCode() {
  return randomInt(0, 1_000_000).toString().padStart(DRAFT_OTP_LIMITS.codeLength, "0");
}

/**
 * A fresh, memory-only simulation instance. Safety limits and recipient fixtures
 * cannot be overridden. now/randomCode are deterministic test seams, not delivery
 * or account-store hooks. Do not mount this service in the production platform.
 */
export function createDraftOtpService({ now = Date.now, randomCode = randomSixDigitCode } = {}) {
  if (typeof now !== "function" || typeof randomCode !== "function") {
    throw new TypeError("Draft OTP test seams must be functions.");
  }

  const instanceSecret = randomBytes(32);
  const challenges = new Map();
  const currentChallengeByAccount = new Map();
  const accountLimits = new Map();
  const recipientLimits = new Map();
  const audit = [];
  let latestTime = 0;

  function clock() {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError("Draft OTP clock must return non-negative integer milliseconds.");
    }
    // A backwards wall-clock change must not remove cooldowns or rate limits.
    latestTime = Math.max(latestTime, value);
    return latestTime;
  }

  function result(event, timestamp, status, extra = {}) {
    const ok = status === "issued_for_simulation" || status === "simulated_verified";
    audit.push(Object.freeze({
      event,
      timestamp,
      status,
      ...SIMULATION,
    }));
    if (audit.length > DRAFT_OTP_LIMITS.maxAuditEntries) audit.shift();
    return Object.freeze({ ok, status, ...extra, ...SIMULATION });
  }

  function limits(map, key, timestamp) {
    let record = map.get(key);
    if (!record) {
      record = { issuedAt: [], failedAt: [], lastIssuedAt: null, lockedUntil: 0 };
      map.set(key, record);
    }
    record.issuedAt = record.issuedAt.filter((at) => at > timestamp - DRAFT_OTP_LIMITS.issueWindowMs);
    record.failedAt = record.failedAt.filter((at) => at > timestamp - DRAFT_OTP_LIMITS.attemptWindowMs);
    return record;
  }

  function pairedLimits(input, timestamp) {
    return [
      limits(accountLimits, input.accountId, timestamp),
      limits(recipientLimits, input.recipient, timestamp),
    ];
  }

  function lockedFor(records, timestamp) {
    return Math.max(0, ...records.map((record) => record.lockedUntil - timestamp));
  }

  function failAttempt(records, timestamp) {
    for (const record of records) {
      record.failedAt.push(timestamp);
      if (record.failedAt.length >= DRAFT_OTP_LIMITS.maxFailedAttempts) {
        record.lockedUntil = timestamp + DRAFT_OTP_LIMITS.lockoutMs;
      }
    }
    return Math.max(0, DRAFT_OTP_LIMITS.maxFailedAttempts - Math.max(...records.map((record) => record.failedAt.length)));
  }

  function digestCode(challenge, code) {
    // JSON's tuple boundaries prevent ambiguous account/recipient/code joins.
    return createHmac("sha256", instanceSecret)
      .update(challenge.salt)
      .update(JSON.stringify([challenge.accountId, challenge.recipient, challenge.id, code]))
      .digest();
  }

  function pruneChallenges(timestamp) {
    for (const [id, challenge] of challenges) {
      if (challenge.issuedAt <= timestamp - DRAFT_OTP_LIMITS.issueWindowMs) {
        challenges.delete(id);
        if (currentChallengeByAccount.get(challenge.accountId) === id) {
          currentChallengeByAccount.delete(challenge.accountId);
        }
      }
    }
  }

  function issue(input) {
    const timestamp = clock();
    if (!fixtureIsAllowed(input)) return result("issue", timestamp, "invalid_fixture");
    pruneChallenges(timestamp);
    const records = pairedLimits(input, timestamp);
    const lockMs = lockedFor(records, timestamp);
    if (lockMs > 0) return result("issue", timestamp, "attempts_locked", { retryAfterMs: lockMs });

    const cooldownMs = Math.max(0, ...records.map((record) => (
      record.lastIssuedAt === null ? 0 : record.lastIssuedAt + DRAFT_OTP_LIMITS.resendCooldownMs - timestamp
    )));
    if (cooldownMs > 0) return result("issue", timestamp, "cooldown", { retryAfterMs: cooldownMs });

    const rateLimited = records.filter((record) => record.issuedAt.length >= DRAFT_OTP_LIMITS.maxIssuesPerWindow);
    if (rateLimited.length > 0) {
      return result("issue", timestamp, "issue_rate_limited", {
        retryAfterMs: Math.max(...rateLimited.map((record) => record.issuedAt[0] + DRAFT_OTP_LIMITS.issueWindowMs - timestamp)),
      });
    }

    // A resend must not reuse a still-valid previous code, even when a test
    // generator misbehaves. Failed generation leaves the old challenge intact.
    let code;
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = randomCode();
        if (typeof candidate !== "string" || !CODE_PATTERN.test(candidate)) break;
        const repeated = [...challenges.values()].some((challenge) => (
          challenge.accountId === input.accountId
          && challenge.expiresAt > timestamp
          && timingSafeEqual(challenge.digest, digestCode(challenge, candidate))
        ));
        if (!repeated) {
          code = candidate;
          break;
        }
      }
    } catch {
      return result("issue", timestamp, "generation_failed");
    }
    if (!code) return result("issue", timestamp, "generation_failed");

    const challenge = {
      id: randomUUID(),
      accountId: input.accountId,
      recipient: input.recipient,
      salt: randomBytes(32),
      issuedAt: timestamp,
      expiresAt: timestamp + DRAFT_OTP_LIMITS.codeTtlMs,
      consumed: false,
      superseded: false,
    };
    challenge.digest = digestCode(challenge, code);

    const previous = challenges.get(currentChallengeByAccount.get(input.accountId));
    if (previous) previous.superseded = true;
    challenges.set(challenge.id, challenge);
    currentChallengeByAccount.set(input.accountId, challenge.id);
    for (const record of records) {
      record.issuedAt.push(timestamp);
      record.lastIssuedAt = timestamp;
    }
    return result("issue", timestamp, "issued_for_simulation", {
      challengeId: challenge.id,
      demoCode: code,
      expiresAt: challenge.expiresAt,
      retryAfterMs: DRAFT_OTP_LIMITS.resendCooldownMs,
    });
  }

  function verify(input) {
    const timestamp = clock();
    if (!fixtureIsAllowed(input)) return result("verify", timestamp, "invalid_fixture");
    pruneChallenges(timestamp);
    const records = pairedLimits(input, timestamp);
    const lockMs = lockedFor(records, timestamp);
    if (lockMs > 0) return result("verify", timestamp, "attempts_locked", { retryAfterMs: lockMs });

    const challenge = typeof input.challengeId === "string" && CHALLENGE_PATTERN.test(input.challengeId)
      ? challenges.get(input.challengeId)
      : undefined;
    if (!challenge || challenge.accountId !== input.accountId || challenge.recipient !== input.recipient) {
      const remainingAttempts = failAttempt(records, timestamp);
      return result("verify", timestamp, remainingAttempts === 0 ? "attempts_locked" : "invalid_challenge", {
        remainingAttempts,
        ...(remainingAttempts === 0 ? { retryAfterMs: DRAFT_OTP_LIMITS.lockoutMs } : {}),
      });
    }
    if (challenge.consumed) return result("verify", timestamp, "already_used");
    if (challenge.superseded || currentChallengeByAccount.get(input.accountId) !== challenge.id) {
      return result("verify", timestamp, "superseded");
    }
    if (timestamp >= challenge.expiresAt) return result("verify", timestamp, "expired");

    const validCodeFormat = typeof input.code === "string" && CODE_PATTERN.test(input.code);
    const matches = validCodeFormat && timingSafeEqual(challenge.digest, digestCode(challenge, input.code));
    if (!matches) {
      const remainingAttempts = failAttempt(records, timestamp);
      return result("verify", timestamp, remainingAttempts === 0 ? "attempts_locked" : "invalid_code", {
        remainingAttempts,
        ...(remainingAttempts === 0 ? { retryAfterMs: DRAFT_OTP_LIMITS.lockoutMs } : {}),
      });
    }

    challenge.consumed = true;
    // A success consumes only the local challenge. No phone/account verification
    // flag exists in this module and no callers can inject an account store.
    return result("verify", timestamp, "simulated_verified", { simulationVerified: true });
  }

  return Object.freeze({
    issue,
    verify,
    getAudit: () => Object.freeze(audit.map((entry) => Object.freeze({ ...entry }))),
  });
}
