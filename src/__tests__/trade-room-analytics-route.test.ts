import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), limit: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.limit }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.log }));
import { POST } from "@/app/api/analytics/trade-room/route";

const event = { version: 1, event: "validation_error", role: "seller", status: "payment_sent", method: "bank", locale: "he", viewport: "compact", elapsed: "5_to_15s", action: "primary" };
const request = (data: unknown, headers: Record<string, string> = {}) => new NextRequest("http://localhost/api/analytics/trade-room", {
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "private-user", role: "approved_seller" } });
  mocks.limit.mockReturnValue({ allowed: true, retryAfterSeconds: 0 });
});

describe("allowlisted room analytics ingestion", () => {
  it.each([undefined, "1"])("bounds the actual event bytes with Content-Length=%s", async contentLength => {
    const headers: Record<string, string> = contentLength === undefined ? {} : { "Content-Length": contentLength };
    const oversized = new NextRequest("http://localhost/api/analytics/trade-room", {
      method: "POST", headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(event) + " ".repeat(1024),
    });
    const result = await POST(oversized);
    expect(result.status).toBe(413);
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(mocks.log).not.toHaveBeenCalled();
  });
  it("cancels a chunked event as soon as its actual bytes exceed the limit", async () => {
    const cancel = vi.fn();
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new TextEncoder().encode(pulls === 1 ? JSON.stringify(event) : " ".repeat(1024)));
        if (pulls === 3) controller.close();
      },
      cancel,
    }, { highWaterMark: 0 });
    const result = await POST(new NextRequest("http://localhost/api/analytics/trade-room", {
      method: "POST", headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked" },
      body: stream, duplex: "half",
    }));
    expect(result.status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(pulls).toBe(2);
    expect(mocks.log).not.toHaveBeenCalled();
  });
  it("accepts an event at the exact byte limit", async () => {
    const body = JSON.stringify(event);
    const result = await POST(new NextRequest("http://localhost/api/analytics/trade-room", {
      method: "POST", body: body + " ".repeat(1024 - new TextEncoder().encode(body).length),
    }));
    expect(result.status).toBe(200);
    expect(mocks.log).toHaveBeenCalledOnce();
  });
  it("records only enums and coarse timing, never authenticated user identity", async () => {
    const result = await POST(request(event));
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toContain("no-store");
    expect(mocks.log).toHaveBeenCalledWith("info", { event: "trade_room_ux", outcome: "success", metadata: event });
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("private-user");
  });
  it.each(["accountNumber", "withdrawalCode", "error", "requestId", "walletAddress", "location", "fileName"])("rejects extra %s without logging its content", async key => {
    expect((await POST(request({ ...event, [key]: "private" }))).status).toBe(400);
    expect(mocks.log).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated, foreign-origin and rate-limited events without financial side effects", async () => {
    expect((await POST(request(event, { Origin: "https://foreign.invalid" }))).status).toBe(403);
    expect(mocks.auth).not.toHaveBeenCalled();
    mocks.auth.mockResolvedValueOnce({ user: null, unauthorized: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await POST(request(event))).status).toBe(401);
    mocks.limit.mockReturnValueOnce({ allowed: false, retryAfterSeconds: 12 });
    const limited = await POST(request(event));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("12");
    expect(mocks.log).not.toHaveBeenCalled();
  });
});
