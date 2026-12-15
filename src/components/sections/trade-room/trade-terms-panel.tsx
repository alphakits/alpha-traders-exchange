"use client";

import { useTradeRoomLocale } from "@/components/sections/trade-room/trade-room-locale";

import { roomText } from "@/lib/trade-room-copy";

import { tradeAmountLimitIssue } from "@/lib/listing-trade-limits";
import { areTradeAmountsLocked } from "@/lib/trade-amount-lock";
import { isKnownTradeRoomStatus } from "@/lib/smart-trade-guidance";
import { currencyText, moneyText } from "@/components/ui/currency-text";
import { ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChevronDown, PencilLine } from "lucide-react";
import { calculateTradeTermsQuote, tradeTermsQuoteValidationIssue, getCardlessCashAmountOptions, tradeCounterPriceIssue, isNegotiatingQuantityFixed, getTradeAmountAdjustmentCount, MAX_TRADE_AMOUNT_ADJUSTMENTS, type TradeTermsQuote } from "@alpha-traders/contracts";
import type { PurchaseRequest } from "@/types/alpha-exchange";
import { Button } from "@/components/ui/button";
import { GroupedDecimalInput } from "@/components/sections/usdt-exchange/usdt-number-input";
import { formatMoneyNumber } from "@/lib/accent-text";
import { ClientRequestTimeoutError, runClientRequest } from "@/lib/client-request-deadline";
import { TradeFinancialBreakdown } from "./trade-financial-breakdown";

export type TradeTermsDraftPreview = {
  requestId: string;
  updatedAt: string;
  terms: TradeTermsQuote;
};

function TradeTermsComparison({ request, terms, isAr }: {
  request: PurchaseRequest;
  terms: { usdtAmount: string; fiatAmount: string; pricePerUsdt: string };
  isAr: boolean;
}) {
  const roomLocale = useTradeRoomLocale(isAr ? "ar" : "en");
  const exactQuantityRequired = [request.usdtAmount, terms.usdtAmount]
    .some(value => /[1-9]/.test((value.split(".")[1] ?? "").slice(2)));
  const rows = [
    { label: roomText(roomLocale, isAr ? "السعر لكل USDT" : "Price per USDT", "Price per USDT"), value: <>{moneyText(request.pricePerUsdt ?? "—")} → {moneyText(terms.pricePerUsdt)} {currencyText(`${request.currency} / USDT`)}</> },
    { label: roomText(roomLocale, isAr ? "كمية USDT" : "USDT amount", "USDT amount"), value: <>{moneyText(request.usdtAmount)} → {moneyText(terms.usdtAmount)} {currencyText("USDT")}</> },
    { label: roomText(roomLocale, isAr ? "إجمالي الدفع" : "Total payment", "Total payment"), value: currencyText(`${request.currency} ${request.fiatAmount} → ${request.currency} ${terms.fiatAmount}`) },
  ];
  return <div className="min-w-0 space-y-2">
    <p className="text-xs text-[#D1D5DB]">{roomText(roomLocale, isAr ? "الشروط الحالية ← الشروط المقترحة" : "Current → Proposed", "Current → Proposed")}</p>
    <dl className="space-y-2">
      {rows.map(row => <div key={row.label} className="min-w-0">
        <dt className="text-xs text-[#D1D5DB]">{currencyText(row.label)}</dt>
        <dd className="mt-0.5"><p dir="ltr" className="break-words font-semibold tabular-nums">{row.value}</p></dd>
      </div>)}
    </dl>
    {exactQuantityRequired && <p className="text-xs text-[#D1D5DB]">
      {roomText(roomLocale, isAr ? "كميات USDT الدقيقة" : "Exact USDT amounts", "Exact USDT amounts")}: <bdi data-testid="trade-terms-exact-usdt" dir="ltr" className="select-all font-medium text-emerald-300">{formatMoneyNumber(request.usdtAmount)} → {formatMoneyNumber(terms.usdtAmount)} USDT</bdi>
    </p>}
  </div>;
}

export function TradeTermsPanel({ request: suppliedRequest, actorId, isAr, disabled, liveListingPrice, minimumTrade, maximumCounterUsdt, sellerCapacityIssue, onUpdated, onRefreshed, onBusyChange, onPreviewChange }: {
  request: PurchaseRequest; actorId: string; isAr: boolean; disabled?: boolean; liveListingPrice?: string;
  minimumTrade?: string; maximumCounterUsdt?: string; sellerCapacityIssue?: string | null;
  onUpdated: (request: PurchaseRequest) => void; onRefreshed?: (request: PurchaseRequest) => void; onBusyChange?: (busy: boolean) => boolean | void;
  onPreviewChange?: (preview: TradeTermsDraftPreview | null) => void;
}) {
  const roomLocale = useTradeRoomLocale(isAr ? "ar" : "en");
  const text = (en: string, ar: string, he: string) => roomLocale === "he" ? he : isAr ? ar : en;
  const [recoveredRequest, setRecoveredRequest] = useState<PurchaseRequest | null>(null);
  const request = recoveredRequest?.id === suppliedRequest.id
    && Date.parse(recoveredRequest.updatedAt) > Date.parse(suppliedRequest.updatedAt)
    ? recoveredRequest : suppliedRequest;
  const [activeAction, setActiveAction] = useState("");
  const [value, setValue] = useState("");
  const [cardlessCashAmount, setCardlessCashAmount] = useState("");
  const [amountUnit, setAmountUnit] = useState<"USDT" | "ILS">("USDT");
  const [busy, setBusy] = useState(false);
  const [error, setError, errorFeedbackKey] = useActionFeedbackState("");
  const [safety, setSafety] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editorKind, setEditorKind] = useState<"amount" | "counter">("amount");
  const inFlight = useRef(false);
  const seller = request.sellerId === actorId;
  const canCounter = request.status === "pending" && request.priceMode === "buyer_offer";
  const counter = canCounter && editorKind === "counter";
  const quantityFixed = isNegotiatingQuantityFixed(request);
  const paymentLocked = areTradeAmountsLocked(request);
  const adjustmentCount = getTradeAmountAdjustmentCount(request);
  const limitReached = adjustmentCount >= MAX_TRADE_AMOUNT_ADJUSTMENTS;
  const canCorrect = !paymentLocked && !limitReached;
  const proposal = request.termsProposal;
  const pending = proposal?.status === "pending";
  const counterProposalLocked = proposal?.kind === "counter_offer" ? !canCounter : pending && quantityFixed;
  const face = request.paymentMethod === "Face-to-Face (Meet in Person)";
  const cardless = request.paymentMethod === "Cardless ATM Withdrawal";
  const unit = cardless && !counter ? "ILS" : amountUnit;
  const includesBuyerFee = request.feePolicyVersion === "buyer_seller_1pct_v1";
  const calculationAction = counter ? "counter_offer" : unit === "ILS" ? "propose_ils_amount" : "propose_amount";
  const counterIssue = counter ? tradeCounterPriceIssue(request, value, liveListingPrice, roomLocale) : null;
  const quote = counterIssue ? null : calculateTradeTermsQuote(request, calculationAction, value,
    counter && cardless && cardlessCashAmount ? { cardlessCashAmount } : undefined);
  const limitIssue = (amount: string) => tradeAmountLimitIssue(amount, minimumTrade, maximumCounterUsdt, roomLocale);
  // Accepting a counter starts the trade. A correction only updates the agreed amount.
  const proposalIssue = pending && !proposal.partialDelivery
    ? (proposal.kind === "counter_offer" ? sellerCapacityIssue : null) ?? limitIssue(proposal.usdtAmount)
    : null;
  const quoteIssue = quote ? limitIssue(quote.usdtAmount) ?? tradeTermsQuoteValidationIssue(request, quote, roomLocale) : null;
  const correctedAmount = quote?.usdtAmount;
  const correctedTotal = quote?.fiatAmount;
  const correctedPrice = quote?.pricePerUsdt;
  const cashOptions = counter && cardless && correctedPrice
    ? getCardlessCashAmountOptions(correctedPrice, minimumTrade || "0", maximumCounterUsdt ?? "999999999", includesBuyerFee) : [];
  const previewActive = seller && editing && !pending && canCorrect && ((editorKind === "amount" && !quantityFixed) || counter);
  useEffect(() => {
    onPreviewChange?.(previewActive && correctedAmount && correctedTotal && correctedPrice
      ? { requestId: request.id, updatedAt: request.updatedAt, terms: { usdtAmount: correctedAmount, fiatAmount: correctedTotal, pricePerUsdt: correctedPrice } }
      : null);
    return () => onPreviewChange?.(null);
  }, [onPreviewChange, previewActive, correctedAmount, correctedTotal, correctedPrice, request.id, request.updatedAt]);
  if (!["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"].includes(request.status)) return null;
  if (![request.sellerId, request.buyerId].includes(actorId)) return null;
  if (pending && proposal?.partialDelivery) return null;
  if (!pending && (!seller || (quantityFixed && !canCounter))) return null;
  const lockedMessage = roomText(roomLocale, isAr ? "المبلغ مقفل بعد إرسال الدفعة أو مشاركة رمز السحب أو تأكيد النقد أو بدء إرسال USDT." : "The amount is locked after payment is sent, a withdrawal code is shared, cash is confirmed, or USDT release starts.", "The amount is locked after payment is sent, a withdrawal code is shared, cash is confirmed, or USDT release starts.");
  const counterLockedMessage = roomText(roomLocale, isAr ? "العرض المقابل متاح فقط قبل قبول الصفقة." : "Counter-offers are only available before the trade is accepted.", "Counter-offers are only available before the trade is accepted.");
  if (paymentLocked && !pending) return <div className="space-y-2">
    <Button type="button" variant="exchange-secondary" disabled className="min-h-11 w-auto rounded-xl border-slate-600 bg-slate-800 px-4 text-slate-400">{roomText(roomLocale, isAr ? "تعديل المبلغ" : "Adjust Amount", "Adjust Amount")}</Button>
    <p data-testid="trade-amount-locked" className="max-w-md text-xs text-[#D1D5DB]">{lockedMessage}</p>
  </div>;

  async function submit(action: string) {
    if (disabled || inFlight.current) return;
    if (paymentLocked && !["withdraw_terms", "decline_terms"].includes(action)) return;
    if (["accept_counter_offer", "accept_amount"].includes(action) && (proposalIssue || counterProposalLocked)) return;
    if (["counter_offer", "accept_counter_offer"].includes(action) && !canCounter) return;
    if (limitReached && ["propose_amount", "propose_ils_amount", "counter_offer"].includes(action)) return;
    if (["counter_offer", "propose_amount", "propose_ils_amount"].includes(action) && (!quote || quoteIssue)) return;
    if (onBusyChange?.(true) === false) return;
    inFlight.current = true; setBusy(true); setActiveAction(action); setError("");
    let failureCode = "";
    let failureStatus = 0;
    try {
      const { response, body } = await runClientRequest(new AbortController(), 15_000, async (signal) => {
        const response = await fetch(`/api/alpha-exchange/purchase-requests/${request.id}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, signal,
          body: JSON.stringify({ action, value, proposalId: proposal?.id, expectedUpdatedAt: request.updatedAt, safetyAcknowledged: safety,
            ...(action === "counter_offer" && cardless && cardlessCashAmount ? { cardlessCashAmount } : {}) }),
        });
        const body = await response.json() as { request?: PurchaseRequest; error?: string; code?: string };
        return { response, body };
      });
      failureCode = body.code ?? "";
      failureStatus = response.status;
      if (!response.ok || !body.request || body.request.id !== request.id
        || body.request.buyerId !== request.buyerId || body.request.sellerId !== request.sellerId
        || !isKnownTradeRoomStatus(body.request.status)) throw new Error(body.error || "Could not confirm the change. Refresh and try again.");
      onUpdated(body.request); setValue(""); setCardlessCashAmount(""); setEditing(false);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "";
      const uncertain = caught instanceof ClientRequestTimeoutError || failureStatus === 0;
      let refreshed = false;
      if (failureStatus === 409 || uncertain) {
        // Read back the canonical state without repeating a financial command.
        // Chat/read receipts can advance updatedAt while the seller is typing.
        try {
          const latest = await runClientRequest(new AbortController(), 8_000, async signal => {
            const response = await fetch(`/api/alpha-exchange/trade-room/${request.id}`, {
              cache: "no-store", signal,
            });
            if (!response.ok) throw new Error("Refresh unavailable");
            return await response.json() as { request?: PurchaseRequest };
          });
          const fresh = latest.request;
          if (fresh?.id === request.id && fresh.buyerId === request.buyerId
            && fresh.sellerId === request.sellerId && isKnownTradeRoomStatus(fresh.status)
            && Number.isFinite(Date.parse(fresh.updatedAt))
            && Date.parse(fresh.updatedAt) >= Date.parse(request.updatedAt)) {
            setRecoveredRequest(fresh);
            onRefreshed?.(fresh);
            refreshed = true;
          }
        } catch { /* Keep the draft and explain how to recover below. */ }
      }
      const errorText = failureCode === "stale-counter-offer"
        ? text("This counter-offer changed. Review the latest offer before choosing again.", "تغيّر العرض المقابل. راجع آخر عرض قبل الموافقة أو الرفض.", "ההצעה הנגדית השתנתה. בדקו את ההצעה העדכנית לפני בחירה נוספת.")
        : /Trade changed|Refresh before proposing|no longer current/i.test(message)
          ? text("The trade was updated. Your draft is saved—review it, then send again.", "تحدّثت الصفقة. مسودتك محفوظة؛ راجعها ثم أرسل من جديد.", "העסקה עודכנה. הטיוטה נשמרה; בדקו אותה ושלחו שוב.")
        : ["seller-not-ready", "commission-due", "SELLER_COMMISSION_DUE"].includes(failureCode)
          ? text("The seller must settle the pending commission before this trade can start. The offer is saved.", "على البائع تسديد العمولة المستحقة لبدء الصفقة. العرض محفوظ.", "על המוכר להסדיר את העמלה הפתוחה לפני התחלת העסקה. ההצעה נשמרה.")
        : ["buyer-active-trade-exists", "ACTIVE_TRADE_EXISTS", "PURCHASE_REQUEST_ALREADY_SUBMITTED"].includes(failureCode)
          ? text("Review your open purchases. You can have up to 3 open requests, one per seller, including price offers.", "راجع مشترياتك المفتوحة. يمكنك فتح 3 طلبات كحد أقصى، طلب واحد لكل بائع، بما فيها عروض الأسعار.", "בדקו את הרכישות הפתוחות שלכם. אפשר לפתוח עד 3 בקשות, אחת לכל מוכר, כולל הצעות מחיר.")
        : failureCode === "trade-disputed" || /Resolve the dispute/i.test(message)
          ? text("This trade is paused while the dispute is reviewed.", "الصفقة متوقفة لحين مراجعة النزاع.", "העסקה מושהית עד לבדיקת המחלוקת.")
        : /available balance|trade limits|no longer available|listing-amount-unavailable/.test(message + failureCode)
          ? text("This amount is outside the listing's available balance or limits. Review the amount before sending.", "المبلغ يتجاوز الرصيد المتاح أو حدود العرض. راجع المبلغ قبل الإرسال.", "הסכום חורג מהיתרה או ממגבלות המודעה. בדקו את הסכום לפני שליחה.")
        : /two-adjustment limit/i.test(message)
          ? text("Both changes have been used. You can still respond to the pending offer.", "تم استخدام التعديلين. ما زال بإمكانك الرد على العرض المعلّق.", "שני השינויים נוצלו. עדיין אפשר להשיב להצעה הממתינה.")
        : uncertain
          ? text("The response was interrupted. Check the latest trade before trying again.", "انقطع تأكيد العملية. تحقق من آخر حالة للصفقة قبل المحاولة مجددًا.", "קבלת האישור הופסקה. בדקו את מצב העסקה העדכני לפני ניסיון נוסף.")
        : text(message || "Could not confirm the change. Review the offer and try again.", "تعذر تأكيد التغيير. راجع السعر والمبلغ وحدود العرض قبل المحاولة مجددًا.", "לא ניתן לאשר את השינוי. בדקו את המחיר, הסכום ומגבלות המודעה לפני ניסיון נוסף.");
      setError(errorText + (refreshed
        ? text(" Latest trade loaded.", " تم تحميل آخر حالة للصفقة.", " מצב העסקה העדכני נטען.")
        : failureStatus === 409 || uncertain
          ? text(" Refresh the trade before retrying.", " حدّث الصفقة قبل إعادة المحاولة.", " רעננו את העסקה לפני ניסיון נוסף.") : ""));
    } finally { inFlight.current = false; setBusy(false); setActiveAction(""); onBusyChange?.(false); }
  }

  return <section data-testid="trade-amount-action" className={`space-y-3 ${pending ? "max-w-md rounded-xl border border-sky-300/30 bg-sky-400/10 p-4" : ""}`} aria-label={roomText(roomLocale, isAr ? "تعديل شروط الصفقة" : "Trade terms", "Trade terms")}>
    {pending ? <p className="font-semibold text-[#FDE68A]">{seller
      ? proposal.kind === "counter_offer"
        ? text("Counter-offer sent — waiting for the buyer", "تم إرسال العرض المقابل — بانتظار المشتري", "ההצעה נשלחה — ממתינים לקונה")
        : text("Proposal sent — waiting for the buyer", "تم إرسال التعديل — بانتظار المشتري", "העדכון נשלח — ממתינים לקונה")
      : text("Your response is needed — review the seller's offer", "بانتظار ردك — راجع عرض البائع", "נדרשת תגובתכם — בדקו את הצעת המוכר")}</p> : <>
      <div className="flex w-full flex-col items-start gap-2">
      {!quantityFixed ? <Button type="button" variant="exchange-secondary" className="min-h-11 w-auto rounded-xl px-4 font-semibold disabled:border-slate-600 disabled:bg-slate-800 disabled:text-slate-400" aria-expanded={editing && editorKind === "amount" && canCorrect} aria-controls="trade-amount-editor"
        disabled={disabled || busy || !seller || !canCorrect} onClick={() => { setEditorKind("amount"); setValue(""); setEditing(!editing || editorKind !== "amount"); }}>
        <span className="flex items-center gap-2"><PencilLine className="h-4 w-4" aria-hidden="true" />{currencyText(roomText(roomLocale, isAr ? "تعديل المبلغ" : "Adjust Amount", "Adjust Amount"))}<ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${editing && editorKind === "amount" ? "rotate-180" : ""}`} aria-hidden="true" /></span>
      </Button> : null}
      {canCounter ? <Button type="button" variant="exchange-secondary" className="min-h-12 w-full rounded-xl px-5 text-base font-semibold sm:w-auto" aria-expanded={editing && counter && canCorrect} aria-controls="trade-amount-editor" disabled={disabled || busy || !canCorrect} onClick={() => { setEditorKind("counter"); setValue(""); setCardlessCashAmount(""); setEditing(!editing || !counter); }}>
        <span className="flex min-w-0 items-center justify-center gap-2">
          <ArrowLeftRight className="h-5 w-5 shrink-0" aria-hidden="true" />
          {roomText(roomLocale, isAr ? "تقديم عرض مقابل" : "Make a counter-offer", "Make a counter-offer")}
          <ChevronDown className={`h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none ${editing && counter ? "rotate-180" : ""}`} aria-hidden="true" />
        </span>
      </Button> : null}
      </div>
      {!quantityFixed && <p className="max-w-md text-xs text-[#D1D5DB]">{currencyText(roomText(roomLocale, isAr ? "يمكن تعديل المبلغ قبل إرسال الدفعة أو مشاركة رمز السحب أو تأكيد النقد. موافقة المشتري مطلوبة." : "Adjust the amount before payment is sent, a withdrawal code is shared, or cash is confirmed. Buyer approval is required.", "Adjust the amount before payment is sent, a withdrawal code is shared, or cash is confirmed. Buyer approval is required."))}</p>}
    </>}
    {seller ? <p data-testid="trade-adjustment-count" className="max-w-md text-xs text-[#D1D5DB]">{limitReached
      ? (roomText(roomLocale, isAr ? "تم استخدام التعديلين (2/2). لا يمكن تقديم تعديلات أخرى." : "Adjustment limit reached (2/2). No further proposals are available.", "Adjustment limit reached (2/2). No further proposals are available."))
      : (roomLocale === "he" ? <>עדכונים שנוצלו: <bdi dir="ltr">{adjustmentCount} / 2</bdi></> : isAr ? <>التعديلات المستخدمة: <bdi dir="ltr">{adjustmentCount} / 2</bdi></> : `${adjustmentCount} / 2 adjustments used`)}</p> : null}
    {pending ? <>
      {paymentLocked || counterProposalLocked ? <p role="status" className="text-sm">{paymentLocked ? lockedMessage : counterLockedMessage}</p> : null}
      {proposalIssue ? <p role="status" className="text-sm text-amber-200">{currencyText(proposalIssue)}</p> : null}
      <TradeTermsComparison request={request} terms={proposal} isAr={isAr} />
      <TradeFinancialBreakdown terms={{ ...request, ...proposal }} currency={request.currency} isAr={isAr} seller={seller} />
      {cardless && proposal.kind === "counter_offer" ? <p className="text-sm text-[#FDE68A]">{Number(proposal.fiatAmount) === Number(request.fiatAmount)
        ? (roomText(roomLocale, isAr ? "مبلغ السحب ثابت. تتغير كمية USDT حسب السعر الجديد، وتحتاج إلى موافقة المشتري." : "The ATM cash amount stays the same. The USDT amount changes at the new rate and requires buyer approval.", "The ATM cash amount stays the same. The USDT amount changes at the new rate and requires buyer approval."))
        : (roomText(roomLocale, isAr ? "يتغير مبلغ السحب بهذا الاقتراح. بعد الموافقة، يلزم رمز سحب جديد يطابق الإجمالي المقترح." : "This proposal changes the ATM cash amount. After approval, a new withdrawal code must match the proposed total.", "This proposal changes the ATM cash amount. After approval, a new withdrawal code must match the proposed total."))}</p> : null}
      {includesBuyerFee ? <p className="commission-notice text-sm">{roomText(roomLocale, isAr ? "الإجمالي يشمل عمولة المشتري 1%. لا تُضف العمولة مرة أخرى." : "Total includes the buyer’s 1% fee. Do not add it again.", "Total includes the buyer’s 1% fee. Do not add it again.")}</p> : null}
      <p className="text-sm">{currencyText(roomText(roomLocale, isAr ? "راجع الكمية والسعر والإجمالي قبل الموافقة." : "Check the amount, price, and total before accepting.", "Check the amount, price, and total before accepting."))}</p>
      {!seller ? <p className="text-xs text-[#D1D5DB]">{proposal.kind === "counter_offer"
        ? text("Accept to start the trade at these terms. Declining keeps your original offer.", "بالموافقة تبدأ الصفقة بهذه الشروط. رفض العرض المقابل يُبقي عرضك الأصلي.", "אישור יתחיל את העסקה בתנאים האלה. דחיית ההצעה משאירה את ההצעה המקורית.")
        : text("Accept to update the amount. Declining keeps the current terms.", "بالموافقة يتم تحديث المبلغ. الرفض يُبقي الشروط الحالية.", "אישור יעדכן את הסכום. דחייה משאירה את התנאים הנוכחיים.")}</p> : null}
      <div className="flex flex-wrap gap-2" aria-busy={busy}>
        {seller ? <Button disabled={disabled || busy} variant="exchange-secondary" onClick={() => void submit("withdraw_terms")}>{activeAction === "withdraw_terms" ? text("Withdrawing…", "جارٍ سحب العرض…", "מבטלים את ההצעה…") : roomText(roomLocale, isAr ? "سحب الاقتراح" : "Withdraw proposal", "Withdraw proposal")}</Button> : <>
          <Button variant="exchange" disabled={disabled || busy || paymentLocked || counterProposalLocked || Boolean(proposalIssue)} onClick={() => void submit(proposal.kind === "counter_offer" ? "accept_counter_offer" : "accept_amount")}>{activeAction === "accept_counter_offer" || activeAction === "accept_amount" ? text("Accepting…", "جارٍ الموافقة…", "מאשרים…") : roomText(roomLocale, isAr ? "موافقة على الشروط" : "Accept these terms", "Accept these terms")}</Button>
          <Button disabled={disabled || busy} variant="exchange-secondary" onClick={() => void submit("decline_terms")}>{activeAction === "decline_terms" ? text("Declining…", "جارٍ رفض العرض…", "דוחים את ההצעה…") : roomText(roomLocale, isAr ? "رفض الاقتراح" : "Decline proposal", "Decline proposal")}</Button>
        </>}
      </div>
    </> : editing && seller && canCorrect && ((editorKind === "amount" && !quantityFixed) || counter) ? <form id="trade-amount-editor" onSubmit={event => { event.preventDefault(); if (event.currentTarget.reportValidity()) void submit(calculationAction); }} className="group max-w-md space-y-3 rounded-xl border border-sky-300/30 bg-sky-400/10 p-4">
      {!counter && !cardless && request.currency === "ILS" ? <label className="block text-sm">{roomText(roomLocale, isAr ? "التعديل حسب" : "Adjust by", "Adjust by")}<select aria-label={roomText(roomLocale, isAr ? "وحدة التعديل" : "Adjustment unit", "Adjustment unit")} value={amountUnit} onChange={event => { setAmountUnit(event.target.value as "USDT" | "ILS"); setValue(""); }} disabled={disabled || busy} className="mt-2 block min-h-11 w-full rounded-lg border border-sky-300/20 bg-black p-2"><option className="currency-money" value="USDT">USDT</option><option className="currency-money" value="ILS">{roomText(roomLocale, isAr ? "إجمالي الدفع بالشيكل" : "Total ILS payment", "Total ILS payment")}</option></select></label> : null}
      <label className="commission-notice block text-sm">{currencyText(counter ? (roomText(roomLocale, isAr ? "السعر المقابل بالشيكل لكل USDT" : "Counter price in ILS per USDT", "Counter price in ILS per USDT")) : cardless ? (roomText(roomLocale, isAr ? "مبلغ السحب الجديد بالشيكل" : "New withdrawal amount (ILS)", "New withdrawal amount (ILS)")) : unit === "ILS" ? (roomText(roomLocale, isAr ? "إجمالي الدفع الصحيح بالشيكل (يشمل حصة المشتري إن وجدت)" : "Correct total ILS payment (including buyer fee if applicable)", "Correct total ILS payment (including buyer fee if applicable)")) : (roomText(roomLocale, isAr ? "كمية USDT الصحيحة" : "Correct USDT amount", "Correct USDT amount")))}
        <GroupedDecimalInput key={calculationAction} value={value} onValueChange={next => { setValue(next); setCardlessCashAmount(""); }} maxIntegerDigits={counter ? 7 : 9} maxFractionDigits={counter ? 2 : 6} required disabled={disabled || busy} placeholder={formatMoneyNumber(counter ? request.pricePerUsdt ?? "" : unit === "ILS" ? request.fiatAmount : request.usdtAmount)} className="currency-money mt-2 text-left" />
      </label>
      {counter && counterIssue ? <p role="status" className="text-sm text-amber-200">{currencyText(counterIssue)}</p> : null}
      {quoteIssue ? <p role="status" className="text-sm text-amber-200">{currencyText(quoteIssue)}</p> : null}
      {counter && cardless && quote ? <label className="block text-sm">{roomText(roomLocale, isAr ? "مبلغ رمز السحب للعرض المقابل" : "ATM cash amount for counter-offer", "ATM cash amount for counter-offer")}
        <select aria-label={roomText(roomLocale, isAr ? "مبلغ رمز السحب للعرض المقابل" : "ATM cash amount for counter-offer", "ATM cash amount for counter-offer")} value={cardlessCashAmount} onChange={event => setCardlessCashAmount(event.target.value)} disabled={disabled || busy} className="mt-2 block min-h-11 w-full rounded-lg border border-sky-300/20 bg-black p-2">
          <option value="">{roomText(roomLocale, isAr ? "احتفظ بكمية USDT الحالية" : "Keep the current USDT quantity", "Keep the current USDT quantity")}</option>
          {cashOptions.map(option => <option key={option.ilsAmount} value={option.ilsAmount}>ILS {Number(option.ilsAmount).toLocaleString("en-US")}</option>)}
        </select>
        {cashOptions.some(option => Number(option.ilsAmount) === Number(request.fiatAmount)) && !cardlessCashAmount ? <Button type="button" variant="exchange-secondary" size="sm" className="mt-2 min-h-11" disabled={disabled || busy}
          onClick={() => setCardlessCashAmount(String(Number(request.fiatAmount)))}>
          {text("Keep current cash amount", "نفس مبلغ السحب الحالي", "שמירת סכום המשיכה הנוכחי")} · ILS {Number(request.fiatAmount).toLocaleString("en-US")}
        </Button> : null}
        <span className="mt-1 block text-xs text-[#D1D5DB]">{roomText(roomLocale, isAr ? "اختيار مبلغ رمز مختلف يعيد حساب كمية USDT. تظهر الكمية والإجمالي للمشتري قبل الموافقة." : "Choosing a cash amount recalculates USDT. The buyer must approve the displayed quantity and total.", "Choosing a cash amount recalculates USDT. The buyer must approve the displayed quantity and total.")}</span>
      </label> : null}
      {!counter && cardless ? <p className="text-sm">{currencyText(roomText(roomLocale, isAr ? "من 100 إلى 10,000 شيكل بمضاعفات 100. تُحسب كمية USDT بالسعر المتفق عليه مع احتساب عمولة المشتري إن وجدت. بعد موافقة المشتري، يرسل رمزًا مطابقًا للمبلغ الجديد." : "100–10,000 ILS in steps of 100. USDT is calculated at the agreed price with the buyer fee included when applicable. After accepting, the buyer sends a code matching the new total.", "100–10,000 ILS in steps of 100. USDT is calculated at the agreed price with the buyer fee included when applicable. After accepting, the buyer sends a code matching the new total."))}</p> : null}
      {correctedAmount && correctedTotal ? <div data-testid="trade-adjustment-preview" className="group-has-[:invalid]:hidden space-y-1 rounded-lg border border-emerald-500/30 bg-black/30 p-3 text-sm" aria-live="polite">
        {quote ? <TradeTermsComparison request={request} terms={quote} isAr={isAr} /> : null}
        {quote ? <TradeFinancialBreakdown terms={{ ...request, ...quote }} currency={request.currency} isAr={isAr} seller={seller} /> : null}
        {counter ? <p className="text-[#FDE68A]">{cardlessCashAmount
          ? (roomText(roomLocale, isAr ? "اختير مبلغ سحب جديد. يجب أن يوافق المشتري على كمية USDT والإجمالي الجديدين. إذا تغير مبلغ السحب، يلزم رمز جديد مطابق." : "A cash amount was selected. The buyer must approve the recalculated USDT and total. A changed cash amount requires a new matching code.", "A cash amount was selected. The buyer must approve the recalculated USDT and total. A changed cash amount requires a new matching code."))
          : (roomText(roomLocale, isAr ? "كمية USDT ثابتة. يتغير إجمالي الدفع وعمولة المشتري بالعملة المحلية حسب السعر الجديد. عمولة USDT تعتمد على الكمية." : "USDT quantity stays fixed. The payment total and buyer fee in the payment currency change with the rate. USDT commission is based on quantity.", "USDT quantity stays fixed. The payment total and buyer fee in the payment currency change with the rate. USDT commission is based on quantity."))}</p> : null}
        {includesBuyerFee ? <p className="commission-notice">{roomText(roomLocale, isAr ? "الإجمالي يشمل عمولة المشتري 1%. لا تُضف العمولة مرة أخرى." : "Total includes the buyer’s 1% fee. Do not add it again.", "Total includes the buyer’s 1% fee. Do not add it again.")}</p> : null}
        <p className="text-xs text-[#D1D5DB]">{currencyText(roomText(roomLocale, isAr ? `العمولة والخصم من العرض على ${correctedAmount} USDT عند الإكمال.` : `Commission and listing deduction use ${correctedAmount} USDT on completion.`, "Commission and listing deduction use {0} USDT on completion.", [correctedAmount]))}</p>
      </div> : null}
      <p className="text-sm">{currencyText(roomText(roomLocale, isAr ? "انتظر موافقة المشتري قبل إرسال المال أو USDT." : "Wait for buyer approval before sending money or USDT.", "Wait for buyer approval before sending money or USDT."))}</p>
      {!counter && <p className="text-xs text-[#D1D5DB]">{currencyText(roomText(roomLocale, isAr ? "يمكن زيادة المبلغ أو تخفيضه ضمن رصيد العرض وحدوده. يُسمح باقتراحين فقط، حتى إذا رُفض الاقتراح أو سُحب." : "Increase or decrease within the listing's available balance and trade limits. Submitted proposals count toward the limit, even if declined or withdrawn.", "Increase or decrease within the listing's available balance and trade limits. Submitted proposals count toward the limit, even if declined or withdrawn."))}</p>}
      {counter && face && !request.sellerSafetyAcknowledged ? <label className="flex gap-2 text-sm"><input type="checkbox" checked={safety} onChange={(event) => setSafety(event.target.checked)} />{currencyText(roomText(roomLocale, isAr ? "أوافق على اللقاء في مكان عام آمن والتحقق من النقد قبل إرسال USDT." : "I agree to meet in a safe public place and verify cash before sending USDT.", "I agree to meet in a safe public place and verify cash before sending USDT."))}</label> : null}
      <Button variant="exchange" type="submit" className="min-h-12 w-full font-bold sm:w-auto" aria-busy={busy} disabled={disabled || busy || !value.trim() || (!correctedAmount || !correctedTotal) || Boolean(quoteIssue) || (counter && face && !request.sellerSafetyAcknowledged && !safety)}>{busy ? (roomText(roomLocale, isAr ? "جارٍ الإرسال…" : "Sending…", "Sending…")) : counter ? (roomText(roomLocale, isAr ? "إرسال عرض مقابل" : "Send counter-offer", "Send counter-offer")) : (roomText(roomLocale, isAr ? "إرسال التصحيح للموافقة" : "Propose corrected amount", "Propose corrected amount"))}</Button>
    </form> : null}
    {error ? <ActionFeedback revealKey={errorFeedbackKey} as="p" role="alert" className="text-sm text-red-300">{currencyText(error)}</ActionFeedback> : null}
  </section>;
}
