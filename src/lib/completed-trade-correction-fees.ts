import { createHash } from "node:crypto";
import {
  calculateTradeFinancialBreakdown, canonicalizeNonNegativeTradeAmount, canonicalizeTradeAmount,
  commissionAmountInput, sumCommissionAmounts, type TradeFinancialBreakdown,
} from "@alpha-traders/contracts";
import type { AlphaExchangeDb, CommissionRecord, PurchaseRequest } from "@/types/alpha-exchange";
import { CorrectionConflictError } from "./completed-trade-correction-errors";
import { recordedFiatTotal } from "./trade-receipt";
import { getApprovedCommissionBatches } from "./commission-batch-workflow";
import { getCommissionCheckouts } from "./commission-checkout-workflow";
import { applyOwnerCommissionResolution, commissionIsResolved } from "./commission-owner-resolution";
import { COMMISSION_GRACE_PERIOD_DAYS } from "./marketplace-policy";
import { tradeCorrectionCreditMicros, TRADE_CORRECTION_CREDIT } from "./trade-correction-credit";

export type CorrectionFeeRule = { mode: "default" } | { mode: "percent" | "fixed"; value: string };
export type CorrectionFeeInput = { usdtAmount: string; buyerFee?: CorrectionFeeRule; sellerFee?: CorrectionFeeRule };

const SCALE = BigInt(1_000_000);
const DEFAULT: CorrectionFeeRule = { mode: "default" };

function invalid(message: string): never { throw new CorrectionConflictError(message); }

function micros(decimal: string) {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/.test(decimal)) invalid("Enter a nonnegative amount with up to six decimal places.");
  const [whole, fraction = ""] = decimal.split(".");
  return BigInt(whole!) * SCALE + BigInt(fraction.padEnd(6, "0"));
}
function decimal(units: bigint) {
  const fraction = String(units % SCALE).padStart(6, "0").replace(/0+$/, "");
  return String(units / SCALE) + (fraction ? "." + fraction : "");
}
function ledgerNumber(units: bigint) {
  const value = decimal(units);
  const number = Number(value);
  if (units > BigInt(Number.MAX_SAFE_INTEGER) || micros(commissionAmountInput(number)) !== units) invalid("Commission exceeds supported ledger precision.");
  return number;
}
function savedMicros(value: number) {
  sumCommissionAmounts([value]); // Reject nonfinite or rounded historical ledger amounts.
  return micros(commissionAmountInput(value));
}
function rule(raw: CorrectionFeeRule) {
  if (!raw || typeof raw !== "object") invalid("Invalid fee selection.");
  if (raw.mode === "default") return DEFAULT;
  if (raw.mode !== "fixed" && raw.mode !== "percent") invalid("Select a fixed fee or a percentage.");
  const value = typeof raw.value === "string" && canonicalizeNonNegativeTradeAmount(raw.value);
  if (!value || (raw.mode === "percent" && micros(value) > BigInt(100) * SCALE)) invalid("Enter a valid fee or a percentage between 0 and 100.");
  return { mode: raw.mode, value } as CorrectionFeeRule;
}
function feeAmount(quantity: bigint, selected: CorrectionFeeRule, ordinary: string) {
  if (selected.mode === "default") return micros(ordinary);
  const value = micros(selected.value);
  return selected.mode === "fixed" ? value : (quantity * value + BigInt(50) * SCALE) / (BigInt(100) * SCALE);
}
function formatCents(amount: bigint) { return String(amount / BigInt(100)) + "." + String(amount % BigInt(100)).padStart(2, "0"); }

function recordedFinancials(request: PurchaseRequest, primary: CommissionRecord, ordinary: TradeFinancialBreakdown) {
  const receipt = request.completionReceipt;
  // Older receipts can omit a split, particularly with a seller-only commission.
  const totalCommissionUsdt = receipt?.totalPlatformFeeUsdt ?? commissionAmountInput(primary.commissionAmount);
  const gross = micros(totalCommissionUsdt);
  const savedSeller = receipt?.sellerFeeUsdt ?? (primary.sellerFeeAmount === undefined ? undefined : commissionAmountInput(primary.sellerFeeAmount));
  let buyerFeeUsdt = receipt?.buyerFeeUsdt ?? (primary.buyerFeeCollectedAmount === undefined ? undefined : commissionAmountInput(primary.buyerFeeCollectedAmount));
  if (buyerFeeUsdt === undefined) {
    if (savedSeller !== undefined && micros(savedSeller) <= gross) buyerFeeUsdt = decimal(gross - micros(savedSeller));
    else if (!request.feePolicyVersion && !primary.feePolicyVersion) buyerFeeUsdt = "0";
    else if (micros(ordinary.totalCommissionUsdt) === gross) buyerFeeUsdt = ordinary.buyerFeeUsdt;
    else invalid("The historical fee split is missing. Reconcile the original shares before editing.");
  }
  const sellerUnits = gross - micros(buyerFeeUsdt);
  if (sellerUnits < BigInt(0)) invalid("The saved fee split needs reconciliation before editing.");
  const sellerFeeUsdt = savedSeller ?? decimal(sellerUnits);
  if (micros(sellerFeeUsdt) !== sellerUnits) invalid("The saved fee split does not match the recorded obligation.");
  const savedFiat = recordedFiatTotal(receipt?.fiatAmount ?? request.fiatAmount);
  if (!savedFiat) invalid("The original fiat settlement amount needs reconciliation.");
  return {
    subtotal: receipt?.baseFiatAmount ?? ordinary.subtotal, buyerFiatFee: receipt?.buyerFeeFiat ?? ordinary.buyerFiatFee,
    fiatAmount: savedFiat, sellerFeeUsdt, buyerFeeUsdt, totalCommissionUsdt,
  };
}

/** Historic tolerance could forgive a shortfall; the newer policy carries it as a separate payable. */
function settledObligation(fee: CommissionRecord) {
  const assessed = savedMicros(fee.commissionAmount);
  if (fee.paymentProvider === "qa_reset") return { settled: BigInt(0), waived: assessed };
  const batch = (fee as CommissionRecord & { paymentBatchSettlement?: {
    commissionId: string; amountDueMicros: number; receivedMicros: number; waivedMicros: number; carriedMicros?: number; shortfallPolicy?: string;
  } }).paymentBatchSettlement;
  // Paid flags and owner attestations represent satisfied obligations, not evidence of a blockchain transfer.
  if (!batch) return { settled: assessed, waived: BigInt(0) };
  if (batch.commissionId !== fee.id || !Number.isSafeInteger(batch.amountDueMicros) || BigInt(batch.amountDueMicros) !== assessed
    || !Number.isSafeInteger(batch.receivedMicros) || batch.receivedMicros < 0
    || batch.waivedMicros !== Math.max(0, batch.amountDueMicros - batch.receivedMicros)) invalid("The paid allocation needs reconciliation.");
  if (batch.shortfallPolicy === "carry_forward_v1") {
    if (batch.carriedMicros !== batch.waivedMicros) invalid("The original carried balance needs reconciliation.");
    // Its separate shortfall ledger already owns any underpayment or excess; settle this obligation at face value.
    return { settled: assessed, waived: BigInt(0) };
  }
  if (batch.shortfallPolicy !== undefined || batch.carriedMicros) invalid("Unsupported historic commission settlement policy.");
  const waived = BigInt(batch.waivedMicros);
  return { settled: assessed - waived, waived };
}

function paymentInProgress(db: AlphaExchangeDb, fee: CommissionRecord) {
  return !!(fee.paymentSignature || fee.paymentSubmittedAt || fee.paymentVerificationStatus || fee.ownerResolution
    || "paymentBatchSettlement" in fee || fee.paidAt || fee.paymentExpectedAmountMode === "legacy_base"
    || getCommissionCheckouts(db).some(c => c.commissions.some(member => member.id === fee.id))
    || getApprovedCommissionBatches(db).some(batch => batch.commissionIds.includes(fee.id)));
}

export function planCompletedTradeFees(db: AlphaExchangeDb, request: PurchaseRequest, input: CorrectionFeeInput) {
  const originals = db.commissionRecords.filter(fee => fee.purchaseRequestId === request.id);
  if (originals.length !== 1) invalid("This trade needs one identifiable commission record before correction.");
  const primary = originals[0]!;
  const related = [primary, ...db.commissionRecords.filter(fee => fee.correctionForRequestId === request.id)];
  if (related.some(fee => fee.sellerId !== request.sellerId || fee.buyerId && fee.buyerId !== request.buyerId)
    || primary.tradeId && primary.tradeId !== request.tradeId || primary.listingId && primary.listingId !== request.listingId) invalid("Trade and commission identities do not match.");
  const usdtAmount = typeof input.usdtAmount === "string" && canonicalizeTradeAmount(input.usdtAmount);
  if (!usdtAmount) invalid("Enter the positive quantity actually sold, with up to six decimal places.");
  const price = request.pricePerUsdt ?? request.completionReceipt?.pricePerUsdt;
  if (!price) invalid("A recorded trade price is required for a financial correction.");
  const terms = { pricePerUsdt: price, feePolicyVersion: request.feePolicyVersion ?? primary.feePolicyVersion,
    commissionCalculationVersion: request.commissionCalculationVersion ?? primary.commissionCalculationVersion };
  const ordinaryBefore = calculateTradeFinancialBreakdown({ ...terms, usdtAmount: request.usdtAmount });
  const ordinary = calculateTradeFinancialBreakdown({ ...terms, usdtAmount });
  if (!ordinary || !ordinaryBefore) invalid("Trade quantity or agreed price is outside supported settlement precision.");
  const beforeFinancials = recordedFinancials(request, primary, ordinaryBefore);
  const saved = request.ownerCorrectedFees;
  const previous = (side: "buyer" | "seller"): CorrectionFeeRule => {
    const key = side === "buyer" ? "buyerFeeUsdt" : "sellerFeeUsdt";
    return saved?.[side === "buyer" ? "buyerFee" : "sellerFee"] ??
      (micros(beforeFinancials[key]) === micros(ordinaryBefore[key]) ? DEFAULT : { mode: "fixed", value: beforeFinancials[key] });
  };
  const priorBuyerFee = previous("buyer"), priorSellerFee = previous("seller");
  const buyerFee = rule(input.buyerFee ?? priorBuyerFee), sellerFee = rule(input.sellerFee ?? priorSellerFee);
  const quantity = micros(usdtAmount);
  const buyer = feeAmount(quantity, buyerFee, ordinary.buyerFeeUsdt), seller = feeAmount(quantity, sellerFee, ordinary.sellerFeeUsdt);
  const total = buyer + seller;
  ledgerNumber(total);
  const financials = { ...ordinary, sellerFeeUsdt: decimal(seller), buyerFeeUsdt: decimal(buyer), totalCommissionUsdt: decimal(total) };
  // Inclusive fiat rounds once; assign the cent remainder to the buyer fee.
  if (buyerFee.mode !== "default") {
    const priceCents = BigInt(price.split(".")[0]!) * BigInt(100) + BigInt((price.split(".")[1] ?? "").padEnd(2, "0"));
    const inclusive = ((quantity + buyer) * priceCents + SCALE / BigInt(2)) / SCALE;
    financials.fiatAmount = formatCents(inclusive);
    financials.buyerFiatFee = formatCents(inclusive - BigInt(ordinary.subtotal.replace(".", "")));
  }
  if (quantity === micros(canonicalizeTradeAmount(request.usdtAmount)!) && buyer === micros(beforeFinancials.buyerFeeUsdt)) {
    financials.fiatAmount = beforeFinancials.fiatAmount;
    financials.buyerFiatFee = beforeFinancials.buyerFiatFee;
    financials.subtotal = beforeFinancials.subtotal;
  }
  if (!Number.isSafeInteger(Number(financials.fiatAmount.replace(".", "")))) invalid("Fiat total exceeds supported settlement precision.");
  const open = related.filter(fee => !commissionIsResolved(fee));
  if (open.length > 1 || open.some(fee => !["pending", "overdue"].includes(fee.paymentStatus))) invalid("Multiple or unsupported open fees require reconciliation.");
  let paid = BigInt(0), waived = BigInt(0);
  for (const fee of related) {
    if (fee.paymentStatus === "paid") {
      const covered = settledObligation(fee);
      paid += covered.settled;
      waived += covered.waived;
    }
    else if (fee.paymentStatus === "waived" && !saved?.closedPayableIds.includes(fee.id)) waived += savedMicros(fee.commissionAmount);
  }
  const short = total - paid - waived;
  const outstanding = short > BigInt(0) ? short : BigInt(0), credit = paid > total ? paid - total : BigInt(0);
  ledgerNumber(credit);
  const payable = open[0];
  const changePayable = payable ? savedMicros(payable.commissionAmount) !== outstanding : outstanding > BigInt(0);
  // Even a split-only edit must not mutate an issued invoice's embedded financial fields.
  const changeOriginal = !!payable && payable.id === primary.id && (changePayable
    || seller !== micros(beforeFinancials.sellerFeeUsdt) || buyer !== micros(beforeFinancials.buyerFeeUsdt)
    || financials.fiatAmount !== beforeFinancials.fiatAmount);
  if (payable && (changePayable || changeOriginal) && paymentInProgress(db, payable)) invalid("A payment or checkout is already in progress. Resolve it before correcting this commission.");
  const oldCreditMicros = tradeCorrectionCreditMicros(db, request.sellerId, request.id);
  if (BigInt(oldCreditMicros) !== micros(saved?.creditUsdt ?? "0")) invalid("The previous correction credit needs reconciliation.");
  return { usdtAmount, beforeFinancials, financials, buyerFee, sellerFee, priorBuyerFee, priorSellerFee, feeRecordId: primary.id,
    creditUsdt: decimal(credit), outstandingUsdt: decimal(outstanding), oldCreditMicros,
    payableId: payable?.id, changePayable, changeOriginal };
}

type FeePlan = ReturnType<typeof planCompletedTradeFees>;

function assignReference(db: AlphaExchangeDb, fee: CommissionRecord, now: string, durableReservedMicros?: ReadonlySet<number>) {
  const reserved = new Set<number>(durableReservedMicros);
  for (const item of db.commissionRecords) {
    for (const value of [item.commissionAmount, item.paymentExpectedAmount, ...(item.paymentReservedExpectedAmounts ?? [])]) {
      if (value !== undefined) reserved.add(Number(savedMicros(value)));
    }
  }
  for (const checkout of getCommissionCheckouts(db)) {
    reserved.add(checkout.expectedMicros);
    if (checkout.roundedMicros) reserved.add(checkout.roundedMicros);
  }
  const base = savedMicros(fee.commissionAmount);
  let next = base + BigInt(1);
  while (reserved.has(Number(next)) && next - base <= BigInt(999999)) next++;
  if (next - base > BigInt(999999)) invalid("No unused exact payment reference is available.");
  if (fee.paymentExpectedAmount !== undefined) fee.paymentReservedExpectedAmounts = [...new Set([...(fee.paymentReservedExpectedAmounts ?? []), fee.paymentExpectedAmount])];
  fee.paymentExpectedAmount = ledgerNumber(next);
  fee.paymentExpectedAmountAssignedAt = now;
  fee.paymentExpectedAmountMode = "unique_v1";
}

/** The existing waiver command uses UUIDs; give its child operation a reproducible, distinct identifier. */
function waiverOperationId(requestId: string, operationId: string) {
  const hex = createHash("sha256").update(JSON.stringify(["completed-trade-fee-waiver-v1", requestId, operationId])).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

export function applyCompletedTradeFees(db: AlphaExchangeDb, request: PurchaseRequest, plan: FeePlan,
  context: { actorUserId: string; operationId: string; at: string; durableReservedMicros?: ReadonlySet<number> }) {
  const { actorUserId, operationId, at } = context;
  const actor = db.users.find(user => user.id === actorUserId);
  if (!actor || actor.disabled || !(actor.role === "owner" || actor.roles?.includes("owner"))) invalid("Only an active owner may correct a commission.");
  const payable = db.commissionRecords.find(fee => fee.id === plan.payableId);
  const closedPayableIds = [...(request.ownerCorrectedFees?.closedPayableIds ?? [])];
  const amount = ledgerNumber(micros(plan.outstandingUsdt));
  if (payable && plan.changePayable && amount === 0) {
    applyOwnerCommissionResolution(db, { commissionId: payable.id, actorUserId, operationId: waiverOperationId(request.id, operationId),
      outcome: "waived", reason: "Completed trade correction closed the former payable balance." }, at);
    closedPayableIds.push(payable.id);
  } else if (payable && (plan.changeOriginal || plan.changePayable)) {
    if (plan.changeOriginal) Object.assign(payable, { grossAmount: Number(plan.financials.fiatAmount),
      sellerFeeAmount: Number(plan.financials.sellerFeeUsdt), buyerFeeCollectedAmount: Number(plan.financials.buyerFeeUsdt), ownerCorrectedAmount: true });
    if (plan.changePayable) {
      payable.commissionAmount = amount;
      assignReference(db, payable, at, context.durableReservedMicros);
    }
    payable.updatedAt = at;
  } else if (!payable && amount > 0) {
    // Additional fees use the production owner-wallet route, never an old trade's retired destination.
    // The relational issuance guard verifies the route's activation at the instant of commit.
    const extra: CommissionRecord = { id: "commission-correction-" + operationId, source: "admin_manual",
      sellerId: request.sellerId, buyerId: request.buyerId, correctionForRequestId: request.id,
      issuedByUserId: actorUserId, issueReason: "Additional commission due after correction of trade " + (request.displayNumber ? "#" + request.displayNumber : request.id),
      checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" }, commissionCalculationVersion: "usdt_6dp_v2",
      rate: 0, grossAmount: 0, commissionAmount: amount, paymentStatus: "pending", createdAt: at, updatedAt: at,
      displayNumber: db.commissionRecords.reduce((last, row) => Math.max(last, row.displayNumber ?? 0), 0) + 1,
      dueAt: new Date(Date.parse(at) + COMMISSION_GRACE_PERIOD_DAYS * 86400000).toISOString() };
    if (db.commissionRecords.some(row => row.id === extra.id)) invalid("Correction operation already has a supplemental fee.");
    db.commissionRecords.push(extra);
    assignReference(db, extra, at, context.durableReservedMicros);
  }
  const creditDelta = Number(micros(plan.creditUsdt)) - plan.oldCreditMicros;
  if (creditDelta !== 0) db.auditLogs.unshift({ id: "trade-correction-credit-" + operationId, action: "commission_recorded",
    actorUserId, targetUserId: request.sellerId, purchaseRequestId: request.id, listingId: request.listingId, createdAt: at,
    details: "Seller commission credit reconciled after completed trade correction.",
    newValue: { kind: TRADE_CORRECTION_CREDIT, deltaMicros: creditDelta } });
  request.ownerCorrectedFees = { buyerFee: plan.buyerFee, sellerFee: plan.sellerFee, creditUsdt: plan.creditUsdt, closedPayableIds };
}
