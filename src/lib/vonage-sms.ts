import "server-only";

/**
 * Gated draft transport for the application's own six-digit phone OTP. The
 * delivery selector requires explicit master/provider selection in addition to
 * this module's independent gates. Existing routes persist the challenge and
 * enforce authentication, send limits and verification attempts; this module
 * only submits the already-persisted code. No sending is enabled by default.
 *
 * Protocol: https://developer.vonage.com/en/api/sms
 * Scope: https://api.support.vonage.com/hc/en-us/articles/204017803
 * US/Canada cryptocurrency restrictions prevent a global rollout. This draft
 * deliberately accepts Israeli mobile destinations only. That restriction is
 * NOT approval of Alpha Traders' business or use case by Vonage or a carrier.
 */
const SMS_URL = "https://rest.nexmo.com/sms/json";
// Full "AlphaTraders" exceeds the provider's 11-character alpha sender limit.
// This proposed identifier still needs external sender review before enabling.
const SENDER_ID = "AlphaTrader";
const DEFAULT_TIMEOUT_MS = 2_000;
const MAX_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 16_384;
// Matches the existing persisted challenge lifetime in alpha-exchange-store.
// Carrier TTL is best-effort; the application's expiry check is authoritative.
const OTP_LIFETIME_MS = 10 * 60_000;

type Environment = Readonly<Record<string, string | undefined>>;
type ReadinessBlocker =
  | "send_disabled"
  | "credentials_missing_or_invalid"
  | "sender_review_evidence_missing"
  | "use_case_review_evidence_missing";

export type VonageSmsReadiness = {
  readyToAttempt: boolean;
  provider: "vonage";
  destinationScope: "IL_mobile_otp_only";
  senderId: "AlphaTrader";
  senderReviewEvidenceRecorded: boolean;
  useCaseReviewEvidenceRecorded: boolean;
  /** Local references cannot authenticate provider approval or eligibility. */
  providerApprovalVerified: false;
  blockers: ReadinessBlocker[];
};

type FailureReason = ReadinessBlocker
  | "phone_invalid"
  | "destination_out_of_scope"
  | "code_invalid"
  | "http_rejected"
  | "http_outcome_unknown"
  | "provider_rejected"
  | "response_invalid"
  | "network_outcome_unknown"
  | "timeout_outcome_unknown";

export type VonageSmsSendResult =
  | {
    ok: true;
    provider: "vonage";
    channel: "sms";
    outcome: "accepted";
    /** Acceptance is NOT a handset delivery receipt or phone verification. */
    deliveryConfirmed: false;
    attempts: 1;
  }
  | {
    ok: false;
    provider: "vonage";
    outcome: "not_sent" | "rejected" | "unknown";
    reason: FailureReason;
    /** Never automatically resend an OTP, including after an unknown outcome. */
    retryable: false;
    attempts: 0 | 1;
    httpStatus?: number;
    providerStatus?: string;
  };

function credentials(env: Environment) {
  const key = env.VONAGE_API_KEY ?? "";
  const secret = env.VONAGE_API_SECRET ?? "";
  return /^[A-Za-z0-9]{8}$/.test(key) && /^[\x21-\x7e]{8,256}$/.test(secret)
    ? { key, secret }
    : null;
}

/**
 * These references must point to retained, genuine review evidence for the
 * exact Alpha Traders cryptocurrency business, OTP template, Israeli scope and
 * proposed AlphaTrader sender. They are operator attestations, not provider
 * approval checks. Unknown eligibility remains a live-release blocker even
 * when these local configuration checks pass. Never populate them for a demo.
 */
export function getVonageSmsReadiness(env: Environment = process.env): VonageSmsReadiness {
  const senderReviewEvidenceRecorded = Boolean(env.ALPHA_EXCHANGE_VONAGE_IL_ALPHA_TRADER_SENDER_REVIEW_REFERENCE?.trim());
  const useCaseReviewEvidenceRecorded = Boolean(env.ALPHA_EXCHANGE_VONAGE_IL_OTP_USE_CASE_REVIEW_REFERENCE?.trim());
  const blockers: ReadinessBlocker[] = [];
  if (env.ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED?.trim().toLowerCase() !== "true") blockers.push("send_disabled");
  if (!credentials(env)) blockers.push("credentials_missing_or_invalid");
  if (!senderReviewEvidenceRecorded) blockers.push("sender_review_evidence_missing");
  if (!useCaseReviewEvidenceRecorded) blockers.push("use_case_review_evidence_missing");
  return {
    readyToAttempt: blockers.length === 0,
    provider: "vonage",
    destinationScope: "IL_mobile_otp_only",
    senderId: SENDER_ID,
    senderReviewEvidenceRecorded,
    useCaseReviewEvidenceRecorded,
    providerApprovalVerified: false,
    blockers,
  };
}

function failure(
  reason: FailureReason,
  outcome: "not_sent" | "rejected" | "unknown",
  attempts: 0 | 1,
  diagnostics: { httpStatus?: number; providerStatus?: string } = {},
): Extract<VonageSmsSendResult, { ok: false }> {
  return { ok: false, provider: "vonage", outcome, reason, retryable: false, attempts, ...diagnostics };
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body) throw new Error("Missing response body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted) {
      cancel();
      throw new Error("Response deadline exceeded");
    }
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Response too large");
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Only documented status identifiers can escape the parser. Raw error text,
// message IDs, prices, balances, recipient echoes and unknown fields never do.
const REJECTION_STATUSES = new Set(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "14", "15", "17", "22", "23", "29", "32", "33"]);
const REJECTED_HTTP_STATUSES = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429]);

/** One provider attempt only. Resends require a new explicit user action. */
export async function sendVonageVerificationCode(
  input: { phone: string; code: string; timeoutMs?: number },
  env: Environment = process.env,
): Promise<VonageSmsSendResult> {
  if (typeof input.phone !== "string" || !/^\+[1-9]\d{7,14}$/.test(input.phone)) return failure("phone_invalid", "not_sent", 0);
  if (!/^\+9725\d{8}$/.test(input.phone)) return failure("destination_out_of_scope", "not_sent", 0);
  if (typeof input.code !== "string" || !/^\d{6}$/.test(input.code)) return failure("code_invalid", "not_sent", 0);
  const readiness = getVonageSmsReadiness(env);
  if (!readiness.readyToAttempt) return failure(readiness.blockers[0], "not_sent", 0);
  const auth = credentials(env);
  if (!auth) return failure("credentials_missing_or_invalid", "not_sent", 0);

  // Fixed, bilingual OTP only; no custom body, URLs or trading-room content.
  // 68 Unicode code units: below the 70-character single-segment limit.
  const text = `Alpha Traders\nرمز التحقق/Code: ${input.code}\nصالح 10د/Valid 10m. لا تشاركه.`;
  const payload = new URLSearchParams({
    from: SENDER_ID,
    to: input.phone.slice(1),
    text,
    type: "unicode",
    ttl: String(OTP_LIFETIME_MS),
    "status-report-req": "false",
  });
  const timeoutMs = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs)
    ? Math.max(250, Math.min(input.timeoutMs, MAX_TIMEOUT_MS))
    : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  const deadline = new Promise<VonageSmsSendResult>((resolve) => {
    timeout = setTimeout(() => {
      controller.abort();
      resolve(failure("timeout_outcome_unknown", "unknown", 1));
    }, timeoutMs);
  });
  const request = async (): Promise<VonageSmsSendResult> => {
    let response: Response;
    try {
      response = await fetch(SMS_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${auth.key}:${auth.secret}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: payload,
        signal: controller.signal,
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      return failure(controller.signal.aborted ? "timeout_outcome_unknown" : "network_outcome_unknown", "unknown", 1);
    }
    if (controller.signal.aborted) {
      void response.body?.cancel().catch(() => undefined);
      return failure("timeout_outcome_unknown", "unknown", 1);
    }
    const diagnostics = { httpStatus: response.status };
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return REJECTED_HTTP_STATUSES.has(response.status)
        ? failure("http_rejected", "rejected", 1, diagnostics)
        : failure("http_outcome_unknown", "unknown", 1, diagnostics);
    }
    try {
      const json = await readJson(response, controller.signal);
      if (!isRecord(json) || json["message-count"] !== "1" || !Array.isArray(json.messages) || json.messages.length !== 1 || !isRecord(json.messages[0])) {
        return failure("response_invalid", "unknown", 1, diagnostics);
      }
      const message = json.messages[0];
      if (typeof message.status === "string" && REJECTION_STATUSES.has(message.status)) {
        return failure("provider_rejected", "rejected", 1, { ...diagnostics, providerStatus: message.status });
      }
      if (message.status !== "0" || message.to !== input.phone.slice(1)
        || typeof message["message-id"] !== "string"
        || !/^(?:[a-fA-F0-9]{16}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$/.test(message["message-id"])) {
        return failure("response_invalid", "unknown", 1, diagnostics);
      }
      if (controller.signal.aborted) return failure("timeout_outcome_unknown", "unknown", 1);
      return { ok: true, provider: "vonage", channel: "sms", outcome: "accepted", deliveryConfirmed: false, attempts: 1 };
    } catch {
      return failure(controller.signal.aborted ? "timeout_outcome_unknown" : "response_invalid", "unknown", 1, diagnostics);
    }
  };
  try {
    return await Promise.race([request(), deadline]);
  } finally {
    clearTimeout(timeout!);
  }
}
