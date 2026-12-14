// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => ({ publishRealtimeEvent: vi.fn() }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));

import { derivePublicProfileUsername, getAccountProfileData, getPublicUserProfileRouteData,
  invalidateAlphaExchangeStoreCache, updateAccountProfileData } from "@/lib/alpha-exchange-store";

const current = () => globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
beforeEach(() => {
  const now = new Date().toISOString();
  globalThis.__alphaExchangeMemorySnapshot = {
    users: ["hidden-account", "public-account"].map(id => ({ id, fullName: id, email: `${id}@example.test`,
      role: "buyer", roles: ["buyer"], sellerStatus: "buyer", passwordHash: "synthetic-hash", emailVerified: true,
      isProfileHidden: id === "hidden-account", showTradeStats: true, showLastActive: true,
      allowDirectMessages: true, allowProfileSearch: true, createdAt: now, updatedAt: now,
    })),
    sellerApplications: [], marketplaceListings: [], purchaseRequests: [], commissionRecords: [], auditLogs: [],
    authSessions: [], passwordResetTokens: [], notifications: [], activityLog: [], disputes: [], sellerReports: [],
    trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [],
    betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], smsDeliveries: [],
    marketplaceEnforcementRecords: [], marketplaceEnforcementAuditLog: [], __runtimeVersion: 0,
  } as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => {
  invalidateAlphaExchangeStoreCache();
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  globalThis.__alphaExchangeMemorySnapshot = undefined as never;
});

it.each([true, false, undefined])("returns canonical profile visibility as a boolean for %s", async hidden => {
  current().users[0].isProfileHidden = hidden;
  const { profile } = await getAccountProfileData("hidden-account");
  expect(profile.isProfileHidden).toBe(hidden === true);
  expect((await getAccountProfileData("public-account")).profile.isProfileHidden).toBe(false);
});

it("retains a hidden profile after a private read and an unrelated preference save", async () => {
  const before = await getAccountProfileData("hidden-account");
  expect(before.profile.isProfileHidden).toBe(true);
  await updateAccountProfileData({ userId: before.profile.id, showTradeStats: false });
  invalidateAlphaExchangeStoreCache();
  const after = await getAccountProfileData("hidden-account");
  expect(after.profile).toMatchObject({ id: "hidden-account", isProfileHidden: true, showTradeStats: false });
  expect(current().users.find(user => user.id === "hidden-account")?.isProfileHidden).toBe(true);
  expect(await getPublicUserProfileRouteData({ username: derivePublicProfileUsername({ id: "hidden-account" }), viewerUserId: "public-account" })).toBeNull();
});

it("round-trips an explicit visibility change without altering another account", async () => {
  await updateAccountProfileData({ userId: "public-account", isProfileHidden: true });
  invalidateAlphaExchangeStoreCache();
  expect((await getAccountProfileData("public-account")).profile.isProfileHidden).toBe(true);
  await updateAccountProfileData({ userId: "hidden-account", isProfileHidden: false });
  invalidateAlphaExchangeStoreCache();
  expect((await getAccountProfileData("hidden-account")).profile.isProfileHidden).toBe(false);
  expect((await getAccountProfileData("public-account")).profile.isProfileHidden).toBe(true);
});
