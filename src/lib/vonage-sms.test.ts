import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getVonageSmsReadiness, sendVonageVerificationCode } from "@/lib/vonage-sms";

// All credentials/review references below are synthetic test fixtures. They are
// never installed in process.env, and every test replaces the network boundary.
const configured = {
  ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED: "true",
  VONAGE_API_KEY: "abcd1234",
  VONAGE_API_SECRET: "fixture-secret-only",
  ALPHA_EXCHANGE_VONAGE_IL_ALPHA_TRADER_SENDER_REVIEW_REFERENCE: "fixture-sender-review",
  ALPHA_EXCHANGE_VONAGE_IL_OTP_USE_CASE_REVIEW_REFERENCE: "fixture-use-case-review",
};
const input = { phone: "+972541234567", code: "482901" };
const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(message: Record<string, unknown> = {}) {
  return Response.json({
    "message-count": "1",
    messages: [{ to: input.phone.slice(1), "message-id": "0C000000217B7F02", status: "0", ...message }],
  });
}

describe("gated draft Vonage SMS OTP transport", () => {
  beforeEach(() => {
    fetchMock.mockReset().mockRejectedValue(new Error("Unexpected request; no live network is allowed"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fails closed by default and never claims local evidence is provider approval", async () => {
    expect(getVonageSmsReadiness({})).toEqual({
      readyToAttempt: false,
      provider: "vonage",
      destinationScope: "IL_mobile_otp_only",
      senderId: "AlphaTrader",
      senderReviewEvidenceRecorded: false,
      useCaseReviewEvidenceRecorded: false,
      providerApprovalVerified: false,
      blockers: ["send_disabled", "credentials_missing_or_invalid", "sender_review_evidence_missing", "use_case_review_evidence_missing"],
    });
    expect(getVonageSmsReadiness(configured)).toMatchObject({ readyToAttempt: true, providerApprovalVerified: false });
    await expect(sendVonageVerificationCode(input, {})).resolves.toMatchObject({ ok: false, outcome: "not_sent", reason: "send_disabled", attempts: 0, retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED", "send_disabled"],
    ["VONAGE_API_KEY", "credentials_missing_or_invalid"],
    ["VONAGE_API_SECRET", "credentials_missing_or_invalid"],
    ["ALPHA_EXCHANGE_VONAGE_IL_ALPHA_TRADER_SENDER_REVIEW_REFERENCE", "sender_review_evidence_missing"],
    ["ALPHA_EXCHANGE_VONAGE_IL_OTP_USE_CASE_REVIEW_REFERENCE", "use_case_review_evidence_missing"],
  ])("requires the independent %s gate before any request", async (key, reason) => {
    const env = { ...configured, [key]: " " };
    expect(getVonageSmsReadiness(env).readyToAttempt).toBe(false);
    await expect(sendVonageVerificationCode(input, env)).resolves.toMatchObject({ ok: false, outcome: "not_sent", reason, attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["1", "yes", "on", "false"])("does not enable sending for the ambiguous flag %s", async (flag) => {
    await expect(sendVonageVerificationCode(input, { ...configured, ALPHA_EXCHANGE_VONAGE_OTP_SEND_ENABLED: flag })).resolves.toMatchObject({ reason: "send_disabled", attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["0541234567", "phone_invalid"],
    ["+972 54 1234567", "phone_invalid"],
    ["+972541234567\n", "phone_invalid"],
    ["+15557654321", "destination_out_of_scope"],
    ["+8613812345678", "destination_out_of_scope"],
    ["+447700900000", "destination_out_of_scope"],
    ["+97221234567", "destination_out_of_scope"],
  ])("blocks invalid or unreviewed destination %s", async (phone, reason) => {
    await expect(sendVonageVerificationCode({ ...input, phone }, configured)).resolves.toMatchObject({ reason, outcome: "not_sent", attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["12345", "1234567", "abcdef", "١٢٣٤٥٦", "123456\n", " 123456", "123456&text=other"])("rejects malformed or injectable OTP %s", async (code) => {
    await expect(sendVonageVerificationCode({ ...input, code }, configured)).resolves.toMatchObject({ reason: "code_invalid", attempts: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends exactly one fixed HTTPS form request with no URL credentials or automatic redirects", async () => {
    fetchMock.mockResolvedValue(jsonResponse());
    const result = await sendVonageVerificationCode(input, configured);
    expect(result).toEqual({ ok: true, provider: "vonage", channel: "sms", outcome: "accepted", deliveryConfirmed: false, attempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe("https://rest.nexmo.com/sms/json");
    expect(request).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    const headers = new Headers(request!.headers);
    expect(headers.get("Authorization")).toBe(`Basic ${Buffer.from(`${configured.VONAGE_API_KEY}:${configured.VONAGE_API_SECRET}`).toString("base64")}`);
    expect(headers.get("Content-Type")).toBe("application/x-www-form-urlencoded");
    const body = request!.body as URLSearchParams;
    expect(Object.fromEntries(body)).toEqual({
      from: "AlphaTrader",
      to: "972541234567",
      text: "Alpha Traders\nرمز التحقق/Code: 482901\nصالح 10د/Valid 10m. لا تشاركه.",
      type: "unicode",
      ttl: "600000",
      "status-report-req": "false",
    });
    expect(body.get("text")!.length).toBeLessThanOrEqual(70);
    expect(body.has("api_secret")).toBe(false);
    expect(body.has("api_key")).toBe(false);
    expect(request!.signal?.aborted).toBe(false);
  });

  it("accepts leading-zero app codes and current UUID message IDs without generating a code", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ "message-id": "aaaaaaaa-bbbb-cccc-dddd-0123456789ab" }));
    await expect(sendVonageVerificationCode({ ...input, code: "000012" }, configured)).resolves.toMatchObject({ ok: true, outcome: "accepted" });
    expect((fetchMock.mock.calls[0][1]!.body as URLSearchParams).get("text")).toContain("000012");
  });

  it.each(["1", "4", "5", "8", "9", "15", "17", "29"])("handles provider status %s inside HTTP 200 without retrying", async (status) => {
    fetchMock.mockResolvedValue(jsonResponse({ status, "error-text": `Do not leak ${configured.VONAGE_API_SECRET} ${input.phone} ${input.code}` }));
    const result = await sendVonageVerificationCode(input, configured);
    expect(result).toEqual({ ok: false, provider: "vonage", outcome: "rejected", reason: "provider_rejected", retryable: false, attempts: 1, httpStatus: 200, providerStatus: status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const privateValue of [configured.VONAGE_API_KEY, configured.VONAGE_API_SECRET, input.phone, input.code, "Do not leak"]) expect(JSON.stringify(result)).not.toContain(privateValue);
  });

  it.each([400, 401, 403, 429])("does not retry HTTP %i or return its error body", async (status) => {
    fetchMock.mockResolvedValue(new Response(configured.VONAGE_API_SECRET, { status }));
    await expect(sendVonageVerificationCode(input, configured)).resolves.toEqual({ ok: false, provider: "vonage", outcome: "rejected", reason: "http_rejected", retryable: false, attempts: 1, httpStatus: status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([302, 408, 500, 503])("treats ambiguous HTTP %i as terminal unknown", async (status) => {
    fetchMock.mockResolvedValue(new Response("", { status }));
    await expect(sendVonageVerificationCode(input, configured)).resolves.toMatchObject({ ok: false, outcome: "unknown", retryable: false, attempts: 1, httpStatus: status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { status: 0 },
    { status: "99" },
    { status: `4 ${configured.VONAGE_API_SECRET}` },
    { "message-id": undefined },
    { "message-id": "untrusted free text" },
    { to: "972501111111" },
  ])("does not claim acceptance from malformed response %j", async (message) => {
    fetchMock.mockResolvedValue(jsonResponse(message));
    await expect(sendVonageVerificationCode(input, configured)).resolves.toMatchObject({ ok: false, reason: "response_invalid", outcome: "unknown", retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, { "message-count": "0", messages: [] }, { "message-count": "2", messages: [{ status: "0" }, { status: "1" }] }])("handles malformed/partial batch payloads without duplicate resends", async (body) => {
    fetchMock.mockResolvedValue(Response.json(body));
    await expect(sendVonageVerificationCode(input, configured)).resolves.toMatchObject({ ok: false, reason: "response_invalid", outcome: "unknown", retryable: false, attempts: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("bounds the response body and returns no raw response content", async () => {
    fetchMock.mockResolvedValue(new Response("x".repeat(16_385)));
    await expect(sendVonageVerificationCode(input, configured)).resolves.toMatchObject({ reason: "response_invalid", outcome: "unknown", retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("suppresses malformed JSON and network exception details", async () => {
    fetchMock.mockResolvedValueOnce(new Response(`not-json ${configured.VONAGE_API_SECRET} ${input.code}`));
    const malformed = await sendVonageVerificationCode(input, configured);
    expect(malformed).toMatchObject({ reason: "response_invalid", outcome: "unknown", retryable: false });
    fetchMock.mockRejectedValueOnce(new Error(`POST failed ${configured.VONAGE_API_SECRET} ${input.phone} ${input.code}`));
    const network = await sendVonageVerificationCode(input, configured);
    expect(network).toMatchObject({ reason: "network_outcome_unknown", outcome: "unknown", retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const privateValue of [configured.VONAGE_API_SECRET, input.phone, input.code]) expect(JSON.stringify({ malformed, network })).not.toContain(privateValue);
  });

  it.each([[NaN, 2_000], [Infinity, 2_000], [-1, 250], [99_999, 5_000]])("bounds timeout %s even when a transport ignores abort", async (timeoutMs, expectedDeadline) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise<Response>(() => undefined));
    const pending = sendVonageVerificationCode({ ...input, timeoutMs }, configured);
    await vi.advanceTimersByTimeAsync(expectedDeadline);
    await expect(pending).resolves.toMatchObject({ ok: false, reason: "timeout_outcome_unknown", outcome: "unknown", retryable: false, attempts: 1 });
    expect(fetchMock.mock.calls[0][1]!.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("applies the same deadline to a stalled response body", async () => {
    vi.useFakeTimers();
    const cancelBody = vi.fn();
    fetchMock.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ cancel: cancelBody })));
    const pending = sendVonageVerificationCode({ ...input, timeoutMs: 250 }, configured);
    await vi.advanceTimersByTimeAsync(250);
    await expect(pending).resolves.toMatchObject({ reason: "timeout_outcome_unknown", outcome: "unknown", retryable: false });
    expect(cancelBody).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
