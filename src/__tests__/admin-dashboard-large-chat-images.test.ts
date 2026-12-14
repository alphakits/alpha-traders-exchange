import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser, UserRole } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => ({ publishRealtimeEvent: vi.fn() }));

import { getAdminPrepDashboardData, getMyPurchaseRequests, getOwnerDashboardChatAttachment, getOwnerPendingListingsDashboardData, getTradeRoomData, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";
import { ownerDashboardAttachmentHref, ownerDashboardPurchaseRequests } from "@/lib/owner-dashboard-media";

const SMALL_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9Wl8cAAAAASUVORK5CYII=", "base64");
const MIB = 1024 * 1024;
const NOW = "2026-11-27T12:00:00.000Z";

// A complete PNG with a valid large ancillary text chunk, not just a forged
// signature. This keeps the regression independent of image encoder packages.
function pngBytes(size: number) {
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

function user(id: string, role: UserRole): AlphaExchangeUser {
  return {
    id, role, roles: [role], fullName: id, email: `${id}@example.test`, passwordHash: "hash",
    whatsappNumber: "", sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    createdAt: NOW, updatedAt: NOW, emailVerified: true, onlineStatus: "online",
    availabilityStatus: "available", preferredNetworks: ["TRC20"], preferredPaymentMethods: ["Bank Transfer"],
    languages: ["English"], bio: "", profilePhotoUrl: "", sellerPrestigeRank: "bronze",
    lifetimeCompletedVolumeUsdt: 0, notificationPreferences: { inApp: true, email: false, sms: false },
  } as AlphaExchangeUser;
}

function install(imageUrl: string) {
  const db = {
    users: [user("owner", "owner"), user("buyer", "buyer"), user("seller", "approved_seller")],
    marketplaceListings: [{
      id: "pending-listing", sellerId: "seller", sellerDisplayName: "seller", availableAmount: "100",
      minOrderAmount: "10", maxOrderAmount: "100", price: "3.20", network: "TRC20", currency: "ILS",
      paymentMethods: ["Bank Transfer"], paymentMethod: "Bank Transfer", status: "draft",
      createdAt: NOW, updatedAt: NOW,
    }],
    purchaseRequests: [{
      id: "history-request", tradeId: "history-trade", buyerId: "buyer", sellerId: "seller", listingId: "pending-listing",
      buyerName: "buyer", buyerWhatsapp: "", usdtAmount: "100", pricePerUsdt: "3.20", fiatAmount: "320",
      currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", status: "completed",
      createdAt: NOW, updatedAt: NOW, completedAt: NOW, timeline: [],
      messages: [{
        id: "receipt-message", purchaseRequestId: "history-request", kind: "user", senderUserId: "buyer",
        senderRole: "buyer", message: "Payment receipt", createdAt: NOW, readByUserIds: [],
        imageUrl, imageMimeType: "image/png", imageName: "receipt.png",
      }],
    }],
    sellerApplications: [], commissionRecords: [], auditLogs: [], authSessions: [], passwordResetTokens: [],
    notifications: [], activityLog: [], disputes: [], sellerReports: [], trustSnapshots: [], trustScoreHistory: [],
    tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [], betaFeedback: [], betaAnnouncements: [],
    adminAnnouncementRuns: [], sellerReviews: [], __runtimeVersion: 0,
  } as unknown as AlphaExchangeDb;
  globalThis.__alphaExchangeMemorySnapshot = db as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
  return db;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("ALPHA_EXCHANGE_EVIDENCE_MAX_SIZE_MB", "8");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network access in isolated regression"); }));
});
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  invalidateAlphaExchangeStoreCache();
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
});

describe("admin dashboards with historical image attachments", () => {
  it("keeps listings and seller approvals readable with a valid 6 MiB historical image", async () => {
    const imageUrl = `data:image/png;base64,${pngBytes(6 * MIB).toString("base64")}`;
    const db = install(imageUrl);
    const dashboard = await getAdminPrepDashboardData("owner");
    expect(dashboard.listings.map(row => row.id)).toContain("pending-listing");
    expect(dashboard.approvedSellers.map(row => row.id)).toContain("seller");
    expect(dashboard.users.map(row => row.id)).toContain("buyer");
    expect(dashboard.purchaseRequests[0]?.messages?.[0]?.imageUrl).toBe(ownerDashboardAttachmentHref("history-request", "receipt-message"));
    expect(Buffer.byteLength(JSON.stringify(dashboard))).toBeLessThan(100_000);
    const beforeAttachmentRead = JSON.stringify(globalThis.__alphaExchangeMemorySnapshot);
    const attachment = await getOwnerDashboardChatAttachment({ requestId: "history-request", messageId: "receipt-message", actorUserId: "owner" });
    expect(attachment.buffer.toString("base64")).toBe(imageUrl.split(",")[1]);
    expect(JSON.stringify(globalThis.__alphaExchangeMemorySnapshot)).toBe(beforeAttachmentRead);
    const room = await getTradeRoomData({ purchaseRequestId: "history-request", actorUserId: "owner", actorRole: "owner", strongConsistency: true, ownerHistory: true, markMessagesRead: false });
    expect(room.messages[0]?.imageUrl).toBe(imageUrl);
    const pending = await getOwnerPendingListingsDashboardData("owner");
    expect(pending.allListings.map(row => row.id)).toContain("pending-listing");
    expect(Buffer.byteLength(JSON.stringify(pending))).toBeLessThan(100_000);
    expect(pending.purchaseRequests).toEqual([{ id: "history-request", sellerId: "seller", status: "completed" }]);
    expect(db.purchaseRequests[0]!.messages![0]!.imageUrl).toBe(imageUrl);
    expect((await getOwnerDashboardChatAttachment({ requestId: "history-request", messageId: "receipt-message", actorUserId: "owner" })).buffer.toString("base64")).toBe(imageUrl.split(",")[1]);
    for (const [id, role] of [["buyer", "buyer"], ["seller", "approved_seller"]] as const) {
      const requests = await getMyPurchaseRequests(id, role);
      expect(requests[0]?.messages?.[0]?.imageUrl?.length).toBe(imageUrl.length);
    }
  });

  it("preserves a permitted 8 MiB image in historical dashboard data", async () => {
    const imageUrl = `data:image/png;base64,${pngBytes(8 * MIB).toString("base64")}`;
    install(imageUrl);
    const dashboard = await getAdminPrepDashboardData("owner");
    expect(dashboard.purchaseRequests[0]?.messages?.[0]?.imageUrl).toBe(ownerDashboardAttachmentHref("history-request", "receipt-message"));
    expect(Buffer.byteLength(JSON.stringify(dashboard))).toBeLessThan(100_000);
    expect(dashboard.listings).toHaveLength(1);
    expect(dashboard.approvedSellers).toHaveLength(1);
    const pending = await getOwnerPendingListingsDashboardData("owner");
    expect(Buffer.byteLength(JSON.stringify(pending))).toBeLessThan(100_000);
    expect(pending.purchaseRequests).toEqual([{ id: "history-request", sellerId: "seller", status: "completed" }]);
  });

  it.each(["oversize", "invalid-base64", "wrong-signature"] as const)("rejects the %s historical attachment while keeping approvals available", async kind => {
    const imageUrl = kind === "oversize"
      ? `data:image/png;base64,${pngBytes(9 * MIB).toString("base64")}`
      : kind === "invalid-base64" ? `data:image/png;base64,${pngBytes(6 * MIB).toString("base64")}!`
      : "data:image/png;base64," + Buffer.from("not an image").toString("base64");
    install(imageUrl);
    const dashboard = await getAdminPrepDashboardData("owner");
    expect(dashboard.purchaseRequests[0]?.messages?.[0]?.imageUrl).toBeUndefined();
    expect(dashboard.listings.map(row => row.id)).toContain("pending-listing");
    expect(dashboard.approvedSellers.map(row => row.id)).toContain("seller");
  });
});

describe("owner dashboard attachment preservation and authorization", () => {
  const image = () => `data:image/png;base64,${SMALL_PNG.toString("base64")}`;
  const input = () => ({ requestId: "history-request", messageId: "receipt-message", actorUserId: "owner" });

  it("changes only the response image reference while retaining all messages, fields and original bytes", () => {
    const db = install(image());
    const original = JSON.stringify(db.purchaseRequests);
    const projected = ownerDashboardPurchaseRequests(db.purchaseRequests);
    expect(projected).toHaveLength(db.purchaseRequests.length);
    expect(projected[0]?.messages).toHaveLength(db.purchaseRequests[0]!.messages!.length);
    expect(projected[0]).toEqual({
      ...db.purchaseRequests[0],
      messages: db.purchaseRequests[0]!.messages!.map(message => ({ ...message,
        imageUrl: ownerDashboardAttachmentHref("history-request", "receipt-message"),
      })),
    });
    expect(JSON.stringify(db.purchaseRequests)).toBe(original);
  });

  it("references a validated inline image with surrounding whitespace without altering its canonical bytes", async () => {
    const db = install("  " + image() + "  ");
    const original = db.purchaseRequests[0]!.messages![0]!.imageUrl;
    const dashboard = await getAdminPrepDashboardData("owner");
    expect(dashboard.purchaseRequests[0]!.messages![0]!.imageUrl).toBe(ownerDashboardAttachmentHref("history-request", "receipt-message"));
    expect(db.purchaseRequests[0]!.messages![0]!.imageUrl).toBe(original);
    expect((await getOwnerDashboardChatAttachment(input())).buffer).toEqual(SMALL_PNG);
  });

  it.each(["admin", "buyer", "approved_seller"] as const)("denies a canonical %s even if a caller claims owner access", async role => {
    const db = install(image());
    db.users[0]!.role = role; db.users[0]!.roles = [role];
    await expect(getOwnerDashboardChatAttachment(input())).rejects.toMatchObject({ status: 403 });
  });

  it("denies a disabled owner", async () => {
    const db = install(image()); db.users[0]!.disabled = true;
    await expect(getOwnerDashboardChatAttachment(input())).rejects.toMatchObject({ status: 403 });
  });

  it.each(["missing", "cross-request", "duplicate", "external-url", "svg", "wrong-mime", "wrong-signature", "invalid-base64"] as const)(
    "refuses %s media without changing canonical state", async kind => {
      const db = install(image());
      const message = db.purchaseRequests[0]!.messages![0]!;
      if (kind === "missing") message.id = "another-message";
      if (kind === "cross-request") message.purchaseRequestId = "other-request";
      if (kind === "duplicate") db.purchaseRequests[0]!.messages!.push({ ...message });
      if (kind === "external-url") message.imageUrl = "https://external.example/image.png";
      if (kind === "svg") { message.imageUrl = "data:image/svg+xml;base64,PHN2Zy8+"; message.imageMimeType = "image/svg+xml"; }
      if (kind === "wrong-mime") message.imageMimeType = "image/jpeg";
      if (kind === "wrong-signature") message.imageUrl = "data:image/png;base64," + Buffer.from("<script>private</script>").toString("base64");
      if (kind === "invalid-base64") message.imageUrl += "!";
      const before = JSON.stringify(db);
      await expect(getOwnerDashboardChatAttachment(input())).rejects.toMatchObject({ status: 404 });
      expect(JSON.stringify(db)).toBe(before);
    });

  it("does not resolve another trade or path as the requested attachment", async () => {
    install(image());
    await expect(getOwnerDashboardChatAttachment({ ...input(), requestId: "another-request" })).rejects.toMatchObject({ status: 404 });
    await expect(getOwnerDashboardChatAttachment({ ...input(), messageId: "../receipt-message" })).rejects.toMatchObject({ status: 404 });
  });
});
