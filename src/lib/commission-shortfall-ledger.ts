import { commissionIsResolved, validOwnerCommissionResolution } from "./commission-owner-resolution";
import { createHash } from "node:crypto";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";
import { COMMISSION_TOLERANCE_MICROS } from "./commission-tolerance.mjs";
import { checkoutWalletAddress } from "./commission-checkout-destination";

export const SHORTFALL_POLICY = "carry_forward_v1";
const SETTLEMENT = "commission_shortfall_balance_v1";
const APPLIED = "commission_shortfall_applied_v1";
function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function ledger(snapshot: AlphaExchangeDb) {
  return snapshot.auditLogs.filter((entry) => [SETTLEMENT, APPLIED].includes(String(object(entry.newValue)?.kind)));
}
/** Historical settlements have no balance event and are never reopened. */
export function commissionShortfallBalances(snapshot: AlphaExchangeDb) {
  const balances = new Map<string, number>();
  const ids = new Set<string>();
  for (const entry of ledger(snapshot)) {
    const value = object(entry.newValue)!;
    if (ids.has(entry.id) || typeof value.sellerId !== "string" || value.sellerId !== entry.targetUserId
      || value.policy !== SHORTFALL_POLICY || !Number.isSafeInteger(value.deltaMicros)) throw new Error("Invalid commission shortfall ledger");
    ids.add(entry.id);
    const total = (balances.get(value.sellerId) ?? 0) + Number(value.deltaMicros);
    if (!Number.isSafeInteger(total)) throw new Error("Commission shortfall exceeds supported precision");
    balances.set(value.sellerId, total);
  }
  for (const balance of balances.values()) if (balance < 0) throw new Error("Invalid negative commission shortfall");
  return balances;
}

export interface CommissionPaymentSummary {
  dueUsdt: number;
  receivedUsdt: number;
  carriedUsdt: number;
  confirmation?: {
    source: "automatic_blockchain";
    network: "TRC20" | "BEP20" | "ERC20";
    confirmedAt: string;
  };
}

/** Presentation evidence only: a manual paid flag must never imply blockchain verification. */
function automaticPaymentConfirmation(snapshot: AlphaExchangeDb,
  entry: AlphaExchangeDb["auditLogs"][number], value: Record<string, unknown>,
  due: number, received: number): CommissionPaymentSummary["confirmation"] {
  const checkout = object(value.checkout), receipt = object(value.receipt), route = object(checkout?.onchainRoute);
  const network = checkout?.network;
  if (!checkout || !receipt || !route || !["TRC20", "BEP20", "ERC20"].includes(String(network))
    || entry.action !== "commission_paid" || entry.actorUserId !== entry.targetUserId
    || value.kind !== "commission_checkout_settled_v1" || typeof checkout.id !== "string"
    || entry.id !== checkout.id + ":settled" || value.checkoutId !== checkout.id
    || checkout.sellerId !== entry.targetUserId || checkout.dueMicros !== due
    || receipt.amountMicros !== received || !Number.isFinite(Date.parse(entry.createdAt))
    || typeof checkout.createdAt !== "string" || !Number.isFinite(Date.parse(checkout.createdAt))
    || Date.parse(entry.createdAt) < Date.parse(checkout.createdAt)
    || receipt.network !== network || typeof receipt.signature !== "string"
    || !(network === "TRC20" ? /^[a-f0-9]{64}$/i : /^0x[a-f0-9]{64}$/i).test(receipt.signature)
    || !Number.isSafeInteger(receipt.timestamp) || Number(receipt.timestamp) < Date.parse(checkout.createdAt)
    || !Array.isArray(checkout.commissions) || checkout.commissions.length === 0) return undefined;
  const destination = checkoutWalletAddress({ network: String(network), onchainRoute: route });
  if (!destination || receipt.recipient !== destination) return undefined;
  const issued = snapshot.auditLogs.find(row => row.id === checkout.id + ":issued"
    && row.actorUserId === checkout.sellerId && row.targetUserId === checkout.sellerId);
  const issuance = object(issued?.newValue);
  if (issuance?.kind !== "commission_checkout_issued_v1"
    || JSON.stringify(issuance.checkout) !== JSON.stringify(checkout)) return undefined;
  const receiptKey = network === "TRC20" ? receipt.signature.toLowerCase()
    : "evm:" + route.chainId + ":" + receipt.signature.slice(2).toLowerCase();
  if (network !== "TRC20" && receipt.receiptKey !== receiptKey) return undefined;
  const ids = new Set<string>();
  let memberDue = 0;
  for (const raw of checkout.commissions) {
    const member = object(raw);
    if (!member || typeof member.id !== "string" || ids.has(member.id)
      || !Number.isSafeInteger(member.dueMicros) || Number(member.dueMicros) <= 0) return undefined;
    ids.add(member.id);
    const paid = snapshot.commissionRecords.find(row => row.id === member.id && row.sellerId === checkout.sellerId);
    const payment = object((paid as typeof paid & { paymentBatchSettlement?: unknown })?.paymentBatchSettlement);
    if (!paid || paid.paymentStatus !== "paid" || paid.paymentVerificationStatus !== "verified"
      || paid.paymentSignature !== receipt.signature || paid.paymentNetwork !== network
      || paid.recipientWalletAddress !== destination || paid.paidAt !== entry.createdAt
      || paid.createdAt !== member.createdAt || Math.round(paid.commissionAmount * 1e6) !== member.dueMicros
      || payment?.batchId !== checkout.id || payment.signatureKey !== receiptKey
      || payment.groupReceivedMicros !== received || payment.groupDueMicros !== due
      || payment.shortfallPolicy !== SHORTFALL_POLICY) return undefined;
    memberDue += Number(member.dueMicros);
  }
  if (!Number.isSafeInteger(memberDue) || memberDue !== due) return undefined;
  return { source: "automatic_blockchain", network: network as "TRC20" | "BEP20" | "ERC20", confirmedAt: entry.createdAt };
}

/** Display only provider-verified settlements under the prospective policy. */
export function lastCommissionPayment(snapshot: AlphaExchangeDb, sellerId: string): CommissionPaymentSummary | null {
  const entry = snapshot.auditLogs.filter((row) => row.targetUserId === sellerId
    && ["commission_checkout_settled_v1", "commission_batch_receipt_settled_v1"].includes(String(object(row.newValue)?.kind)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  // A newer manual decision must never inherit an older automatic receipt banner.
  const latestOwner = snapshot.commissionRecords.filter(record => record.sellerId === sellerId && validOwnerCommissionResolution(snapshot, record))
    .map(record => record.ownerResolution!).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
  if (latestOwner && (!entry || latestOwner.recordedAt >= entry.createdAt)) return null;
  const value = object(entry?.newValue);
  const plan = object(value?.plan);
  if (value?.shortfallPolicy !== SHORTFALL_POLICY || !plan) return null;
  const due = Number(plan.expectedMicros), received = Number(plan.receivedMicros), carried = Number(value.carriedMicros);
  if (![due, received, carried].every(Number.isSafeInteger) || due <= 0 || received <= 0
    || carried !== Math.max(0, due - received)) return null;
  const confirmation = entry ? automaticPaymentConfirmation(snapshot, entry, value, due, received) : undefined;
  return { dueUsdt: due / 1e6, receivedUsdt: received / 1e6, carriedUsdt: carried / 1e6,
    ...(confirmation ? { confirmation } : {}) };
}

export function commissionPaymentNotice(receivedMicros: number, carriedMicros: number, hasOutstanding: boolean, automaticBlockchain = false) {
  const amount = (micros: number) => (micros / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });
  const shortfallEn = carriedMicros > 0 ? ` The remaining ${amount(carriedMicros)} USDT ${hasOutstanding ? "is included in your commission balance" : "will be added to your next commission"}. Your commission rate has not changed.` : "";
  const shortfallAr = carriedMicros > 0 ? ` ${hasOutstanding ? "أُضيف المبلغ المتبقي" : "سيُضاف المبلغ المتبقي"}، ${amount(carriedMicros)} USDT، ${hasOutstanding ? "إلى رصيد عمولاتك" : "إلى عمولتك التالية"}. نسبة عمولتك لم تتغيّر.` : "";
  const confirmedEn = automaticBlockchain
    ? `Payment received and confirmed automatically by the blockchain. Received: ${amount(receivedMicros)} USDT.`
    : `Payment verified: ${amount(receivedMicros)} USDT received.`;
  const confirmedAr = automaticBlockchain
    ? `تم استلام الدفعة وتأكيدها تلقائيًا عبر البلوكشين. المبلغ المستلم: ${amount(receivedMicros)} USDT.`
    : `تم تأكيد الدفع واستلام ${amount(receivedMicros)} USDT.`;
  const clearedEn = automaticBlockchain ? "No commission payment is due now. Your commission restriction is cleared. You can continue selling." : "No commission payment is due now.";
  const clearedAr = automaticBlockchain ? "لا توجد دفعة عمولة مستحقة الآن. تم رفع قيد العمولة ويمكنك متابعة البيع." : "لا توجد دفعة عمولة مستحقة الآن.";
  return {
    message: `${confirmedEn}${shortfallEn} ${hasOutstanding ? "View your remaining balance in Pay commission." : clearedEn}`,
    messageAr: `${confirmedAr}${shortfallAr} ${hasOutstanding ? "راجع المبلغ المتبقي في صفحة دفع العمولة." : clearedAr}`,
  };
}

/** Run only in the same canonical transaction as a provider-verified settlement. */
export function recordCommissionShortfall(snapshot: AlphaExchangeDb, input: {
  settlementId: string; sellerId: string; shortfallMicros: number; excessMicros: number; createdAt: string;
}) {
  for (const amount of [input.shortfallMicros, input.excessMicros]) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Invalid commission settlement amount");
  }
  if (input.shortfallMicros && input.excessMicros) throw new Error("Conflicting commission settlement amounts");
  const id = `${input.settlementId}:shortfall`;
  const previous = snapshot.auditLogs.find((entry) => entry.id === id);
  if (previous) {
    const value = object(previous.newValue);
    if (value?.kind !== SETTLEMENT || value.sellerId !== input.sellerId
      || value.shortfallMicros !== input.shortfallMicros || value.excessMicros !== input.excessMicros) throw new Error("Commission shortfall settlement changed");
    return Number(value.appliedExcessMicros);
  }
  const balance = commissionShortfallBalances(snapshot).get(input.sellerId) ?? 0;
  const appliedExcessMicros = Math.min(balance, input.excessMicros);
  const deltaMicros = input.shortfallMicros - appliedExcessMicros;
  if (deltaMicros) snapshot.auditLogs.unshift({ id, action: "commission_recorded", actorUserId: input.sellerId,
    targetUserId: input.sellerId, createdAt: input.createdAt,
    details: "Verified payment shortfall carried forward; excess first offsets an outstanding carried balance. No historical waiver changed.",
    newValue: { kind: SETTLEMENT, policy: SHORTFALL_POLICY, sellerId: input.sellerId,
      sourceSettlementId: input.settlementId, shortfallMicros: input.shortfallMicros,
      excessMicros: input.excessMicros, appliedExcessMicros, deltaMicros } });
  return appliedExcessMicros;
}


function isOwnerWalletPolicy(value: unknown) {
  const policy = object(value);
  return policy?.version === 3 && policy.id === "owner_wallet_usdt_v3" && Object.keys(policy).length === 2;
}

/** A standalone pooled balance may inherit only from its own verified owner
 * payments. Mixed or incomplete historical evidence stays available for review. */
function hasOnlyOwnerWalletShortfalls(snapshot: AlphaExchangeDb, seller: string, createdAt: string) {
  const sources = ledger(snapshot).filter(entry => entry.targetUserId === seller
    && object(entry.newValue)?.kind === SETTLEMENT && Number(object(entry.newValue)?.deltaMicros) > 0);
  if (!sources.length) return false;
  return sources.every(entry => {
    const balance = object(entry.newValue)!;
    const sourceId = balance.sourceSettlementId;
    if (typeof sourceId !== "string" || entry.id !== sourceId + ":shortfall"
      || entry.actorUserId !== seller || balance.sellerId !== seller
      || balance.deltaMicros !== balance.shortfallMicros
      || !Number.isFinite(Date.parse(entry.createdAt))
      || Date.parse(entry.createdAt) > Date.parse(createdAt)) return false;
    const issued = snapshot.auditLogs.find(row => row.id === sourceId + ":issued"
      && row.actorUserId === seller && row.targetUserId === seller);
    const issuance = object(issued?.newValue);
    const checkout = object(issuance?.checkout);
    const route = object(checkout?.onchainRoute);
    if (issuance?.kind !== "commission_checkout_issued_v1" || checkout?.id !== sourceId
      || checkout.sellerId !== seller || checkout.createdAt !== issued?.createdAt
      || !isOwnerWalletPolicy(checkout.checkoutPolicy) || route?.network !== checkout.network
      || typeof route?.recipient !== "string" || !route.recipient
      || !Array.isArray(checkout.commissions) || !checkout.commissions.length
      || !Number.isSafeInteger(checkout.dueMicros) || Number(checkout.dueMicros) <= 0) return false;
    let due = 0, received = 0;
    let groupReceived: number | undefined, signature: string | undefined;
    const ids = new Set<string>();
    for (const raw of checkout.commissions) {
      const member = object(raw);
      if (typeof member?.id !== "string" || ids.has(member.id)
        || !Number.isSafeInteger(member.dueMicros) || Number(member.dueMicros) <= 0) return false;
      ids.add(member.id);
      const fee = snapshot.commissionRecords.find(row => row.id === member.id && row.sellerId === seller);
      const payment = object((fee as typeof fee & { paymentBatchSettlement?: unknown })?.paymentBatchSettlement);
      if (!fee || !isOwnerWalletPolicy(fee.checkoutPolicy) || fee.onchainRoute !== undefined
        || fee.paymentStatus !== "paid" || fee.paymentVerificationStatus !== "verified"
        || fee.createdAt !== member.createdAt || fee.paidAt !== entry.createdAt
        || Math.round(fee.commissionAmount * 1e6) !== member.dueMicros
        || fee.paymentNetwork !== checkout.network || fee.recipientWalletAddress !== route.recipient
        || typeof fee.paymentSignature !== "string" || !/^(?:0x)?[a-f0-9]{64}$/i.test(fee.paymentSignature)
        || payment?.batchId !== sourceId || payment.shortfallPolicy !== SHORTFALL_POLICY
        || payment.amountDueMicros !== member.dueMicros || payment.groupDueMicros !== checkout.dueMicros
        || !Number.isSafeInteger(payment.groupReceivedMicros) || Number(payment.groupReceivedMicros) <= 0
        || !Number.isSafeInteger(payment.receivedMicros) || Number(payment.receivedMicros) < 0
        || (groupReceived !== undefined && groupReceived !== payment.groupReceivedMicros)
        || (signature !== undefined && signature !== fee.paymentSignature)) return false;
      groupReceived = Number(payment.groupReceivedMicros); signature = fee.paymentSignature;
      due += Number(member.dueMicros); received += Number(payment.receivedMicros);
    }
    return Number.isSafeInteger(due) && Number.isSafeInteger(received)
      && due === checkout.dueMicros && received === groupReceived
      && due - received === balance.shortfallMicros;
  });
}

/** Attach the balance to the next debt without changing previously issued amounts. */
export function materializeCommissionShortfalls(snapshot: AlphaExchangeDb, createdAt: string, sellerId?: string) {
  let changed = false;
  for (const [seller, balance] of commissionShortfallBalances(snapshot)) {
    if (!balance || (sellerId && seller !== sellerId)) continue;
    const unpaid = snapshot.commissionRecords.filter((record) => record.sellerId === seller && !commissionIsResolved(record));
    // A single allowed shortfall stays deferred. Concurrent old instructions may
    // create a larger balance; collect it immediately instead of accumulating waivers.
    if (!unpaid.length && balance <= COMMISSION_TOLERANCE_MICROS) continue;
    const sources = ledger(snapshot).filter((entry) => entry.targetUserId === seller).map((entry) => entry.id).sort();
    const id = `carry-${createHash("sha256").update(JSON.stringify([seller, sources])).digest("hex").slice(0, 32)}`;
    if (snapshot.commissionRecords.some((record) => record.id === id)) throw new Error("Commission shortfall already applied");
    const dueAt = unpaid.map((record) => record.dueAt).filter((date): date is string => Boolean(date && Number.isFinite(Date.parse(date)))).sort()[0];
    // A newly materialized balance belongs to the same payable policy as its
    // current debt. Existing fees and previously issued instructions stay intact.
    const inheritsCurrentPolicy = unpaid.length > 0 && unpaid.every(record =>
      isOwnerWalletPolicy(record.checkoutPolicy) && record.onchainRoute === undefined);
    const inheritsSettledPolicy = unpaid.length === 0 && hasOnlyOwnerWalletShortfalls(snapshot, seller, createdAt);
    const checkoutPolicy = inheritsCurrentPolicy || inheritsSettledPolicy
      ? { version: 3 as const, id: "owner_wallet_usdt_v3" as const } : undefined;
    snapshot.commissionRecords.push({ id, sellerId: seller, source: "tolerance_carry_forward",
      ...(checkoutPolicy ? { checkoutPolicy } : {}),
      commissionCalculationVersion: "usdt_6dp_v2", rate: 0, grossAmount: 0,
      commissionAmount: balance / 1e6, paymentStatus: "pending", createdAt, updatedAt: createdAt,
      dueAt: dueAt ?? new Date(Date.parse(createdAt) + 3 * 86_400_000).toISOString(),
      issueReason: "Unpaid balance from an earlier verified commission payment. This is not an additional trading fee." });
    snapshot.auditLogs.unshift({ id: `${id}:applied`, action: "commission_recorded", actorUserId: seller,
      targetUserId: seller, createdAt, details: "Carried shortfall included once in the next payable commission balance.",
      newValue: { kind: APPLIED, policy: SHORTFALL_POLICY, sellerId: seller, commissionId: id, deltaMicros: -balance } });
    changed = true;
  }
  return changed;
}
