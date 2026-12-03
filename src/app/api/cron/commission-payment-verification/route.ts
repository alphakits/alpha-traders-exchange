import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  getCommissionRecordsForAutomaticReconciliation,
  reverifyPendingCommissionPayments,
  recoverPendingCommissionPaymentConfirmationEmails,
  submitSellerCommissionWalletPayment,
} from "@/lib/alpha-exchange-store";
import {
  scanTronCommissionDeposits, scanBep20CommissionDeposits, scanBinanceCommissionDeposits, type DepositScan,
} from "@/lib/commission-deposit-discovery";
import { discoverCommissionHistory, getCommissionHistoryStore } from "@/lib/commission-deposit-history";
import { normalizeTransactionHash } from "@/lib/tx-hash-utils";
import { commissionIsResolved } from "@/lib/commission-owner-resolution";
import { commissionRecipientCutoverAt } from "@/lib/commission-tron-storage";
import { logEvent } from "@/lib/structured-logging";
import { COMMISSION_PAYMENT_CLOCK_SKEW_MS } from "@/lib/commission-config";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
const MAX_AUTO_RECONCILIATIONS_PER_RUN = 2;
type Candidate = Awaited<ReturnType<typeof getCommissionRecordsForAutomaticReconciliation>>[number];
type BatchRuntime = Awaited<ReturnType<typeof import("@/lib/commission-batch-runtime").getCommissionBatchRuntime>>;
type BatchSummary = Awaited<ReturnType<BatchRuntime["reconcile"]>>;
function signatureKey(value = "") {
  const normalized = normalizeTransactionHash(value);
  const hex = normalized.replace(/^0x/i, "");
  return /^[a-f0-9]{64}$/i.test(hex) ? hex.toLowerCase() : normalized;
}
function lowerBound(record: Candidate) {
  return new Date(record.paymentExpectedAmountMode === "legacy_base"
    ? record.createdAt : record.paymentExpectedAmountAssignedAt ?? "").getTime();
}
function expectedMicros(record: Candidate) {
  const amount = Number(record.paymentExpectedAmountMode === "legacy_base" ? record.commissionAmount : record.paymentExpectedAmount);
  return Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(Math.round(amount * 1_000_000))
    ? Math.round(amount * 1_000_000) : null;
}
function emptySummary() {
  return {
    candidates: 0, scannedTransfers: 0, matched: 0, verified: 0, pending: 0, rejected: 0, errors: 0, legacyMatched: 0, historyComplete: true,
    skippedUsed: 0, retriedRejected: 0, unmatchedAmount: 0, baseAmountOnly: 0, ambiguous: 0, beforeIntent: 0,
    providers: {} as Record<string, { configured: boolean; complete: boolean; pages: number; deposits: number; error?: string; fallback?: string; diagnostics?: DepositScan["diagnostics"] }>,
  };
}
async function reconcileUnsubmittedCommissionPayments(deadline: number) {
  const summary: ReturnType<typeof emptySummary> & { batchSettlement?: BatchSummary } = emptySummary();
  // Default off until the financial integration release gates pass. Existing
  // exact-payment automation is unchanged when this feature is not enabled.
  const batchRuntime = process.env.ALPHA_EXCHANGE_COMMISSION_BATCH_V1 === "1"
    ? await (await import("@/lib/commission-batch-runtime")).getCommissionBatchRuntime() : null;
  const batchContext = batchRuntime ? await batchRuntime.scanContext() : null;
  const records = await getCommissionRecordsForAutomaticReconciliation();
  const eligible = records.filter((record) => (
    (record.onchainRoute === undefined && record.checkoutPolicy === undefined) && record.id && record.sellerId && !commissionIsResolved(record) && record.paymentVerificationStatus !== "verified"
    && (!record.paymentSignature || (record.paymentVerificationStatus === "failed" && record.paymentExpectedAmountMode === "unique_v1"))
    && expectedMicros(record) !== null && Number.isFinite(lowerBound(record)) && lowerBound(record) > 0
  ));
  if (!eligible.length && !batchContext?.pending.length) return summary;
  const retiredAt = await commissionRecipientCutoverAt();
  const candidates = retiredAt === null ? eligible : eligible.filter(record => lowerBound(record) - COMMISSION_PAYMENT_CLOCK_SKEW_MS < retiredAt);
  summary.candidates = candidates.length;
  const lowerBounds = candidates.map(lowerBound);
  if (batchContext?.earliestTimestamp !== null && batchContext?.earliestTimestamp !== undefined
    && (retiredAt === null || batchContext.earliestTimestamp - COMMISSION_PAYMENT_CLOCK_SKEW_MS < retiredAt)) {
    lowerBounds.push(batchContext.earliestTimestamp);
  }
  if (!lowerBounds.length) return summary;
  const minTimestamp = Math.min(...lowerBounds) - COMMISSION_PAYMENT_CLOCK_SKEW_MS;
  const history = await discoverCommissionHistory({ scope: "legacy", since: minTimestamp, retiredAt: retiredAt ?? undefined, networks: ["TRC20", "BEP20"],
    store: getCommissionHistoryStore(), scanners: { TRC20: scanTronCommissionDeposits,
      BEP20: scanBep20CommissionDeposits, BINANCE_DEPOSITS: scanBinanceCommissionDeposits } });
  const binance = history.providers.BINANCE_DEPOSITS;
  const binanceHistoryComplete = binance?.configured && binance.complete;
  const deposits = retiredAt === null ? history.deposits : history.deposits.filter(receipt => receipt.timestamp < retiredAt);
  summary.historyComplete = history.complete;
  for (const provider of ["TRC20", "BEP20", "BINANCE_DEPOSITS"] as const) {
    const value = history.providers[provider]!;
    const fallback = provider === "BEP20" && binanceHistoryComplete ? "BINANCE_DEPOSITS" : undefined;
    summary.providers[provider] = { configured: value.configured, complete: value.complete, pages: value.pages ?? 0, deposits: value.deposits ?? 0,
      ...(value.error ? { error: value.error } : {}),
      ...(value.diagnostics ? { diagnostics: value.diagnostics } : {}),
      fallback: !value.configured || !value.complete ? fallback : undefined,
    };
    if (value.configured && !value.complete && !fallback) summary.errors++;
  }
  if (!history.complete && summary.errors === 0) summary.errors++;
  summary.scannedTransfers = history.scanned;
  // Reuse this same bounded scan. An approved receipt still passes independent
  // finality/credited-account verification; similarity of amounts is never identity.
  if (batchRuntime && batchContext?.pending.length) {
    try {
      summary.batchSettlement = await batchRuntime.reconcile({ deposits, deadline, limit: 1 });
      summary.errors += summary.batchSettlement.errors;
    } catch {
      summary.errors++;
      logEvent("error", { event: "commission_batch_reconciliation", outcome: "failed", reason: "batch_reconciliation_unavailable" });
    }
  }
  const reserved = new Set(records.filter((record) => record.paymentStatus === "paid"
    || record.paymentVerificationStatus === "verified" || record.paymentVerificationStatus === "pending_verification")
    .map((record) => signatureKey(record.paymentSignature)).filter(Boolean));
  for (const signature of batchContext?.reserved ?? []) reserved.add(signatureKey(signature));
  const seen = new Set<string>();
  const used = new Set<string>();
  const byAmount = new Map<number, Candidate[]>();
  for (const record of candidates) {
    const amount = expectedMicros(record)!;
    byAmount.set(amount, [...(byAmount.get(amount) ?? []), record]);
  }
  // Waiving a fee ends collection, but its previously issued amount stays
  // reserved. An imported duplicate cannot identify a different seller.
  for (const record of records) {
    if (record.paymentStatus !== "waived" || record.checkoutPolicy !== undefined || record.onchainRoute !== undefined) continue;
    const amount = expectedMicros(record);
    if (amount !== null && Number.isFinite(lowerBound(record))) byAmount.get(amount)?.push(record);
  }
  // Providers can observe the same transfer. A disagreement about its
  // amount or network must never pick a seller by provider iteration order.
  const observed = new Map<string, { amountMicros: number; network: string }>();
  const conflicting = new Set<string>();
  for (const deposit of deposits) {
    const key = signatureKey(deposit.signature);
    const previous = observed.get(key);
    if (previous && (previous.amountMicros !== deposit.amountMicros || previous.network !== deposit.network)) conflicting.add(key);
    else observed.set(key, deposit);
  }
  const depositQueue = deposits.map((deposit) => ({
    deposit,
    previouslyRejected: (byAmount.get(deposit.amountMicros) ?? []).find((record) => (
      record.paymentVerificationStatus === "failed" && signatureKey(record.paymentSignature) === signatureKey(deposit.signature)
    )),
  })).sort((left, right) => {
    const rejectionOrder = Number(Boolean(left.previouslyRejected)) - Number(Boolean(right.previouslyRejected));
    if (rejectionOrder) return rejectionOrder;
    if (left.previouslyRejected && right.previouslyRejected) {
      const lastAttempt = (record: Candidate) => new Date(record.updatedAt).getTime() || 0;
      const retryOrder = lastAttempt(left.previouslyRejected) - lastAttempt(right.previouslyRejected);
      if (retryOrder) return retryOrder;
    }
    return left.deposit.timestamp - right.deposit.timestamp;
  });
  for (const { deposit } of depositQueue) {
    if (summary.matched + (summary.batchSettlement?.checked ?? 0) >= MAX_AUTO_RECONCILIATIONS_PER_RUN || Date.now() >= deadline) break;
    const key = signatureKey(deposit.signature);
    if (seen.has(key)) continue;
    seen.add(key);
    if (reserved.has(key)) { summary.skippedUsed++; continue; }
    if (conflicting.has(key)) { summary.ambiguous++; continue; }
    const amountMatches = byAmount.get(deposit.amountMicros) ?? [];
    if (!amountMatches.length) {
      summary.unmatchedAmount++;
      if (candidates.some((record) => Math.round(Number(record.commissionAmount) * 1_000_000) === deposit.amountMicros)) summary.baseAmountOnly++;
      continue;
    }
    const matches = amountMatches.filter((record) => deposit.timestamp >= lowerBound(record) - COMMISSION_PAYMENT_CLOCK_SKEW_MS);
    if (!matches.length) { summary.beforeIntent++; continue; }
    // Check ambiguity before removing used candidates: do not resolve an
    // ambiguous shared amount merely by processing one other transfer first.
    if (matches.length !== 1 || commissionIsResolved(matches[0])) { summary.ambiguous++; continue; }
    const record = matches[0];
    if (used.has(record.id)) continue;
    used.add(record.id);
    if (record.paymentVerificationStatus === "failed" && signatureKey(record.paymentSignature) === key) summary.retriedRejected++;
    summary.matched++;
    if (record.paymentExpectedAmountMode === "legacy_base") summary.legacyMatched++;
    try {
      const result = await submitSellerCommissionWalletPayment({ sellerUserId: record.sellerId, commissionId: record.id,
        network: deposit.network, payerWalletAddress: deposit.payer, paymentSignature: deposit.signature,
        observedDepositTimestamp: deposit.timestamp,
      });
      if (result.verification.verified) summary.verified++;
      else if (result.verification.pending) summary.pending++;
      else summary.rejected++;
    } catch {
      summary.errors++;
      logEvent("error", { event: "commission_payment_auto_reconciliation", outcome: "failed", reason: "matched_transfer_submission_failed" });
    }
  }
  return summary;
}
export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < 32) {
    logEvent("error", { event: "commission_payment_verification_cron", outcome: "failed", reason: "cron_secret_not_configured" });
    return NextResponse.json({ error: "Commission verification scheduler is not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const provided = Buffer.from(request.headers.get("authorization") ?? "", "utf8");
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  let autoReconciliation = emptySummary();
  try {
    autoReconciliation = await reconcileUnsubmittedCommissionPayments(startedAt + 35_000);
  } catch {
    autoReconciliation.errors++;
    logEvent("error", { event: "commission_payment_auto_reconciliation", outcome: "failed", reason: "deposit_scan_failed" });
  }
  try {
    const pendingLimit = autoReconciliation.matched > 0 ? 1 : 2;
    const result = await reverifyPendingCommissionPayments({ limit: pendingLimit, deadline: startedAt + 45_000 });
    let emailRecovery = { checked: 0, queued: 0, errors: 0, pending: 0, budgetExhausted: false };
    const emailBudgetMs = Math.min(8_000, Math.max(0, startedAt + 55_000 - Date.now()));
    if (emailBudgetMs >= 6_000) {
      try { emailRecovery = await recoverPendingCommissionPaymentConfirmationEmails({ limit: 2, maxDurationMs: emailBudgetMs }); }
      catch {
        emailRecovery.errors++;
        logEvent("error", { event: "commission_payment_confirmation_recovery", outcome: "failed", reason: "email_recovery_failed" });
      }
    } else { emailRecovery.budgetExhausted = true; }
    const ok = autoReconciliation.errors === 0 && result.errors === 0 && emailRecovery.errors === 0;
    logEvent(ok ? "info" : "error", {
      event: "commission_payment_verification_cron", outcome: ok ? "success" : "failed",
      reason: ok ? undefined : "commission_verification_degraded", metadata: { ...result, autoReconciliation, confirmationRecovery: emailRecovery,
        providerHealth: JSON.stringify(autoReconciliation.providers),
      },
    });
    return NextResponse.json({ ok, autoReconciliation, ...result, emailRecovery }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
  } catch {
    logEvent("error", { event: "commission_payment_verification_cron", outcome: "failed", reason: "verification_sweep_failed", metadata: { autoReconciliation } });
    return NextResponse.json({ error: "Commission verification sweep failed.", autoReconciliation }, { status: 500 });
  }
}
