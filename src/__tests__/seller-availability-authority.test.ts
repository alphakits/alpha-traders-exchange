// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, AlphaExchangeUser } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/realtime", () => ({ publishRealtimeEvent: vi.fn() }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/whatsapp-notifications", () => ({ scheduleWhatsAppNotificationDelivery: vi.fn() }));

import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache, setSellerVacationModeByAdmin, updateSellerAvailabilityStatus } from "@/lib/alpha-exchange-store";
import { publishRealtimeEvent } from "@/lib/realtime";

const current = () => globalThis.__alphaExchangeMemorySnapshot as unknown as AlphaExchangeDb;
const change = { actorUserId: "seller", sellerId: "seller", availabilityStatus: "vacation" as const };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(publishRealtimeEvent).mockReset();
  const now = new Date().toISOString();
  const users = ["owner", "admin", "seller", "other"].map(id => ({
    id, fullName: id, email: `${id}@example.test`,
    role: id === "seller" ? "approved_seller" : id === "other" ? "buyer" : id,
    roles: [id === "seller" ? "approved_seller" : id === "other" ? "buyer" : id],
    sellerStatus: id === "seller" ? "approved_seller" : "buyer",
    passwordHash: "original-password", emailVerified: true, availabilityStatus: "available",
    createdAt: now, updatedAt: now, notificationPreferences: { inApp: true, email: false, sms: false },
  }) as AlphaExchangeUser);
  globalThis.__alphaExchangeMemorySnapshot = {
    users, sellerApplications: [], marketplaceListings: [], purchaseRequests: [], commissionRecords: [], auditLogs: [],
    authSessions: [], passwordResetTokens: [], notifications: [], activityLog: [], disputes: [], sellerReports: [],
    trustSnapshots: [], trustScoreHistory: [], tradeEvidenceFiles: [], privateBetaInvites: [], privateBetaInviteUses: [],
    betaFeedback: [], betaAnnouncements: [], adminAnnouncementRuns: [], sellerReviews: [], smsDeliveries: [],
    marketplaceEnforcementRecords: [], marketplaceEnforcementAuditLog: [], __runtimeVersion: 0,
  } as never;
  globalThis.__alphaExchangeRepositoryPromise = undefined as never;
  invalidateAlphaExchangeStoreCache();
});

async function beforeCommit(update: (snapshot: AlphaExchangeDb) => void) {
  const repository = await getAlphaExchangeRepository();
  const persist = repository.saveSnapshot.bind(repository);
  return vi.spyOn(repository, "saveSnapshot").mockImplementationOnce(async (incoming, options) => {
    const latest = await repository.loadSnapshot();
    update(latest);
    await persist(latest, { selectedTables: ["users"] });
    await persist(incoming, options);
  });
}

it("preserves a password change committed while seller availability waits", async () => {
  await beforeCommit(db => { Object.assign(db.users.find(user => user.id === "seller")!, { passwordHash: "new-password", updatedAt: new Date(Date.now() + 1).toISOString() }); });
  const saved = await updateSellerAvailabilityStatus(change);
  expect(current().users.find(user => user.id === "seller")).toMatchObject({
    availabilityStatus: "vacation", passwordHash: "new-password",
  });
  expect(saved.passwordHash).toBe("new-password");
  expect(current().auditLogs.filter(row => row.targetUserId === "seller")).toHaveLength(1);
});

it("rejects a seller disabled while its availability update waits", async () => {
  await beforeCommit(db => { Object.assign(db.users.find(user => user.id === "seller")!, { disabled: true, updatedAt: new Date(Date.now() + 1).toISOString() }); });
  await expect(updateSellerAvailabilityStatus(change)).rejects.toThrow(/access|restricted|disabled/i);
  expect(current().users.find(user => user.id === "seller")).toMatchObject({ disabled: true, availabilityStatus: "available" });
  expect(current().auditLogs).toHaveLength(0);
  expect(vi.mocked(publishRealtimeEvent)).not.toHaveBeenCalled();
});

it("rejects revoked seller access even when the actor remains signed in", async () => {
  await beforeCommit(db => { Object.assign(db.users.find(user => user.id === "seller")!, { role: "buyer", roles: ["buyer"], sellerStatus: "buyer" }); });
  await expect(updateSellerAvailabilityStatus(change)).rejects.toThrow(/seller access/i);
  expect(current().users.find(user => user.id === "seller")).toMatchObject({ sellerStatus: "buyer", availabilityStatus: "available" });
  expect(current().notifications).toHaveLength(0);
  expect(current().auditLogs).toHaveLength(0);
});

it("rejects another member as the actor for a seller availability change", async () => {
  await expect(updateSellerAvailabilityStatus({ ...change, actorUserId: "other" })).rejects.toThrow(/access|allowed|permission/i);
  expect(current().users.find(user => user.id === "seller")?.availabilityStatus).toBe("available");
  expect(current().auditLogs).toHaveLength(0);
});

it("rejects an admin who loses authority before the availability update commits", async () => {
  await beforeCommit(db => { Object.assign(db.users.find(user => user.id === "admin")!, { role: "buyer", roles: ["buyer"] }); });
  await expect(updateSellerAvailabilityStatus({ ...change, actorUserId: "admin" })).rejects.toThrow(/access|allowed|permission/i);
  expect(current().users.find(user => user.id === "admin")?.role).toBe("buyer");
  expect(current().users.find(user => user.id === "seller")?.availabilityStatus).toBe("available");
  expect(current().auditLogs).toHaveLength(0);
});

it("publishes no availability notifications when persistence fails", async () => {
  const repository = await getAlphaExchangeRepository();
  vi.spyOn(repository, "saveSnapshot").mockRejectedValueOnce(new Error("Synthetic storage failure"));
  await expect(updateSellerAvailabilityStatus(change)).rejects.toThrow("Synthetic storage failure");
  expect(current().notifications).toHaveLength(0);
  expect(current().auditLogs).toHaveLength(0);
  expect(vi.mocked(publishRealtimeEvent)).not.toHaveBeenCalled();
});

it("uses the latest target without overwriting a restriction or an unrelated account", async () => {
  await beforeCommit(db => {
    db.users.find(user => user.id === "seller")!.disabled = true;
    db.users.find(user => user.id === "other")!.passwordHash = "unrelated-password";
  });
  const saved = await updateSellerAvailabilityStatus({ ...change, actorUserId: "owner" });
  expect(saved).toMatchObject({ disabled: true, availabilityStatus: "vacation" });
  expect(current().users.find(user => user.id === "seller")).toMatchObject({ disabled: true, availabilityStatus: "vacation" });
  expect(current().users.find(user => user.id === "other")?.passwordHash).toBe("unrelated-password");
  const emitted = vi.mocked(publishRealtimeEvent).mock.calls.flatMap(([event]) => event.type === "notification.created" ? [event.payload.notification.id] : []);
  expect(emitted.sort()).toEqual(current().notifications.map(row => row.id).sort());
});

it("keeps repeated and concurrent requests for the same state idempotent", async () => {
  await Promise.all([updateSellerAvailabilityStatus(change), updateSellerAvailabilityStatus(change)]);
  await updateSellerAvailabilityStatus(change);
  expect(current().auditLogs).toHaveLength(1);
  expect(current().notifications).toHaveLength(2);
  expect(vi.mocked(publishRealtimeEvent).mock.calls.filter(([event]) => event.type === "seller.status_changed")).toHaveLength(1);
});

it("does not accept a stale availability no-op after the canonical state changed", async () => {
  await updateSellerAvailabilityStatus(change);
  const repository = await getAlphaExchangeRepository();
  const latest = await repository.loadSnapshot();
  latest.users.find(user => user.id === "seller")!.availabilityStatus = "away";
  await repository.saveSnapshot(latest, { selectedTables: ["users"] });
  const saved = await updateSellerAvailabilityStatus(change);
  expect(saved.availabilityStatus).toBe("vacation");
  expect(current().users.find(user => user.id === "seller")?.availabilityStatus).toBe("vacation");
  expect(current().auditLogs).toHaveLength(2);
});

it("keeps a committed save successful when live delivery fails", async () => {
  vi.mocked(publishRealtimeEvent).mockImplementation(() => { throw new Error("Synthetic delivery failure"); });
  await expect(updateSellerAvailabilityStatus(change)).resolves.toMatchObject({ availabilityStatus: "vacation" });
  expect(current().users.find(user => user.id === "seller")?.availabilityStatus).toBe("vacation");
  expect(current().auditLogs).toHaveLength(1);
});

it.each(["availability", "legacy-vacation"])("%s protects an owner target from another admin", async route => {
  const operation = route === "availability"
    ? updateSellerAvailabilityStatus({ actorUserId: "admin", sellerId: "owner", availabilityStatus: "vacation" })
    : setSellerVacationModeByAdmin({ actorUserId: "admin", userId: "owner", enabled: true });
  await expect(operation).rejects.toThrow(/owner account/i);
  expect(current().users.find(user => user.id === "owner")?.availabilityStatus).toBe("available");
  expect(current().auditLogs).toHaveLength(0);
});

it.each(["availability", "legacy-vacation"])("%s protects a target promoted to owner before commit", async route => {
  await beforeCommit(db => { Object.assign(db.users.find(user => user.id === "seller")!, { role: "owner", roles: ["owner"] }); });
  const operation = route === "availability"
    ? updateSellerAvailabilityStatus({ ...change, actorUserId: "admin" })
    : setSellerVacationModeByAdmin({ actorUserId: "admin", userId: "seller", enabled: true });
  await expect(operation).rejects.toThrow(/owner account/i);
  expect(current().users.find(user => user.id === "seller")).toMatchObject({ role: "owner", availabilityStatus: "available" });
  expect(current().auditLogs).toHaveLength(0);
});

it("rejects invalid availability without persisting or publishing", async () => {
  await expect(updateSellerAvailabilityStatus({ ...change, availabilityStatus: "unknown" as never })).rejects.toThrow(/invalid/i);
  expect(current().auditLogs).toHaveLength(0);
  expect(vi.mocked(publishRealtimeEvent)).not.toHaveBeenCalled();
});

it.each(["availability", "legacy-vacation"])("%s retains owner self-management", async route => {
  if (route === "availability") await updateSellerAvailabilityStatus({ actorUserId: "owner", sellerId: "owner", availabilityStatus: "away" });
  else await setSellerVacationModeByAdmin({ actorUserId: "owner", userId: "owner", enabled: true });
  expect(current().users.find(user => user.id === "owner")?.availabilityStatus).toBe(route === "availability" ? "away" : "vacation");
});
