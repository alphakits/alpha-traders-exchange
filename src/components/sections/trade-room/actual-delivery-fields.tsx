"use client";

import { useRef, useState } from "react";
import { fetchClientJson } from "@/lib/client-request-deadline";
import { actualDeliveryPreview, canonicalizeTradeAmount, deliveryCopy, getTradeAmountAdjustmentCount, MAX_TRADE_AMOUNT_ADJUSTMENTS } from "@alpha-traders/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "@/i18n/navigation";
import { isFaceToFacePaymentMethod } from "@/lib/marketplace-payment-methods";
import { TradeFinancialBreakdown } from "./trade-financial-breakdown";
import type { PurchaseRequest } from "@/types/alpha-exchange";

export function ActualDeliveryFields({ request, locale, seller, value, disabled, onValue, onChange }: {
  request: PurchaseRequest; locale: string; seller: boolean; value: string; disabled: boolean;
  onValue: (value: string) => void; onChange: () => Promise<unknown>;
}) {
  const copy = deliveryCopy(locale);
  const [cash, setCash] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const proposal = request.termsProposal?.partialDelivery && request.termsProposal.status === "pending" ? request.termsProposal : undefined;
  const actual = actualDeliveryPreview(request, proposal?.usdtAmount ?? value);
  const expectedCash = proposal?.fiatAmount ?? actual.breakdown?.fiatAmount;
  const cashMatches = Boolean(expectedCash && canonicalizeTradeAmount(cash) === canonicalizeTradeAmount(expectedCash));
  const canReport = isFaceToFacePaymentMethod(request.paymentMethod) && !request.usdtDemandId && !request.usdtDemandOfferId
    && getTradeAmountAdjustmentCount(request) < MAX_TRADE_AMOUNT_ADJUSTMENTS && actual.partial;
  const locked = disabled || busy;

  async function submit(action: string) {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setError(""); setBusy(true);
    try {
      const { response, payload } = await fetchClientJson<{ request?: PurchaseRequest; error?: string }>(`/api/alpha-exchange/purchase-requests/${encodeURIComponent(request.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, value: actual.amount, actualCash: cash, proposalId: proposal?.id, expectedUpdatedAt: request.updatedAt }),
      });
      if (!response.ok || payload?.request?.id !== request.id) throw new Error(payload?.error || copy.failed);
      await onChange();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.failed);
      await onChange().catch(() => undefined);
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <div className="space-y-2 rounded-xl border border-white/15 p-3" data-testid="actual-delivery">
    {proposal ? <p className="text-sm font-semibold">{seller ? copy.pending : copy.review} <bdi dir="ltr">{proposal.usdtAmount} USDT · {request.currency} {proposal.fiatAmount}</bdi></p>
      : <label className="block text-sm font-medium">{copy.amount}
          <Input dir="ltr" inputMode="decimal" maxLength={24} value={value} disabled={locked} onChange={event => { onValue(event.target.value); setCash(""); }} />
        </label>}
    {actual.breakdown && actual.amount && request.pricePerUsdt ? <TradeFinancialBreakdown terms={{ ...request, usdtAmount: actual.amount, pricePerUsdt: request.pricePerUsdt, fiatAmount: actual.breakdown.fiatAmount }} currency={request.currency} isAr={locale === "ar"} seller={seller} collapsible={actual.matches} /> : null}
    {((proposal && !seller) || (!proposal && canReport)) && <label className="block text-sm">{seller ? copy.cash : copy.paid} ({request.currency})
      <Input dir="ltr" inputMode="decimal" maxLength={24} value={cash} onChange={event => setCash(event.target.value)} disabled={locked} />
    </label>}
    {proposal ? <div className="flex flex-wrap gap-2">
      {seller ? <Button type="button" disabled={locked} onClick={() => void submit("withdraw_terms")}>{copy.withdraw}</Button> : <>
        <Button type="button" variant="exchange" disabled={locked || !cashMatches} onClick={() => void submit("confirm_partial_delivery")}>{copy.accept}</Button>
        <Button type="button" variant="exchange-secondary" disabled={locked} onClick={() => void submit("decline_terms")}>{copy.decline}</Button>
      </>}
    </div> : !actual.matches && <>
      {canReport ? <Button type="button" variant="exchange" disabled={locked || !cashMatches} onClick={() => void submit("report_partial_delivery")}>{copy.report}</Button> : null}
      {(actual.amount && (!canReport || (cash && !cashMatches))) ? <Link className="block text-sm text-sky-300 underline" href="/support">{copy.support}</Link> : null}
      <Button type="button" variant="exchange-secondary" disabled={locked} onClick={() => { onValue(request.usdtAmount); setCash(""); }}>{copy.useAgreed}</Button>
    </>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </div>;
}
