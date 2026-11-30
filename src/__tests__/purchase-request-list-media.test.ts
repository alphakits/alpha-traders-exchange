// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import type { PurchaseRequest, UserRole } from "@/types/alpha-exchange";

const mocks = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  requireMarketplaceVerificationForTrading: vi.fn(),
  getMyPurchaseRequests: vi.fn(),
}));
vi.mock("@/lib/api-auth", () => ({
  requireApiUser: mocks.requireApiUser,
  requireMarketplaceVerificationForTrading: mocks.requireMarketplaceVerificationForTrading,
}));
vi.mock("@/lib/alpha-exchange-store", () => ({
  createPurchaseRequest: vi.fn(),
  getMyPurchaseRequests: mocks.getMyPurchaseRequests,
  sanitizePurchaseRequestForActor: vi.fn(),
  TradeBlockedError: class extends Error {},
}));
vi.mock("@/lib/marketplace-email-events", () => ({ prepareTradeEventEmails: vi.fn() }));
vi.mock("@/lib/structured-logging", () => ({ logEvent: vi.fn() }));

import { GET } from "@/app/api/alpha-exchange/purchase-requests/route";

const NOW = "2026-11-27T12:00:00.000Z";
const SMALL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
const SMALL_IMAGE = "data:image/png;base64," + SMALL_PNG.toString("base64");

// A complete PNG with a valid ancillary text chunk, independent of encoders
// and private fixtures. The collection receives already-sanitized records.
function largePng(size: number) {
  const data = Buffer.alloc(size - SMALL_PNG.length - 12, 0x41);
  Buffer.from("Comment\0").copy(data);
  const type = Buffer.from("tEXt");
  const table = Array.from({ length: 256 }, (_, value) => {
    let crc = value;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    return crc >>> 0;
  });
  let crc = 0xffffffff;
  for (const bytes of [type, data]) for (const value of bytes) crc = (crc >>> 8) ^ table[(crc ^ value) & 255]!;
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([SMALL_PNG.subarray(0, -12), length, type, data, checksum, SMALL_PNG.subarray(-12)]);
}

function actor(role: UserRole = "owner") {
  return { id: "actor-1", role, roles: [role], emailVerified: true };
}

function request(imageUrl: string | undefined = SMALL_IMAGE): PurchaseRequest {
  return {
    id: "history-request", tradeId: "history-trade", displayNumber: 42,
    buyerId: "buyer-1", sellerId: "seller-1", listingId: "listing-1",
    buyerName: "Synthetic account", buyerWhatsapp: "", buyerNotes: "Preserved history",
    usdtAmount: "100.123456", pricePerUsdt: "3.20", fiatAmount: "320.40",
    currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
    status: "completed", createdAt: NOW, updatedAt: NOW, completedAt: NOW,
    timeline: [], amountAdjustmentCount: 1,
    messages: [{
      id: "receipt-message", purchaseRequestId: "history-request", kind: "user",
      senderUserId: "buyer-1", senderRole: "buyer", message: "Payment receipt",
      createdAt: NOW, readByUserIds: ["seller-1"], imageUrl,
      imageMimeType: "image/png", imageName: "receipt.png",
    }, {
      id: "text-message", purchaseRequestId: "history-request", kind: "user",
      senderUserId: "seller-1", senderRole: "approved_seller", message: "Received, thank you.",
      createdAt: NOW, readByUserIds: [],
    }, {
      id: "stored-image", purchaseRequestId: "history-request", kind: "user",
      senderUserId: "buyer-1", senderRole: "buyer", message: "Stored evidence",
      createdAt: NOW, readByUserIds: [], imageUrl: "https://assets.example.test/receipt.png",
      imageMimeType: "image/png", imageName: "stored.png",
    }, {
      id: "second-receipt", purchaseRequestId: "history-request", kind: "user",
      senderUserId: "buyer-1", senderRole: "buyer", message: "Second image",
      createdAt: NOW, readByUserIds: [], imageUrl: SMALL_IMAGE,
      imageMimeType: "image/png", imageName: "second.png",
    }],
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireApiUser.mockResolvedValue({ user: actor(), unauthorized: null });
  mocks.requireMarketplaceVerificationForTrading.mockReturnValue(null);
  mocks.getMyPurchaseRequests.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access in collection regression"); }));
});
afterEach(() => vi.unstubAllGlobals());

describe("purchase-request collection media response", () => {
  it("shrinks a 6 MiB owner attachment while preserving every request, message and other field", async () => {
    const imageUrl = "data:image/png;base64," + largePng(6 * 1024 * 1024).toString("base64");
    const first = request(imageUrl);
    const second = { ...request(), id: "other-request", tradeId: "other-trade", messages: [] };
    const original = deepFreeze([first, second]);
    const before = JSON.stringify(original);
    mocks.getMyPurchaseRequests.mockResolvedValue(original);

    const response = await GET();
    const text = await response.text();
    const expected = JSON.parse(before) as PurchaseRequest[];
    expected[0]!.messages![0]!.imageUrl = "/api/alpha-exchange/admin/trades/history-request/messages/receipt-message/attachment";
    expected[0]!.messages![3]!.imageUrl = "/api/alpha-exchange/admin/trades/history-request/messages/second-receipt/attachment";

    expect(response.status).toBe(200);
    expect(Buffer.byteLength(before)).toBeGreaterThan(8 * 1024 * 1024);
    expect(Buffer.byteLength(text)).toBeLessThan(20_000);
    expect(JSON.parse(text)).toEqual({ requests: expected });
    expect(JSON.stringify(original)).toBe(before);
    expect(mocks.getMyPurchaseRequests).toHaveBeenCalledExactlyOnceWith("actor-1", "owner");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(response.headers.get("Pragma")).toBe("no-cache");
  });

  it.each([
    "https://assets.example.test/evidence.jpg",
    "/uploads/evidence.webp",
    "/api/alpha-exchange/admin/trades/history-request/messages/receipt-message/attachment",
    "",
    undefined,
  ])("preserves an existing non-inline media reference: %s", async imageUrl => {
    const value = request();
    value.messages = [{ ...value.messages![0]!, imageUrl }];
    const original = deepFreeze([value]);
    const before = JSON.stringify(original);
    mocks.getMyPurchaseRequests.mockResolvedValue(original);
    const response = await GET();
    expect(await response.json()).toEqual({ requests: JSON.parse(before) });
    expect(JSON.stringify(original)).toBe(before);
  });

  it.each(["buyer", "approved_seller", "admin"] as const)(
    "preserves the full %s response without issuing owner-only attachment links", async role => {
      const user = actor(role);
      const original = deepFreeze([request()]);
      mocks.requireApiUser.mockResolvedValue({ user, unauthorized: null });
      mocks.getMyPurchaseRequests.mockResolvedValue(original);
      const response = await GET();
      const payload = await response.json();
      expect(payload).toEqual({ requests: original });
      expect(payload.requests[0].messages[0].imageUrl).toBe(SMALL_IMAGE);
      expect(JSON.stringify(payload)).not.toContain("/api/alpha-exchange/admin/trades/");
      expect(mocks.getMyPurchaseRequests).toHaveBeenCalledExactlyOnceWith(user.id, role);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    },
  );

  it("uses the canonical primary role, without treating a role-list hint as owner authorization", async () => {
    mocks.requireApiUser.mockResolvedValue({ user: { ...actor("admin"), roles: ["admin", "owner"] }, unauthorized: null });
    const original = deepFreeze([request()]);
    mocks.getMyPurchaseRequests.mockResolvedValue(original);
    expect(await (await GET()).json()).toEqual({ requests: original });
  });

  it("preserves a request with no messages and an empty collection", async () => {
    const value = request();
    delete value.messages;
    mocks.getMyPurchaseRequests.mockResolvedValueOnce([value]).mockResolvedValueOnce([]);
    expect(await (await GET()).json()).toEqual({ requests: [value] });
    expect(await (await GET()).json()).toEqual({ requests: [] });
  });

  it("returns the existing unauthenticated denial without verification or reading private data", async () => {
    const denial = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    mocks.requireApiUser.mockResolvedValue({ user: null, unauthorized: denial });
    expect(await GET()).toBe(denial);
    expect(mocks.requireMarketplaceVerificationForTrading).not.toHaveBeenCalled();
    expect(mocks.getMyPurchaseRequests).not.toHaveBeenCalled();
  });

  it("returns the existing email-verification denial before reading private data", async () => {
    const user = { ...actor(), emailVerified: false };
    const denial = NextResponse.json({ error: "Email verification required" }, { status: 403 });
    mocks.requireApiUser.mockResolvedValue({ user, unauthorized: null });
    mocks.requireMarketplaceVerificationForTrading.mockReturnValue(denial);
    expect(await GET()).toBe(denial);
    expect(mocks.requireMarketplaceVerificationForTrading).toHaveBeenCalledExactlyOnceWith(user);
    expect(mocks.getMyPurchaseRequests).not.toHaveBeenCalled();
  });

  it("preserves read failures instead of fabricating a successful empty collection", async () => {
    const failure = new Error("Synthetic repository unavailable");
    mocks.getMyPurchaseRequests.mockRejectedValue(failure);
    await expect(GET()).rejects.toBe(failure);
  });
});
