import { commissionIsResolved } from "./commission-owner-resolution";
import { COMMISSION_TOLERANCE_USDT } from "@/lib/commission-tolerance.mjs";
import "server-only";
import { getRuntimePostgresPool } from "@/lib/postgres-runtime";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache, publishCommittedNotifications } from "@/lib/alpha-exchange-store";
import type { AlphaExchangeDb, AlphaExchangeNotification } from "@/types/alpha-exchange";
import { verifyBep20Commission } from "@/lib/bep20-commission-verifier";
import { resolveCommissionWalletForNetwork } from "@/lib/commission-config";
import { verifyBinanceInternalCommissionDeposit } from "@/lib/commission-deposit-discovery";
import { logEvent } from "@/lib/structured-logging";
import { createCommissionBatchWorkflow, getPendingCommissionBatches, getCommissionBatchReceiptReservations } from "./commission-batch-workflow";
import { verifyCommissionBatchTronReceipt } from "./commission-batch-tron-verifier";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
// Existing snapshot transaction uses pg_advisory_xact_lock(61422917), shared
// with legacy single-commission settlement. Network IO must stay outside it.
export async function getCommissionBatchRuntime() {
  if (process.env.ALPHA_EXCHANGE_COMMISSION_BATCH_V1 === "1") {
    const pool = getRuntimePostgresPool();
    if (!pool) throw new Error("Combined settlements require durable PostgreSQL receipt reservations");
    const guard = await pool.query<{ ready: boolean }>(`SELECT
      to_regclass('alpha_exchange.commission_batch_receipt_reservations') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'alpha_exchange.commissions'::regclass
        AND tgname = 'enforce_commission_batch_receipt_reservation' AND tgenabled = 'O')
      AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'alpha_exchange.audit_logs'::regclass
        AND tgname = 'reserve_approved_commission_batch_receipt' AND tgenabled = 'O') AS ready`);
    if (guard.rows[0]?.ready !== true) throw new Error("Apply and verify the commission receipt-reservation migration before enabling batches");
    // Evidence of actual runtime enablement, not merely a build-time flag.
    // Do not include secrets, account identities, addresses or receipt bodies.
    logEvent("info", { event: "commission_batch_runtime_ready", outcome: "success",
      metadata: { enabled: true, receiptReservationGuards: true, toleranceUsdt: COMMISSION_TOLERANCE_USDT, attributionRequired: true } });
  }
  const repository = await getAlphaExchangeRepository();
  const workflow = createCommissionBatchWorkflow({
    // Batch eligibility and receipt ownership depend only on these collections.
    // Atomic settlement still reloads and rebases the complete canonical state.
    read: () => repository.loadSelectedSnapshot(["users", "commissions", "audit_logs"]),
    async atomic(mutation) {
      const snapshot = await repository.loadSnapshot();
      let notifications: AlphaExchangeNotification[] = [];
      const apply = (latest: AlphaExchangeDb) => {
        const existingIds = new Set(latest.notifications.map(notification => notification.id));
        const result = mutation(latest);
        notifications = latest.notifications.filter(notification => !existingIds.has(notification.id));
        return result;
      };
      let result = apply(snapshot);
      await repository.saveSnapshot(snapshot, {
        selectedTables: ["commissions", "audit_logs", "notifications"],
        rebaseOnLatest: (latest) => { result = apply(latest); return latest; },
      });
      publishCommittedNotifications(notifications);
      return result;
    },
    destination(network) {
      const destination = resolveCommissionWalletForNetwork(network);
      if (!destination.available) throw new Error("Commission destination unavailable");
      return destination.walletAddress;
    },
    async verify(receipt, earliestTimestamp) {
      const { commissionRecipientCutoverAt } = await import("./commission-tron-storage");
      const retiredAt = await commissionRecipientCutoverAt();
      const destination = resolveCommissionWalletForNetwork(receipt.network);
      if (!destination.available) return { verified: false, code: "destination_unavailable" };
      if (receipt.signature.startsWith("binance-deposit:")) {
        const result = await verifyBinanceInternalCommissionDeposit({ signature: receipt.signature,
          network: receipt.network, recipient: destination.walletAddress,
          amount: receipt.amountMicros / 1e6, earliestTimestamp, depositTimestamp: receipt.timestamp,
          ...(retiredAt !== null ? { beforeTimestamp: retiredAt } : {}) });
        return { verified: result.verified, pending: result.pending,
          code: result.verified ? "binance_verified" : result.pending ? "binance_pending" : "binance_receipt_rejected" };
      }
      if (receipt.network === "BEP20") {
        const result = await verifyBep20Commission({ txHash: receipt.signature,
          recipientWalletAddress: destination.walletAddress, amountDueUsdt: receipt.amountMicros / 1e6,
          earliestPaymentTimestampMs: earliestTimestamp, ...(retiredAt !== null ? { beforeTimestamp: retiredAt } : {}) });
        return { verified: result.verified, pending: result.pending,
          code: result.verified ? "bep20_verified" : result.pending ? "bep20_pending" : "bep20_receipt_rejected" };
      }
      return retiredAt === null ? verifyCommissionBatchTronReceipt(receipt, earliestTimestamp)
        : verifyCommissionBatchTronReceipt(receipt, earliestTimestamp, undefined, retiredAt);
    },
    afterCommit: invalidateAlphaExchangeStoreCache,
  });
  return { ...workflow,
    async scanContext() {
      const snapshot = await repository.loadSelectedSnapshot(["commissions", "audit_logs"]);
      const pending = getPendingCommissionBatches(snapshot);
      return { pending, reserved: getCommissionBatchReceiptReservations(snapshot),
        earliestTimestamp: pending.length ? Math.min(...pending.map(batch => Math.max(...batch.expectedCommissions.map(item => Date.parse(item.createdAt))))) : null };
    },
    async ownerState() {
      const snapshot = await repository.loadSelectedSnapshot(["users", "commissions", "audit_logs"]);
      const names = new Map(snapshot.users.map((user) => [user.id, user.fullName]));
      const attempts = snapshot.auditLogs.filter((entry) => object(entry.newValue)?.kind === "commission_batch_receipt_attempt_v1");
      const settled = snapshot.auditLogs.filter((entry) => object(entry.newValue)?.kind === "commission_batch_receipt_settled_v1");
      return { checkedAt: new Date().toISOString(), batches: getPendingCommissionBatches(snapshot).map((batch) => ({
          ...batch, sellerName: names.get(batch.sellerId) ?? batch.sellerId,
          lastAttemptCode: object(attempts.find((entry) => object(entry.newValue)?.batchId === batch.id)?.newValue)?.code ?? null,
        })),
        commissions: snapshot.commissionRecords.filter((record) => !commissionIsResolved(record)).map((record) => ({
          id: record.id, displayNumber: record.displayNumber, sellerId: record.sellerId,
          sellerName: names.get(record.sellerId) ?? record.sellerId,
          commissionAmount: record.commissionAmount, paymentStatus: record.paymentStatus,
          hasPaymentInProgress: Boolean(record.paymentSignature || record.paymentVerificationStatus === "pending_verification"),
        })),
        settlements: settled.slice(0, 100).map((entry) => {
          const data = object(entry.newValue);
          const plan = object(data?.plan);
          return { id: entry.id, sellerName: names.get(entry.targetUserId ?? "") ?? entry.targetUserId,
            createdAt: entry.createdAt, expectedMicros: plan?.expectedMicros, receivedMicros: plan?.receivedMicros,
            waivedMicros: plan?.waivedMicros, excessMicros: plan?.excessMicros, shortfallPolicy: data?.shortfallPolicy };
        }),
      };
    },
  };
}
