// Synthetic quote for lifecycle tests; feed failures and price boundaries have separate coverage.
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.05, getUsdtIlsReferenceRate: async () => 4 }));

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({
  getRuntimePostgresPool: () => null,
}));

import {
  addSellerBankAccount,
  closePurchaseRequestManually,
  createMarketplaceListing,
  deleteSellerBankAccount,
  getTradeRoomData,
  getTradeRoomBankDetails,
  getSellerBankAccountsForUser,
  invalidateAlphaExchangeStoreCache,
  runAlphaExchangeMaintenance,
  runTradeActionReminders,
  TRADE_ACTION_REMINDER_INTERVAL_MS,
  updateSellerBankAccount,
  updateMarketplaceListingForSeller,
  updatePurchaseRequestStatus,
} from "@/lib/alpha-exchange-store";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import * as tradeRealtime from "@/lib/realtime";

const SELLER_ID = "seller-1";
const BUYER_ID = "buyer-1";
const OUTSIDER_ID = "outsider-1";

function createUser(id: string, role: "approved_seller" | "buyer" | "admin" | "owner") {
  const now = new Date().toISOString();
  return {
    id,
    fullName: id,
    email: `${id}@example.com`,
    passwordHash: "hash",
    whatsappNumber: "+972500000000",
    role,
    roles: role === "admin" || role === "owner" ? [role, "buyer"] : [role],
    sellerStatus: role === "approved_seller" ? "approved_seller" : "buyer",
    availabilityStatus: "available",
    onlineStatus: "online",
    createdAt: now,
    updatedAt: now,
    preferredNetworks: ["TRC20"],
    preferredPaymentMethods: ["Bank Transfer"],
    profilePhotoUrl: "",
    languages: ["English"],
    bio: "",
    country: "Israel",
    city: "",
    coverBannerUrl: "",
    isFeaturedSeller: false,
    isProfileHidden: false,
    notificationPreferences: { inApp: true, email: false, sms: false },
    emailVerified: true,
    emailVerifiedAt: now,
    verifiedPhone: "+972500000000",
    phoneVerifiedAt: now,
    lifetimeCompletedVolumeUsdt: 0,
    sellerPrestigeRank: "bronze",
    sellerPromotionHistory: [],
    sellerAchievements: [],
  };
}

function seedDb(): AlphaExchangeDb & { __runtimeVersion: number } {
  return {
    users: [
      createUser(SELLER_ID, "approved_seller"),
      createUser(BUYER_ID, "buyer"),
      createUser(OUTSIDER_ID, "buyer"),
    ] as AlphaExchangeDb["users"],
    sellerApplications: [],
    marketplaceListings: [],
    purchaseRequests: [],
    commissionRecords: [],
    auditLogs: [],
    authSessions: [],
    passwordResetTokens: [],
    notifications: [],
    activityLog: [],
    disputes: [],
    sellerReports: [],
    trustSnapshots: [],
    trustScoreHistory: [],
    tradeEvidenceFiles: [],
    privateBetaInvites: [],
    privateBetaInviteUses: [],
    betaFeedback: [],
    betaAnnouncements: [],
    adminAnnouncementRuns: [],
    sellerReviews: [],
    __runtimeVersion: 0,
  };
}

function currentSnapshot() {
  return globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
}

function seedAcceptedBankTransferTrade(requestId = "req-1") {
  const now = new Date().toISOString();
  const snapshot = currentSnapshot();
  const seller = snapshot.users.find((user) => user.id === SELLER_ID);
  if (!seller) throw new Error("seller fixture missing");

  (seller as { sellerBankAccounts?: unknown[] }).sellerBankAccounts = [
    {
      id: "bank-1",
      sellerId: SELLER_ID,
      accountHolderName: "Seller One",
      bankName: "Bank Hapoalim",
      branchNumber: "123",
      accountNumber: "1234567890",
      accountLast4: "7890",
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  snapshot.purchaseRequests.push({
    id: requestId,
    listingId: "listing-1",
    buyerId: BUYER_ID,
    buyerName: "Buyer",
    buyerWhatsapp: "+972500000000",
    buyerNotes: "",
    sellerId: SELLER_ID,
    usdtAmount: "250",
    fiatAmount: "900",
    currency: "ILS",
    network: "TRC20",
    paymentMethod: "Bank Transfer",
    status: "accepted",
    sellerBankAccountId: "bank-1",
    timeline: [],
    createdAt: now,
    updatedAt: now,
  } as never);
}

describe("seller bank accounts and trade guardrails", () => {
  beforeEach(() => {
    globalThis.__alphaExchangeMemorySnapshot = seedDb() as never;
    globalThis.__alphaExchangeMemoryEvidenceContent = undefined as never;
    globalThis.__alphaExchangeRepositoryPromise = undefined as never;
    invalidateAlphaExchangeStoreCache();
  });

  it("loads only the seller account for bank settings and preserves masking", async () => {
    seedAcceptedBankTransferTrade();
    const repository = await getAlphaExchangeRepository();
    const fullRead = vi.spyOn(repository, "loadSnapshot").mockRejectedValue(new Error("Full snapshot must not be loaded"));
    try {
      const accounts = await getSellerBankAccountsForUser(SELLER_ID);
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({ id: "bank-1", accountLast4: "7890" });
      expect(accounts[0]).not.toHaveProperty("accountNumber");
      expect(fullRead).not.toHaveBeenCalled();
    } finally {
      fullRead.mockRestore();
    }
  });

  function listingInput(paymentMethods: string[]) {
    return {
      sellerId: SELLER_ID, sellerDisplayName: "Seller One", actorUserId: SELLER_ID,
      availableAmount: "1000", price: "3.10", currency: "ILS", network: "TRC20" as const,
      paymentMethods, bankName: paymentMethods.includes("Cardless ATM Withdrawal") || paymentMethods.includes("Bank Transfer") ? "Bank Hapoalim" : undefined,
      minimumTrade: "200", maximumTrade: "1000", responseTime: "5 min", acceptedCommissionPolicy: true,
    };
  }

  it.each([
    ["Face-to-Face (Meet in Person)"],
    ["Cardless ATM Withdrawal"],
    ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
  ])("creates and edits a cash listing without any saved bank account: %s", async (...methods) => {
    const listing = await createMarketplaceListing({ ...listingInput(methods), bankAccountId: "unused-stale-account" });
    expect(listing.paymentMethods).toEqual(methods);
    expect(listing.bankAccountId).toBeUndefined();
    const edited = await updateMarketplaceListingForSeller({
      listingId: listing.id, sellerId: SELLER_ID, actorUserId: SELLER_ID,
      paymentMethods: methods, sellerDescription: "Available this evening.",
    });
    expect(edited.bankAccountId).toBeUndefined();
    expect(edited.sellerDescription).toBe("Available this evening.");
  });

  it.each([
    ["Bank Transfer"],
    ["Bank Transfer", "Face-to-Face (Meet in Person)"],
    ["Bank Transfer", "Cardless ATM Withdrawal"],
    ["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"],
  ])("requires a saved bank account whenever Bank Transfer is included: %s", async (...methods) => {
    await expect(createMarketplaceListing(listingInput(methods))).rejects.toThrow("Save a bank account");
    const account = await addSellerBankAccount({
      sellerId: SELLER_ID, actorUserId: SELLER_ID, accountHolderName: "Seller One",
      bankName: "Bank Hapoalim", branchNumber: "123", accountNumber: "1234567890", isDefault: true,
    });
    const listing = await createMarketplaceListing({ ...listingInput(methods), bankAccountId: account.id });
    expect(listing.bankAccountId).toBe(account.id);
  });

  it("enforces the bank count on create and edit according to the listing payment methods", async () => {
    const account = await addSellerBankAccount({
      sellerId: SELLER_ID, actorUserId: SELLER_ID, accountHolderName: "Seller One",
      bankName: "Bank Hapoalim", branchNumber: "123", accountNumber: "1234567890",
    });
    const three = "Bank Hapoalim, Bank Leumi, Discount";
    const four = three + ", Yahav";
    const transfer = { ...listingInput(["Bank Transfer"]), bankAccountId: account.id };
    await expect(createMarketplaceListing({ ...transfer, bankName: four })).rejects.toThrow("no more than 3");
    await expect(createMarketplaceListing({ ...listingInput(["Cardless ATM Withdrawal"]), bankName: three })).rejects.toThrow("no more than 2");
    const listing = await createMarketplaceListing({ ...transfer, bankName: three });
    expect(listing.bankName).toBe(three);
    const edit = { listingId: listing.id, sellerId: SELLER_ID, actorUserId: SELLER_ID };
    const newThree = "Bank Hapoalim, Bank Leumi, Yahav";
    expect((await updateMarketplaceListingForSeller({ ...edit, bankName: newThree })).bankName).toBe(newThree);
    await expect(updateMarketplaceListingForSeller({ ...edit, bankName: four })).rejects.toThrow("no more than 3");
    await expect(updateMarketplaceListingForSeller({ ...edit, paymentMethods: ["Cardless ATM Withdrawal"] })).rejects.toThrow("no more than 2");
    expect(currentSnapshot().marketplaceListings.find(item => item.id === listing.id)?.bankName).toBe(newThree);
  });

  it("validates a newly enabled Bank Transfer and unlinks the account when it is removed", async () => {
    const methods = ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"];
    const listing = await createMarketplaceListing(listingInput(methods));
    const edit = { listingId: listing.id, sellerId: SELLER_ID, actorUserId: SELLER_ID };
    await expect(updateMarketplaceListingForSeller({
      ...edit, paymentMethods: [...methods, "Bank Transfer"],
    })).rejects.toThrow("Save a bank account");
    expect(currentSnapshot().marketplaceListings.find((entry) => entry.id === listing.id)?.paymentMethods).toEqual(methods);
    const account = await addSellerBankAccount({
      sellerId: SELLER_ID, actorUserId: SELLER_ID, accountHolderName: "Seller One",
      bankName: "Bank Hapoalim", branchNumber: "123", accountNumber: "1234567890", isDefault: true,
    });
    const bankListing = await updateMarketplaceListingForSeller({
      ...edit, paymentMethods: [...methods, "Bank Transfer"], bankAccountId: account.id,
    });
    expect(bankListing.bankAccountId).toBe(account.id);
    const cashListing = await updateMarketplaceListingForSeller({ ...edit, paymentMethods: methods });
    expect(cashListing.bankAccountId).toBeUndefined();
    await deleteSellerBankAccount({ sellerId: SELLER_ID, actorUserId: SELLER_ID, bankAccountId: account.id });
    const faceToFaceListing = await updateMarketplaceListingForSeller({
      ...edit, paymentMethods: ["Face-to-Face (Meet in Person)"],
    });
    expect(faceToFaceListing.bankAccountId).toBeUndefined();
    expect(faceToFaceListing.bankName).toBeUndefined();
  });

  it("enforces max 3 bank accounts and blocks deleting linked active listing account", async () => {
    const first = await addSellerBankAccount({
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      accountHolderName: "Seller One",
      bankName: "Bank Hapoalim",
      branchNumber: "123",
      accountNumber: "1234567890",
      isDefault: true,
    });

    await addSellerBankAccount({
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      accountHolderName: "Seller One",
      bankName: "Bank Leumi",
      branchNumber: "456",
      accountNumber: "9876543210",
      isDefault: false,
    });

    await addSellerBankAccount({
      sellerId: SELLER_ID, actorUserId: SELLER_ID, accountHolderName: "Seller One",
      bankName: "Yahav", branchNumber: "789", accountNumber: "5678901234",
    });
    expect(await getSellerBankAccountsForUser(SELLER_ID)).toHaveLength(3);

    await expect(
      addSellerBankAccount({
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        accountHolderName: "Seller One",
        bankName: "Discount",
        branchNumber: "888",
        accountNumber: "1111222233",
      }),
    ).rejects.toThrow("You can save up to 3 bank accounts.");

    await createMarketplaceListing({
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      availableAmount: "1000",
      price: "3.10",
      currency: "ILS",
      network: "TRC20",
      paymentMethods: ["Bank Transfer"],
      bankAccountId: first.id,
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      responseTime: "5 min",
      acceptedCommissionPolicy: true,
      actorUserId: SELLER_ID,
    });

    await expect(
      deleteSellerBankAccount({
        sellerId: SELLER_ID,
        actorUserId: SELLER_ID,
        bankAccountId: first.id,
      }),
    ).rejects.toThrow("linked to active trades or listings");
  });

  it("lets the buyer inspect the linked bank details before accepting a pending request", async () => {
    seedAcceptedBankTransferTrade();
    currentSnapshot().purchaseRequests[0].status = "pending";
    const details = await getTradeRoomBankDetails({ purchaseRequestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer" });
    expect(details).toMatchObject({ accountNumber: "1234567890", branchNumber: "123", accountHolderName: "" });
    expect(currentSnapshot().purchaseRequests[0].status).toBe("pending");
    expect(currentSnapshot().purchaseRequests[0].paymentSentAt).toBeUndefined();
    expect(currentSnapshot().auditLogs.filter(log => log.action === "trade_bank_details_revealed")).toHaveLength(1);
  });

  it("does not let manual close bypass the buyer's pending bank-disclosure cancellation lock", async () => {
    seedAcceptedBankTransferTrade();
    currentSnapshot().purchaseRequests[0].status = "pending";
    await getTradeRoomBankDetails({ purchaseRequestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer" });
    await expect(updatePurchaseRequestStatus({
      requestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer", nextStatus: "cancelled",
    })).rejects.toMatchObject({ code: "buyer-cancellation-locked" });
    const before = structuredClone(currentSnapshot());

    await expect(closePurchaseRequestManually({
      requestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer", reason: "Buyer requested close",
    })).rejects.toThrow(/Only the seller can cancel/);

    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
    expect(currentSnapshot().auditLogs).toEqual(before.auditLogs);
    expect(currentSnapshot().notifications).toEqual(before.notifications);
  });

  it("rechecks the buyer's bank-disclosure lock when disclosure wins the manual-close commit race", async () => {
    seedAcceptedBankTransferTrade();
    currentSnapshot().purchaseRequests[0].status = "pending";
    const repository = await getAlphaExchangeRepository();
    const publish = vi.fn<(event: Parameters<typeof tradeRealtime.publishRealtimeEvent>[0]) => void>();
    const stopRealtimeObservation = tradeRealtime.subscribeRealtimeEvents(publish);
    const saveSnapshot = repository.saveSnapshot.bind(repository);
    const saveSpy = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
      const canonical = currentSnapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      const now = new Date(Date.now() + 1_000).toISOString();
      Object.assign(canonical.purchaseRequests[0], {
        sensitivePaymentKind: "bank_details", sensitivePaymentSharedAt: now, updatedAt: now,
      });
      canonical.__runtimeVersion += 1;
      return saveSnapshot(incoming, options);
    });
    try {
      await expect(closePurchaseRequestManually({
        requestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer", reason: "Buyer requested close",
      })).rejects.toThrow(/Only the seller can cancel/);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      saveSpy.mockRestore();
      stopRealtimeObservation();
    }
    expect(currentSnapshot().purchaseRequests[0]).toMatchObject({ status: "pending", sensitivePaymentKind: "bank_details" });
    expect(currentSnapshot().purchaseRequests[0].closedAt).toBeUndefined();
    expect(currentSnapshot().notifications.some(item => item.title === "Trade closed")).toBe(false);
  });

  it("keeps unpaid seller manual closure available after buyer bank disclosure", async () => {
    seedAcceptedBankTransferTrade();
    currentSnapshot().purchaseRequests[0].status = "pending";
    await getTradeRoomBankDetails({ purchaseRequestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer" });
    await expect(closePurchaseRequestManually({
      requestId: "req-1", actorUserId: SELLER_ID, actorRole: "approved_seller", reason: "Buyer requested seller cancellation",
    })).resolves.toMatchObject({ status: "cancelled", closedByUserId: SELLER_ID });
  });

  it.each(["payment marker", "ATM disclosure", "stored evidence"] as const)("blocks both participants from manually closing a stale pending trade with %s", async progress => {
    seedAcceptedBankTransferTrade();
    const request = currentSnapshot().purchaseRequests[0];
    request.status = "pending";
    if (progress === "payment marker") request.paymentSentAt = request.updatedAt;
    if (progress === "ATM disclosure") Object.assign(request, { sensitivePaymentKind: "cardless_code", sensitivePaymentSharedAt: request.updatedAt });
    if (progress === "stored evidence") currentSnapshot().tradeEvidenceFiles.push({
      id: "payment-proof", purchaseRequestId: request.id, side: "buyer", uploadedByUserId: BUYER_ID,
      uploadedAt: request.updatedAt, fileName: "payment.png", mimeType: "image/png", sizeBytes: 68,
      storagePath: "evidence/payment.png", status: "uploaded",
    });
    const before = structuredClone(currentSnapshot());
    for (const [actorUserId, actorRole] of [[BUYER_ID, "buyer"], [SELLER_ID, "approved_seller"]] as const) {
      await expect(closePurchaseRequestManually({ requestId: request.id, actorUserId, actorRole, reason: "Attempted close" }))
        .rejects.toThrow(/payment or transfer progress/);
    }
    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
    expect(currentSnapshot().tradeEvidenceFiles).toEqual(before.tradeEvidenceFiles);
    expect(currentSnapshot().auditLogs).toEqual(before.auditLogs);
  });

  it.each(["evidence", "revoked admin"] as const)("rechecks %s at manual-close commit even without a request timestamp change", async change => {
    seedAcceptedBankTransferTrade();
    const actorUserId = change === "revoked admin" ? "admin-1" : BUYER_ID;
    if (change === "revoked admin") currentSnapshot().users.push(createUser(actorUserId, "admin") as never);
    else currentSnapshot().purchaseRequests[0].status = "pending";
    const before = structuredClone(currentSnapshot().purchaseRequests[0]);
    const repository = await getAlphaExchangeRepository();
    const saveSnapshot = repository.saveSnapshot.bind(repository);
    const publish = vi.fn<(event: Parameters<typeof tradeRealtime.publishRealtimeEvent>[0]) => void>();
    const stopRealtimeObservation = tradeRealtime.subscribeRealtimeEvents(publish);
    const saveSpy = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
      const canonical = currentSnapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      if (change === "evidence") canonical.tradeEvidenceFiles.push({
        id: "late-proof", purchaseRequestId: before.id, side: "buyer", uploadedByUserId: BUYER_ID,
        uploadedAt: before.updatedAt, fileName: "payment.png", mimeType: "image/png", sizeBytes: 68,
        storagePath: "evidence/payment.png", status: "uploaded",
      });
      else Object.assign(canonical.users.find(user => user.id === actorUserId)!, { role: "buyer", roles: ["buyer"] });
      canonical.__runtimeVersion += 1;
      return saveSnapshot(incoming, options);
    });
    try {
      await expect(closePurchaseRequestManually({
        requestId: before.id, actorUserId, actorRole: change === "revoked admin" ? "admin" : "buyer", reason: "Attempted close",
      })).rejects.toThrow(change === "evidence" ? /payment or transfer progress/ : /not allowed/);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      saveSpy.mockRestore();
      stopRealtimeObservation();
    }
    expect(currentSnapshot().purchaseRequests[0]).toEqual(before);
    expect(currentSnapshot().auditLogs.some(log => log.action === "trade_closed_manually")).toBe(false);
    expect(currentSnapshot().notifications.some(item => item.title === "Trade closed")).toBe(false);
  });

  it.each(["admin", "owner"] as const)("rejects a forged %s role at the manual-close boundary", async actorRole => {
    seedAcceptedBankTransferTrade();
    await expect(closePurchaseRequestManually({
      requestId: "req-1", actorUserId: OUTSIDER_ID, actorRole, reason: "Attempted override",
    })).rejects.toThrow(/not allowed/);
    expect(currentSnapshot().purchaseRequests[0].status).toBe("accepted");
  });

  it("does not announce listing expiry when a payment race prevents manual closure", async () => {
    seedAcceptedBankTransferTrade();
    const request = currentSnapshot().purchaseRequests[0];
    currentSnapshot().users.push(createUser("admin-1", "admin") as never, createUser("owner-1", "owner") as never);
    currentSnapshot().marketplaceListings.push({
      id: request.listingId, sellerId: SELLER_ID, sellerDisplayName: "Seller", originalAmount: "1000", availableAmount: "1000",
      price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: ["Bank Transfer"],
      minimumTrade: "200", maximumTrade: "1000", status: "matched", approvalStatus: "approved",
      activeTradeRequestId: request.id, lockedAt: request.updatedAt, expiresAt: "2020-01-01T00:00:00.000Z",
      createdAt: request.createdAt, updatedAt: request.updatedAt,
    } as never);
    const before = structuredClone(currentSnapshot());
    const repository = await getAlphaExchangeRepository();
    const saveSnapshot = repository.saveSnapshot.bind(repository);
    const publish = vi.fn<(event: Parameters<typeof tradeRealtime.publishRealtimeEvent>[0]) => void>();
    const stopRealtimeObservation = tradeRealtime.subscribeRealtimeEvents(publish);
    const saveSpy = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
      const canonical = currentSnapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      canonical.tradeEvidenceFiles.push({
        id: "racing-proof", purchaseRequestId: request.id, side: "buyer", uploadedByUserId: BUYER_ID,
        uploadedAt: request.updatedAt, fileName: "payment.png", mimeType: "image/png", sizeBytes: 68,
        storagePath: "evidence/payment.png", status: "uploaded",
      });
      canonical.__runtimeVersion += 1;
      return saveSnapshot(incoming, options);
    });
    try {
      await expect(closePurchaseRequestManually({
        requestId: request.id, actorUserId: "admin-1", actorRole: "admin", reason: "Attempted close",
      })).rejects.toThrow(/payment or transfer progress/);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      saveSpy.mockRestore();
      stopRealtimeObservation();
    }
    expect(currentSnapshot().purchaseRequests).toEqual(before.purchaseRequests);
    expect(currentSnapshot().marketplaceListings).toEqual(before.marketplaceListings);
    expect(currentSnapshot().notifications).toEqual(before.notifications);
  });

  it("keeps a member's bank account-holder name private from an ordinary admin", async () => {
    seedAcceptedBankTransferTrade();
    currentSnapshot().users.push(createUser("admin-1", "admin") as never);
    const details = await getTradeRoomBankDetails({ purchaseRequestId: "req-1", actorUserId: "admin-1", actorRole: "admin" });
    expect(details.accountHolderName).toBe("");
  });

  it.each(["counter_offer", "amount_correction"] as const)("blocks bank disclosure for both participants while a %s is pending", async kind => {
    seedAcceptedBankTransferTrade();
    const request = currentSnapshot().purchaseRequests[0];
    if (kind === "counter_offer") request.status = "pending";
    request.termsProposal = { id: "proposal-1", kind, status: "pending", usdtAmount: "250",
      fiatAmount: "950.00", pricePerUsdt: "3.80", createdAt: request.updatedAt };

    for (const [actorUserId, actorRole] of [[BUYER_ID, "buyer"], [SELLER_ID, "approved_seller"]] as const) {
      await expect(getTradeRoomBankDetails({ purchaseRequestId: request.id, actorUserId, actorRole }))
        .rejects.toThrow("only after the proposed terms");
      const room = await getTradeRoomData({ purchaseRequestId: request.id, actorUserId, actorRole,
        markMessagesRead: false, strongConsistency: true });
      expect(room.request.sellerBankAccountId).toBeUndefined();
      expect(room.request.termsProposal?.id).toBe("proposal-1");
    }
    expect(currentSnapshot().purchaseRequests[0].sensitivePaymentSharedAt).toBeUndefined();
    expect(currentSnapshot().auditLogs.some(entry => entry.action === "trade_bank_details_revealed")).toBe(false);
  });

  it.each(["accepted", "declined", "withdrawn"] as const)("restores bank disclosure after a proposal is %s", async status => {
    seedAcceptedBankTransferTrade();
    const request = currentSnapshot().purchaseRequests[0];
    request.termsProposal = { id: "proposal-1", kind: "amount_correction", status, usdtAmount: "250",
      fiatAmount: "900.00", pricePerUsdt: "3.60", createdAt: request.createdAt, resolvedAt: request.updatedAt };
    await expect(getTradeRoomBankDetails({ purchaseRequestId: request.id, actorUserId: BUYER_ID, actorRole: "buyer" }))
      .resolves.toMatchObject({ accountNumber: "1234567890" });
  });

  it.each(["admin", "owner"] as const)("preserves %s bank inspection while participant payment instructions are paused", async actorRole => {
    seedAcceptedBankTransferTrade();
    const actorUserId = `${actorRole}-1`;
    currentSnapshot().users.push(createUser(actorUserId, actorRole) as never);
    const request = currentSnapshot().purchaseRequests[0];
    request.termsProposal = { id: "proposal-1", kind: "amount_correction", status: "pending", usdtAmount: "250",
      fiatAmount: "950.00", pricePerUsdt: "3.80", createdAt: request.updatedAt };
    await expect(getTradeRoomBankDetails({ purchaseRequestId: request.id, actorUserId, actorRole }))
      .resolves.toMatchObject({ accountNumber: "1234567890" });
    expect(currentSnapshot().purchaseRequests[0].sensitivePaymentSharedAt).toBeUndefined();
    await expect(getTradeRoomBankDetails({ purchaseRequestId: request.id, actorUserId: BUYER_ID, actorRole: "buyer" }))
      .rejects.toThrow("only after the proposed terms");
  });

  it("rechecks a newly submitted proposal when it races bank disclosure", async () => {
    seedAcceptedBankTransferTrade("req-racing-proposal");
    currentSnapshot().purchaseRequests[0].status = "pending";
    const repository = await getAlphaExchangeRepository();
    const saveSnapshot = repository.saveSnapshot.bind(repository);
    const saveSpy = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
      const canonical = currentSnapshot() as AlphaExchangeDb & { __runtimeVersion: number };
      const request = canonical.purchaseRequests[0];
      request.updatedAt = new Date(Date.now() + 1_000).toISOString();
      request.termsProposal = { id: "racing-proposal", kind: "counter_offer", status: "pending", usdtAmount: "250",
        fiatAmount: "950.00", pricePerUsdt: "3.80", createdAt: request.updatedAt };
      canonical.__runtimeVersion += 1;
      return saveSnapshot(incoming, options);
    });
    try {
      await expect(getTradeRoomBankDetails({ purchaseRequestId: "req-racing-proposal", actorUserId: BUYER_ID, actorRole: "buyer" }))
        .rejects.toThrow("only after the proposed terms");
    } finally {
      saveSpy.mockRestore();
    }
    const request = currentSnapshot().purchaseRequests[0];
    expect(request.termsProposal?.id).toBe("racing-proposal");
    expect(request.sensitivePaymentSharedAt).toBeUndefined();
    expect(request.timeline.some(entry => entry.type === "bank_details_revealed")).toBe(false);
    expect(currentSnapshot().auditLogs.some(entry => entry.action === "trade_bank_details_revealed")).toBe(false);
  });

  it("reveals bank details only to trade participants after accept and logs reveal once in short window", async () => {
    seedAcceptedBankTransferTrade();

    const firstReveal = await getTradeRoomBankDetails({
      purchaseRequestId: "req-1",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    });
    expect(firstReveal.accountNumber).toBe("1234567890");

    await getTradeRoomBankDetails({
      purchaseRequestId: "req-1",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    });

    const request = currentSnapshot().purchaseRequests.find((item) => item.id === "req-1");
    const revealEvents = (request?.timeline ?? []).filter((event) => event.type === "bank_details_revealed");
    expect(revealEvents).toHaveLength(1);

    await expect(
      getTradeRoomBankDetails({
        purchaseRequestId: "req-1",
        actorUserId: OUTSIDER_ID,
        actorRole: "buyer",
      }),
    ).rejects.toThrow("not allowed");
  });

  it("keeps accepted bank-transfer instructions immutable for the buyer", async () => {
    seedAcceptedBankTransferTrade("req-immutable-bank");
    const before = await getTradeRoomBankDetails({
      purchaseRequestId: "req-immutable-bank",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    });

    await expect(updateSellerBankAccount({
      sellerId: SELLER_ID,
      actorUserId: SELLER_ID,
      bankAccountId: "bank-1",
      accountHolderName: "Different Recipient",
      bankName: "Bank Leumi",
      branchNumber: "999",
      accountNumber: "9999999999",
    })).rejects.toThrow("locked to an active trade");

    const after = await getTradeRoomBankDetails({
      purchaseRequestId: "req-immutable-bank",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    });
    expect(after).toMatchObject({
      accountHolderName: before.accountHolderName,
      bankName: before.bankName,
      branchNumber: before.branchNumber,
      accountNumber: before.accountNumber,
    });
  });

  it("never reveals bank details from a cached trade state after another instance cancels it", async () => {
    seedAcceptedBankTransferTrade("req-stale-bank-details");

    // Warm the ordinary read cache with the accepted state, then emulate a
    // different instance committing cancellation at the next repository version.
    await getTradeRoomData({
      purchaseRequestId: "req-stale-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      markMessagesRead: false,
    });
    const canonical = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb & { __runtimeVersion: number };
    const requestIndex = canonical.purchaseRequests.findIndex((request) => request.id === "req-stale-bank-details");
    canonical.purchaseRequests[requestIndex] = {
      ...canonical.purchaseRequests[requestIndex],
      status: "cancelled",
      updatedAt: new Date(Date.now() + 1_000).toISOString(),
    } as AlphaExchangeDb["purchaseRequests"][number];
    canonical.__runtimeVersion += 1;

    await expect(getTradeRoomBankDetails({
      purchaseRequestId: "req-stale-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    })).rejects.toThrow("only for an active Bank Transfer request");

    const committed = currentSnapshot().purchaseRequests.find((request) => request.id === "req-stale-bank-details");
    expect(committed?.status).toBe("cancelled");
    expect(committed?.timeline.some((entry) => entry.type === "bank_details_revealed")).toBe(false);
  });

  it("never reveals a linked bank account when this trade selected a different payment rail", async () => {
    seedAcceptedBankTransferTrade("req-atm-bank-details");
    const request = currentSnapshot().purchaseRequests.find((item) => item.id === "req-atm-bank-details");
    if (!request) throw new Error("trade fixture missing");
    request.paymentMethod = "Cardless ATM Withdrawal";

    await expect(getTradeRoomBankDetails({
      purchaseRequestId: "req-atm-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    })).rejects.toThrow("only for an active Bank Transfer request");

    const room = await getTradeRoomData({
      purchaseRequestId: "req-atm-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      markMessagesRead: false,
      strongConsistency: true,
    });
    expect(room.request.sellerBankAccountId).toBeUndefined();
    expect(currentSnapshot().auditLogs.some((entry) => entry.action === "trade_bank_details_revealed")).toBe(false);
  });

  it("rechecks bank-detail disclosure under the persistence lock when cancellation races the reveal", async () => {
    seedAcceptedBankTransferTrade("req-racing-bank-details");
    const repository = await getAlphaExchangeRepository();
    const saveSnapshot = repository.saveSnapshot.bind(repository);
    const saveSpy = vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
      const canonical = globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb & { __runtimeVersion: number };
      const requestIndex = canonical.purchaseRequests.findIndex((request) => request.id === "req-racing-bank-details");
      canonical.purchaseRequests[requestIndex] = {
        ...canonical.purchaseRequests[requestIndex],
        status: "cancelled",
        updatedAt: new Date(Date.now() + 1_000).toISOString(),
      } as AlphaExchangeDb["purchaseRequests"][number];
      canonical.__runtimeVersion += 1;
      return saveSnapshot(incoming, options);
    });

    try {
      await expect(getTradeRoomBankDetails({
        purchaseRequestId: "req-racing-bank-details",
        actorUserId: BUYER_ID,
        actorRole: "buyer",
      })).rejects.toThrow("only for an active Bank Transfer request");
    } finally {
      saveSpy.mockRestore();
    }

    const committed = currentSnapshot().purchaseRequests.find((request) => request.id === "req-racing-bank-details");
    expect(committed?.status).toBe("cancelled");
    expect(committed?.timeline.some((entry) => entry.type === "bank_details_revealed")).toBe(false);
    expect(currentSnapshot().auditLogs.some((entry) => entry.action === "trade_bank_details_revealed")).toBe(false);
  });

  it("scrubs legacy seller profile contact data from both Trade Room participant responses", async () => {
    const now = new Date().toISOString();
    const snapshot = currentSnapshot();
    snapshot.marketplaceListings.push({
      id: "listing-contact-legacy",
      sellerId: SELLER_ID,
      sellerDisplayName: "Seller One",
      photos: [],
      originalAmount: "1000",
      availableAmount: "750",
      price: "3.10",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      paymentMethods: ["Bank Transfer"],
      minimumTrade: "200",
      maximumTrade: "1000",
      sellerDescription: "Legacy listing",
      responseTime: "5 min",
      status: "matched",
      sellerProfile: {
        sellerId: SELLER_ID,
        sellerName: "Seller One",
        profilePhotoUrl: "",
        memberSince: now,
        languages: ["English"],
        preferredNetworks: ["TRC20"],
        bio: "",
        onlineStatus: "online",
        availabilityStatus: "available",
        contact: { email: "seller-private@example.test", phone: "+972501234567" },
      },
      createdAt: now,
      updatedAt: now,
    } as never);
    snapshot.purchaseRequests.push({
      id: "request-contact-legacy",
      listingId: "listing-contact-legacy",
      buyerId: BUYER_ID,
      sellerId: SELLER_ID,
      buyerName: "Buyer",
      buyerWhatsapp: "+972509999999",
      buyerNotes: "buyer-private@example.test",
      usdtAmount: "250",
      fiatAmount: "775",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      status: "accepted",
      timeline: [],
      createdAt: now,
      updatedAt: now,
    } as never);

    for (const actor of [
      [BUYER_ID, "buyer"],
      [SELLER_ID, "approved_seller"],
    ] as const) {
      const room = await getTradeRoomData({
        purchaseRequestId: "request-contact-legacy",
        actorUserId: actor[0],
        actorRole: actor[1],
      });
      const serialized = JSON.stringify(room);
      expect(serialized).not.toContain("seller-private@example.test");
      expect(serialized).not.toContain("+972501234567");
      expect(serialized).not.toContain("buyer-private@example.test");
      expect(serialized).not.toContain("+972509999999");
    }
  });

  it("sends the hourly action reminder without auto-close, dedupes it, and clears its state after progress", async () => {
    const snapshot = currentSnapshot();
    const staleTime = new Date(Date.now() - TRADE_ACTION_REMINDER_INTERVAL_MS - 60_000).toISOString();

    snapshot.marketplaceListings.push({
      id: "listing-2",
      sellerId: SELLER_ID,
      sellerName: "Seller One",
      title: "Listing",
      price: "3.10",
      currency: "ILS",
      availableAmount: "1000",
      minimumTrade: "200",
      maximumTrade: "1000",
      network: "TRC20",
      status: "matched",
      activeTradeRequestId: "req-2",
      createdAt: staleTime,
      updatedAt: staleTime,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    } as never);

    snapshot.purchaseRequests.push({
      id: "req-2",
      listingId: "listing-2",
      buyerId: BUYER_ID,
      buyerName: "Buyer",
      buyerWhatsapp: "+972500000000",
      buyerNotes: "",
      sellerId: SELLER_ID,
      usdtAmount: "200",
      fiatAmount: "620",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      status: "accepted",
      timeline: [],
      createdAt: staleTime,
      updatedAt: staleTime,
    } as never);

    await runTradeActionReminders();
    await runTradeActionReminders();

    const warned = currentSnapshot().purchaseRequests.find((item) => item.id === "req-2");
    expect(warned?.status).toBe("accepted");
    expect(Boolean(warned?.inactivityWarningSentAt)).toBe(true);
    expect(warned?.actionReminderState).toMatchObject({
      stage: "accepted",
      buyer: { userId: BUYER_ID, reminderCount: 1 },
    });
    const warningEvents = (warned?.timeline ?? []).filter((event) => event.type === "trade_inactivity_warning_sent");
    expect(warningEvents).toHaveLength(1);

    currentSnapshot().tradeEvidenceFiles.push({
      id: "evidence-req-2",
      purchaseRequestId: "req-2",
      side: "buyer",
      uploadedByUserId: BUYER_ID,
      uploadedAt: staleTime,
      fileName: "payment.png",
      mimeType: "image/png",
      sizeBytes: 1024,
      storagePath: "testing/req-2/payment.png",
      status: "uploaded",
    });

    await updatePurchaseRequestStatus({
      requestId: "req-2",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      nextStatus: "payment_sent",
    });

    const paymentSent = currentSnapshot().purchaseRequests.find((item) => item.id === "req-2");
    expect(paymentSent?.status).toBe("payment_sent");
    expect(paymentSent?.inactivityWarningSentAt).toBeUndefined();
    expect(paymentSent?.actionReminderState).toBeUndefined();
    expect(currentSnapshot().notifications.find(
      (item) => item.relatedRequestId === "req-2" && item.reason === "automatic_trade_action_reminder",
    )).toMatchObject({ state: "archived", isRead: true });
  });

  it("allows manual close before seller acceptance and blocks a second close mutation", async () => {
    const now = new Date().toISOString();
    const snapshot = currentSnapshot();
    snapshot.purchaseRequests.push({
      id: "req-close",
      listingId: "listing-close",
      buyerId: BUYER_ID,
      buyerName: "Buyer",
      buyerWhatsapp: "+972500000000",
      buyerNotes: "",
      sellerId: SELLER_ID,
      usdtAmount: "200",
      fiatAmount: "320",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      status: "pending",
      timeline: [],
      createdAt: now,
      updatedAt: now,
    } as never);

    const closed = await closePurchaseRequestManually({
      requestId: "req-close",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      reason: "Counterparty unavailable",
      explanation: "No response in chat.",
    });

    expect(closed.status).toBe("cancelled");
    expect(closed.closeReason).toBe("Counterparty unavailable");
    expect(closed).not.toHaveProperty("buyerWhatsapp");
    expect(closed).not.toHaveProperty("buyerNotes");

    await expect(
      closePurchaseRequestManually({
        requestId: "req-close",
        actorUserId: BUYER_ID,
        actorRole: "buyer",
        reason: "Second close",
      }),
    ).resolves.toMatchObject({ status: "cancelled" });
  });

  it("blocks manual close immediately after acceptance and throughout the irreversible lifecycle", async () => {
    const now = new Date().toISOString();
    for (const status of ["accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const) {
      const requestId = `req-irreversible-${status}`;
      currentSnapshot().purchaseRequests.push({
        id: requestId,
        listingId: `listing-${requestId}`,
        buyerId: BUYER_ID,
        buyerName: "Buyer",
        buyerWhatsapp: "+972500000000",
        buyerNotes: "",
        sellerId: SELLER_ID,
        usdtAmount: "200",
        fiatAmount: "320",
        currency: "ILS",
        network: "TRC20",
        paymentMethod: "Bank Transfer",
        status,
        timeline: [],
        createdAt: now,
        updatedAt: now,
      } as never);

      await expect(
        closePurchaseRequestManually({
          requestId,
          actorUserId: status === "usdt_sent" ? SELLER_ID : BUYER_ID,
          actorRole: status === "usdt_sent" ? "approved_seller" : "buyer",
          reason: "Attempted cancellation",
        }),
      ).rejects.toThrow("cannot be closed manually after seller acceptance");
    }
  });

  it.each([
    [SELLER_ID, "approved_seller"],
    ["admin-1", "admin"],
    ["owner-1", "owner"],
  ] as const)("keeps buyer cancellation available when only %s inspects bank details", async (actorUserId, actorRole) => {
    seedAcceptedBankTransferTrade();
    if (actorRole === "admin" || actorRole === "owner") {
      currentSnapshot().users.push(createUser(actorUserId, actorRole) as AlphaExchangeDb["users"][number]);
    }
    await getTradeRoomBankDetails({ purchaseRequestId: "req-1", actorUserId, actorRole });
    expect(currentSnapshot().purchaseRequests[0].sensitivePaymentSharedAt).toBeUndefined();
    expect(currentSnapshot().purchaseRequests[0].timeline).toContainEqual(expect.objectContaining({
      type: "bank_details_revealed", actorUserId,
    }));
    await expect(updatePurchaseRequestStatus({
      requestId: "req-1", actorUserId: BUYER_ID, actorRole: "buyer", nextStatus: "cancelled",
    })).resolves.toMatchObject({ request: { status: "cancelled" } });
  });

  it("allows cancellation after acceptance but rejects it after the payment stage starts", async () => {
    const now = new Date().toISOString();
    currentSnapshot().purchaseRequests.push({
      id: "req-cancel-safe-accepted",
      listingId: "listing-req-cancel-safe-accepted",
      buyerId: BUYER_ID,
      buyerName: "Buyer",
      buyerWhatsapp: "+972500000000",
      buyerNotes: "",
      sellerId: SELLER_ID,
      usdtAmount: "200",
      fiatAmount: "320",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      status: "accepted",
      timeline: [],
      createdAt: now,
      updatedAt: now,
    } as never);
    await expect(updatePurchaseRequestStatus({
      requestId: "req-cancel-safe-accepted",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    })).resolves.toMatchObject({ request: { status: "cancelled" } });

    seedAcceptedBankTransferTrade("req-cancel-after-bank-details");
    await expect(getTradeRoomBankDetails({
      purchaseRequestId: "req-cancel-after-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
    })).resolves.toMatchObject({ accountLast4: "7890" });
    await expect(updatePurchaseRequestStatus({
      requestId: "req-cancel-after-bank-details",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    })).rejects.toMatchObject({ code: "buyer-cancellation-locked" });
    await expect(updatePurchaseRequestStatus({ requestId: "req-cancel-after-bank-details", actorUserId: SELLER_ID, actorRole: "approved_seller", nextStatus: "cancelled" })).resolves.toMatchObject({ request: { status: "cancelled" } });

    currentSnapshot().purchaseRequests.push({
      id: "req-cancel-evidence-accepted",
      listingId: "listing-req-cancel-evidence-accepted",
      buyerId: BUYER_ID,
      buyerName: "Buyer",
      buyerWhatsapp: "+972500000000",
      buyerNotes: "",
      sellerId: SELLER_ID,
      usdtAmount: "200",
      fiatAmount: "320",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      status: "accepted",
      timeline: [],
      createdAt: now,
      updatedAt: now,
    } as never);
    currentSnapshot().tradeEvidenceFiles.push({
      id: "evidence-cancel-guard",
      purchaseRequestId: "req-cancel-evidence-accepted",
      side: "buyer",
      uploadedByUserId: BUYER_ID,
      uploadedAt: now,
      fileName: "buyer-payment-evidence.png",
      mimeType: "image/png",
      sizeBytes: 68,
      storagePath: "evidence/cancel-guard.png",
      status: "uploaded",
    });
    await expect(updatePurchaseRequestStatus({
      requestId: "req-cancel-evidence-accepted",
      actorUserId: BUYER_ID,
      actorRole: "buyer",
      nextStatus: "cancelled",
    })).rejects.toMatchObject({
      code: "payment-progress-exists",
      message: "This trade cannot be cancelled after payment, payment evidence or withdrawal details are shared.",
    });

    for (const status of ["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const) {
      const requestId = `req-cancel-locked-${status}`;
      currentSnapshot().purchaseRequests.push({
        id: requestId,
        listingId: `listing-${requestId}`,
        buyerId: BUYER_ID,
        buyerName: "Buyer",
        buyerWhatsapp: "+972500000000",
        buyerNotes: "",
        sellerId: SELLER_ID,
        usdtAmount: "200",
        fiatAmount: "320",
        currency: "ILS",
        network: "TRC20",
        paymentMethod: "Bank Transfer",
        status,
        timeline: [],
        createdAt: now,
        updatedAt: now,
      } as never);

      await expect(
        updatePurchaseRequestStatus({
          requestId,
          actorUserId: BUYER_ID,
          actorRole: "buyer",
          nextStatus: "cancelled",
        }),
      ).rejects.toMatchObject({ code: "invalid-status-transition" });
    }
  });

  it.each(["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"])(
    "never auto-completes a stale %s trade while the seller completion button is pending",
    async (paymentMethod) => {
      const sentAt = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const requestId = `req-seller-completion-${paymentMethod.startsWith("Face") ? "face" : "atm"}`;
      const listingId = `listing-${requestId}`;
      const snapshot = currentSnapshot();
      snapshot.marketplaceListings.push({
        id: listingId,
        sellerId: SELLER_ID,
        sellerDisplayName: "Seller One",
        photos: [],
        originalAmount: "1000",
        availableAmount: "1000",
        price: "3.20",
        currency: "ILS",
        network: "TRC20",
        paymentMethods: [paymentMethod],
        paymentMethod,
        minimumTrade: "200",
        maximumTrade: "1000",
        status: "in_trade",
        activeTradeRequestId: requestId,
        createdAt: sentAt,
        updatedAt: sentAt,
      } as never);
      snapshot.purchaseRequests.push({
        id: requestId,
        listingId,
        buyerId: BUYER_ID,
        buyerName: "Buyer",
        sellerId: SELLER_ID,
        usdtAmount: "200",
        fiatAmount: "320",
        currency: "ILS",
        network: "TRC20",
        paymentMethod,
        status: "usdt_sent",
        usdtSentAt: sentAt,
        timeline: [],
        createdAt: sentAt,
        updatedAt: sentAt,
      } as never);

      await runAlphaExchangeMaintenance();

      expect(currentSnapshot().purchaseRequests.find((item) => item.id === requestId)?.status).toBe("usdt_sent");
      expect(currentSnapshot().commissionRecords.filter((item) => item.purchaseRequestId === requestId)).toHaveLength(0);
      expect(currentSnapshot().marketplaceListings.find((item) => item.id === listingId)?.activeTradeRequestId).toBe(requestId);

      const completed = await updatePurchaseRequestStatus({
        requestId,
        actorUserId: SELLER_ID,
        actorRole: "approved_seller",
        nextStatus: "completed",
        completionMode: "seller",
      });
      expect(completed.request.status).toBe("review_open");
      expect(currentSnapshot().commissionRecords.filter((item) => item.purchaseRequestId === requestId)).toHaveLength(1);
    },
  );
});
