import { createLesson, updateLesson, addMediaItem } from "@/lib/admin-store";
import { getAdminContentRepository } from "@/lib/admin-content-repository";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { getAuditQueryTimings, getAuditRuntimeDiagnostics, getRuntimePostgresPool } from "./postgres-runtime";
import { addSellerBankAccount, beginBuyerVerification, broadcastNotificationByAdmin, changeUserRoleByAdmin, consumeEmailVerificationToken, consumePasswordResetToken, createEmailVerificationTokenForUser, createPasswordResetToken, deleteSellerBankAccount, disableUserAccountByAdmin, getTradeRoomData, invalidateAlphaExchangeStoreCache, issueSellerCommissionByAdmin, reconcilePendingTradeTrust, recordBuyerVerificationAttempt, setSellerVacationModeByAdmin, updatePurchaseRequestStatus, updateSellerBankAccount, updateSellerProfileStateByAdmin, updateTradeTerms, updateUserPassword, uploadTradeEvidence } from "@/lib/alpha-exchange-store";
import type { AlphaExchangeDb, AuthSession } from "@/types/alpha-exchange";
import { confirmAdultEligibility } from "@/lib/alpha-exchange-store";
import { updateUserPreferredLocale } from "@/lib/alpha-exchange-store";
import { recordCommissionShortfall, materializeCommissionShortfalls } from "@/lib/commission-shortfall-ledger";

import { registerMobilePushSubscription, runMobilePushDeliverySweep } from "@/lib/mobile-push";
import { registerAuditDevices, simulateAuditPush } from "./audit-push-devices.mjs";

const simulateDevices = process.env.ALPHA_AUDIT_PUSH_SIMULATOR === "1";
// External delivery is deliberately outside this database test. The child
// environment contains no provider credentials, and outbound HTTP fails closed.
globalThis.fetch = async (url, init) => {
  if (simulateDevices) {
    try { return simulateAuditPush(url, init, (auditPush: unknown) => process.send?.({ auditPush })); }
    catch {
      process.send?.({ auditRejected: true });
    }
  }
  throw new Error("External HTTP is disabled in the isolated database audit");
};

type Command = { id: number; operation: string; input: unknown };
async function execute(operation: string, input: unknown) {
  const repository = await getAlphaExchangeRepository();
  if (simulateDevices && operation === "register-audit-devices") {
    return registerAuditDevices(input, repository, registerMobilePushSubscription);
  }
  if (simulateDevices && operation === "sweep-audit-devices") return runMobilePushDeliverySweep();
  if (operation === "ready") {
    await repository.healthCheck();
    const version = await getRuntimePostgresPool().query("select version() as version");
    return { pid: process.pid, database: version.rows[0].version };
  }
  if (operation === "seed") {
    const baseline = await repository.loadSnapshot();
    await repository.saveSnapshot({ ...baseline, ...(input as Partial<AlphaExchangeDb>) });
    invalidateAlphaExchangeStoreCache();
    return { seeded: true };
  }
  if (operation === "cms-create") return createLesson(input as Parameters<typeof createLesson>[0], "admin");
  if (operation === "cms-update") return updateLesson(input as Parameters<typeof updateLesson>[0], "admin");
  if (operation === "cms-media") return addMediaItem(input as Parameters<typeof addMediaItem>[0]);
  if (operation === "cms-snapshot") return (await getAdminContentRepository()).loadSnapshot();
  if (operation === "auth-session") { await repository.upsertAuthSession(input as AuthSession); return { saved: true }; }
  if (operation === "auth-session-delete") { await repository.deleteAuthSession(input as string); return { deleted: true }; }
  if (operation === "snapshot") return repository.loadSnapshot();
  if (operation === "save-history") {
    const snapshot = await repository.loadSnapshot();
    if (input === "prepend") {
      snapshot.notifications.unshift({ ...snapshot.notifications[0], id: "audit-stable-history-notification" });
      snapshot.auditLogs.unshift({ ...snapshot.auditLogs[0], id: "audit-stable-history-log" });
    }
    await repository.saveSnapshot(snapshot, { selectedTables: ["notifications", "audit_logs"] });
    return { saved: true };
  }
  if (operation === "save-evidence") {
    const snapshot = await repository.loadSnapshot();
    const overrides = new Map<string, Buffer>();
    if (input === "stale") await getRuntimePostgresPool().query("update alpha_exchange.runtime_meta set version = version + 1 where singleton = true");
    if (input === "prepend") snapshot.tradeEvidenceFiles.unshift({ ...snapshot.tradeEvidenceFiles[0], id: "audit-metadata-only-evidence" });
    if (input === "metadata") snapshot.tradeEvidenceFiles[1].fileName = "audit-retained-receipt.png";
    if (input === "override") overrides.set(snapshot.tradeEvidenceFiles[1].id, Buffer.from([0, 1, 2, 3]));
    if (input === "remove") snapshot.tradeEvidenceFiles = snapshot.tradeEvidenceFiles.filter(row => row.id !== "audit-metadata-only-evidence");
    if (input === "reorder") snapshot.tradeEvidenceFiles.reverse();
    await repository.saveSnapshot(snapshot, { selectedTables: ["evidence"], evidenceOverrides: overrides });
    return { saved: true };
  }
  if (operation === "adult-confirm") return confirmAdultEligibility(input as string, true);
  if (operation === "controlled-shortfall") {
    // Synthetic settled input tests storage atomicity only, never a live receipt.
    const action = input as { sellerId: string; settlementId: string };
    const mutation = (snapshot: AlphaExchangeDb) => {
      const createdAt = new Date().toISOString();
      recordCommissionShortfall(snapshot, { ...action, shortfallMicros: 2_000_000, excessMicros: 0, createdAt });
      materializeCommissionShortfalls(snapshot, createdAt, action.sellerId);
      return snapshot;
    };
    const snapshot = mutation(await repository.loadSnapshot());
    await repository.saveSnapshot(snapshot, { selectedTables: ["commissions", "audit_logs"], rebaseOnLatest: mutation });
    return { saved: true };
  }
  if (operation === "query-timings") return getAuditQueryTimings();
  if (operation === "runtime-diagnostics") return getAuditRuntimeDiagnostics();
  if (operation === "inspect-acceptance-scope" || operation === "inspect-receipt-scope") {
    const action = input as { requestId: string; actorUserId: string };
    const transaction = await repository.beginTradeLifecycleTransaction(["users", "purchase_requests"], action.requestId,
      operation === "inspect-acceptance-scope" ? "accepted" : undefined, action.actorUserId);
    if (!transaction) throw new Error("The scope check requires durable PostgreSQL.");
    try {
      return { userIds: transaction.snapshot.users.map(user => user.id).sort(), requestIds: transaction.snapshot.purchaseRequests.map(request => request.id).sort() };
    } finally { await transaction.close(); }
  }
  if (operation === "reconcile-trust") return reconcilePendingTradeTrust();
  if (operation === "auth-password") {
    const action = input as { userId: string; passwordHash: string };
    await updateUserPassword(action.userId, action.passwordHash);
    return { updated: true };
  }
  if (operation === "auth-locale") {
    const user = await updateUserPreferredLocale(input as Parameters<typeof updateUserPreferredLocale>[0]);
    return { id: user.id, preferredLocale: user.preferredLocale };
  }
  if (operation === "auth-email-issue") return createEmailVerificationTokenForUser(input as string);
  if (operation === "auth-email-consume") return consumeEmailVerificationToken(input as string);
  if (operation === "auth-reset-issue") {
    const action = input as { userId: string; token: string };
    return createPasswordResetToken(action.userId, action.token);
  }
  if (operation === "auth-reset-consume") return consumePasswordResetToken(input as string);
  if (operation === "admin-role") return changeUserRoleByAdmin(input as Parameters<typeof changeUserRoleByAdmin>[0]);
  if (operation === "admin-disable") return disableUserAccountByAdmin(input as Parameters<typeof disableUserAccountByAdmin>[0]);
  if (operation === "admin-vacation") return setSellerVacationModeByAdmin(input as Parameters<typeof setSellerVacationModeByAdmin>[0]);
  if (operation === "admin-broadcast") return broadcastNotificationByAdmin(input as Parameters<typeof broadcastNotificationByAdmin>[0]);
  if (operation === "phone-attempt") return recordBuyerVerificationAttempt(input as string);
  if (operation === "phone-challenge") return beginBuyerVerification(input as Parameters<typeof beginBuyerVerification>[0]);
  if (operation === "admin-profile") return updateSellerProfileStateByAdmin(input as Parameters<typeof updateSellerProfileStateByAdmin>[0]);
  if (operation === "bank-add") return addSellerBankAccount(input as Parameters<typeof addSellerBankAccount>[0]);
  if (operation === "bank-update") return updateSellerBankAccount(input as Parameters<typeof updateSellerBankAccount>[0]);
  if (operation === "bank-delete") return deleteSellerBankAccount(input as Parameters<typeof deleteSellerBankAccount>[0]);
  if (operation === "status" || operation === "status-with-lost-follow-up") {
    const actionStarted = performance.now();
    const result = await updatePurchaseRequestStatus(input as Parameters<typeof updatePurchaseRequestStatus>[0]);
    const actionElapsedMs = performance.now() - actionStarted;
    const backgroundStarted = performance.now();
    if (operation === "status") await result.deferredTrustWrite?.();
    return { request: result.request, statusChanged: result.statusChanged, metrics: result.metrics,
      actionElapsedMs, backgroundElapsedMs: performance.now() - backgroundStarted };
  }
  if (operation === "terms") return updateTradeTerms(input as Parameters<typeof updateTradeTerms>[0]);
  if (operation === "manual-commission") return issueSellerCommissionByAdmin(input as Parameters<typeof issueSellerCommissionByAdmin>[0]);
  if (operation === "evidence") return uploadTradeEvidence(input as Parameters<typeof uploadTradeEvidence>[0]);
  if (operation === "room") return getTradeRoomData(input as Parameters<typeof getTradeRoomData>[0]);
  if (operation === "hold-uncommitted-write") {
    const client = await getRuntimePostgresPool().connect();
    await client.query("begin");
    const changed = await client.query("update alpha_exchange.listings set payload = jsonb_set(payload, '{availableAmount}', '\"1\"') where id = $1", [input]);
    if (changed.rowCount !== 1) throw new Error("Controlled rollback listing was not found");
    // Intentionally retain the connection. The controller kills this process
    // and verifies that PostgreSQL rolls the unfinished transaction back.
    return { holding: true, pid: process.pid };
  }
  throw new Error(`Unknown audit operation: ${operation}`);
}

process.on("message", async ({ id, operation, input }: Command) => {
  const started = performance.now();
  try {
    const result = await execute(operation, input);
    process.send?.({ id, ok: true, result, elapsedMs: performance.now() - started });
  } catch (error) {
    process.send?.({ id, ok: false, error: error instanceof Error ? error.message : String(error),
      code: (error as { code?: string }).code, details: (error as { details?: unknown }).details, elapsedMs: performance.now() - started });
  }
});
