// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiOwner: vi.fn(),
  getOwnerDashboardChatAttachment: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({ requireApiOwner: mocks.requireApiOwner }));
vi.mock("@/lib/alpha-exchange-store", () => ({ getOwnerDashboardChatAttachment: mocks.getOwnerDashboardChatAttachment }));

import { GET } from "./route";
import { OwnerDashboardAttachmentError } from "@/lib/owner-dashboard-media";

const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
const context = (requestId = "request-1", messageId = "message-1") => ({ params: Promise.resolve({ requestId, messageId }) });
const request = () => new Request("https://example.test/api/alpha-exchange/admin/trades/request-1/messages/message-1/attachment");

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireApiOwner.mockResolvedValue({ user: { id: "owner-1", role: "owner" }, unauthorized: null });
  mocks.getOwnerDashboardChatAttachment.mockResolvedValue({ buffer: bytes, mimeType: "image/png", fileName: "trade-room-attachment.png" });
});

describe("private owner chat attachment GET", () => {
  it("returns the original bytes with private, non-sniffable image headers", async () => {
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
    expect(response.headers.get("Vary")).toBe("Cookie");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Content-Disposition")).toBe('inline; filename="trade-room-attachment.png"');
    expect(mocks.getOwnerDashboardChatAttachment).toHaveBeenCalledExactlyOnceWith({
      requestId: "request-1", messageId: "message-1", actorUserId: "owner-1",
    });
  });

  it.each([401, 403])("denies unauthorized/non-owner access before any private lookup (%s)", async status => {
    const denial = NextResponse.json({ error: "denied" }, { status, headers: { "Cache-Control": "private, no-store" } });
    mocks.requireApiOwner.mockResolvedValue({ user: null, unauthorized: denial });
    expect(await GET(request(), context())).toBe(denial);
    expect(mocks.getOwnerDashboardChatAttachment).not.toHaveBeenCalled();
  });

  it.each([["../request-1", "message-1"], ["request-1", "https://external.example/image"], ["request-1", "a/b"], ["request-1", ""]])(
    "rejects invalid keys without any database or filesystem lookup (%s, %s)", async (requestId, messageId) => {
      const response = await GET(request(), context(requestId, messageId));
      expect(response.status).toBe(404);
      expect(mocks.getOwnerDashboardChatAttachment).not.toHaveBeenCalled();
    });

  it.each([403, 404] as const)("preserves canonical authorization/not-found refusal (%s)", async status => {
    mocks.getOwnerDashboardChatAttachment.mockRejectedValue(new OwnerDashboardAttachmentError(status));
    const response = await GET(request(), context());
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("does not expose private database details on a transient read failure", async () => {
    mocks.getOwnerDashboardChatAttachment.mockRejectedValue(new Error("private database payload or connection"));
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Attachment temporarily unavailable." });
  });
});
