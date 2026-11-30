import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  checkSharedRateLimit: vi.fn(),
  logEvent: vi.fn(),
  getRuntimePostgresPool: vi.fn(),
  query: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: mocks.getRuntimePostgresPool }));

import { POST } from "@/app/api/contact/route";

const deletionRequest = {
  name: "Review Test User",
  email: "review+deletion@example.test",
  subject: "Alpha Traders account deletion request",
  message: "I request deletion of my test account and its associated data.",
  locale: "en",
  website: "",
};

function makeRequest(overrides: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...deletionRequest, ...overrides }),
  });
}

describe("support and account deletion request persistence", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-27T11:00:00Z"));
    mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
    mocks.getRuntimePostgresPool.mockReturnValue({ query: mocks.query });
  });

  it("does not acknowledge or log private request content when storage is unavailable", async () => {
    mocks.getRuntimePostgresPool.mockReturnValue(null);

    const response = await POST(makeRequest());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "service_unavailable" });
    expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledExactlyOnceWith("error", {
      event: "contact_submission",
      outcome: "failed",
      reason: "no_db_configured",
      metadata: { locale: "en" },
    });
  });

  it("does not report receipt when the database rejects the write", async () => {
    mocks.query.mockRejectedValue(new Error("storage unavailable"));

    const response = await POST(makeRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "server_error" });
    expect(mocks.logEvent).not.toHaveBeenCalledWith("info", expect.anything());
  });

  it("acknowledges the request only after it is saved, preserving the email alias", async () => {
    let finishWrite!: () => void;
    mocks.query.mockImplementation(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
    let acknowledged = false;
    const responsePromise = POST(makeRequest()).then((response) => {
      acknowledged = true;
      return response;
    });

    await vi.waitFor(() => expect(mocks.query).toHaveBeenCalledOnce());
    expect(acknowledged).toBe(false);
    expect(mocks.logEvent).not.toHaveBeenCalledWith("info", expect.anything());
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO public.contact_submissions"), [
      deletionRequest.name,
      deletionRequest.email,
      deletionRequest.subject,
      deletionRequest.message,
      deletionRequest.locale,
      expect.stringMatching(/^[a-f0-9]{16}$/),
    ]);

    finishWrite();
    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it.each([
    ["ar", "اهتمام بالتعلّم مع مارك"],
    ["en", "Interest in learning with Mark"],
  ])("stores learning interest under the canonical %s subject despite client changes", async (locale, subject) => {
    mocks.query.mockResolvedValue({ rows: [] });
    const response = await POST(makeRequest({ locale, topic: "learning-with-mark", subject: "Changed browser field" }));
    expect(response.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO public.contact_submissions"), expect.arrayContaining([subject, deletionRequest.email]));
    expect(mocks.query.mock.calls[0][1][2]).toBe(subject);
  });

  it("rejects an unsupported enquiry category without storing it", async () => {
    const response = await POST(makeRequest({ topic: "owner-bypass" }));
    expect(response.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it.each(["ig_m01", "wa_m01", null, "private@example.test", { id: "ig_m01" }])("stores only approved learning campaign codes: %j", async campaignLinkId => {
    mocks.query.mockResolvedValue({ rows: [] });
    const response = await POST(makeRequest({ topic: "learning-with-mark", campaignLinkId }));
    expect(response.status).toBe(200);
    const expected = campaignLinkId === "ig_m01" || campaignLinkId === "wa_m01" ? campaignLinkId : null;
    expect(mocks.query.mock.calls[0][1][6]).toBe(expected);
  });

  it.each(["sec-gpc", "dnt"])("does not save attribution when the %s request header opts out", async header => {
    const request = makeRequest({ topic: "learning-with-mark", campaignLinkId: "ig_m01" });
    request.headers.set(header, "1");
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(mocks.query.mock.calls[0][1][6]).toBeNull();
  });

  it("does not attribute support or deletion enquiries to a campaign", async () => {
    await POST(makeRequest({ campaignLinkId: "ig_m01" }));
    expect(mocks.query.mock.calls[0][0]).not.toContain("campaign_link_id");
    expect(mocks.query.mock.calls[0][1]).toHaveLength(6);
  });

  it.each([
    { experience: "unsupported", availability: "Evenings" },
    { experience: "starting", availability: " " },
    { experience: "starting", availability: "x".repeat(161) },
  ])("rejects malformed mentorship details without saving them: %j", async learningDetails => {
    const response = await POST(makeRequest({ topic: "learning-with-mark", learningDetails }));
    expect(response.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({ error: "validation_error", issues: expect.any(Object) });
  });

  it("stores Arabic learning details without changing the owner inbox category", async () => {
    const response = await POST(makeRequest({ locale: "ar", topic: "learning-with-mark", learningDetails: { experience: "starting", availability: "  مساءً  " } }));
    expect(response.status).toBe(200);
    const values = mocks.query.mock.calls[0][1];
    expect(values[2]).toBe("اهتمام بالتعلّم مع مارك");
    expect(values[3]).toContain("الخبرة الحالية: ببدأ من الصفر");
    expect(values[3]).toContain("وقت الدراسة المتاح: مساءً");
    expect(values[3]).toContain(deletionRequest.message);
  });

  it("does not append mentorship details to unrelated support messages", async () => {
    await POST(makeRequest({ learningDetails: { experience: "starting", availability: "Evenings" } }));
    expect(mocks.query.mock.calls[0][1][3]).toBe(deletionRequest.message);
  });

  it.each([
    { topic: "learning-with-mark" },
    { subject: "Interest in learning with Mark" },
    { subject: "اهتمام بالتعلّم مع مارك", locale: "ar" },
  ])("closes current and legacy mentorship enquiries at midnight in Israel while keeping support available: %j", async enquiry => {
    vi.mocked(Date.now).mockReturnValue(Date.parse("2026-12-31T22:00:00Z"));
    const response = await POST(makeRequest(enquiry));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "mentorship_intake_closed" });
    expect(mocks.query).not.toHaveBeenCalled();
    const support = await POST(makeRequest());
    expect(support.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledOnce();
  });
});
