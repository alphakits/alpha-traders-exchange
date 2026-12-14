import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TradeTermsPanel } from "./trade-terms-panel";
import type { PurchaseRequest } from "@/types/alpha-exchange";

const base = { id: "request-1", buyerId: "buyer", sellerId: "seller", status: "pending", priceMode: "buyer_offer", pricePerUsdt: "3.00", listingPriceAtRequest: "3.35", usdtAmount: "250", fiatAmount: "750.00", currency: "ILS", paymentMethod: "Bank Transfer", updatedAt: "2026-09-21T00:00:00Z" } as PurchaseRequest;
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("trade proposal controls", () => {
  it.each(["fetch", "body"])("releases the shared trade lock after a stalled proposal %s without repeating it", async (phase) => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => phase === "fetch" ? new Promise(() => {})
      : Promise.resolve({ ok: true, json: () => new Promise(() => {}) }));
    vi.stubGlobal("fetch", fetch);
    const updated = vi.fn(); const lock = vi.fn();
    render(<TradeTermsPanel request={base} actorId="seller" isAr={false} onUpdated={updated} onBusyChange={lock} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Send counter-offer" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(23_000); });
    expect(lock).toHaveBeenLastCalledWith(false);
    expect(updated).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((fetch.mock.calls as unknown as [string, RequestInit][])[0][0]).toContain("/purchase-requests/");
    expect((fetch.mock.calls as unknown as [string, RequestInit][])[1][0]).toContain("/trade-room/");
    expect((screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("sends a counter-offer from the seller's current request", async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ request: base }) });
    vi.stubGlobal("fetch", fetch);
    const updated = vi.fn();
    render(<TradeTermsPanel request={base} actorId="seller" isAr={false} onUpdated={updated} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Send counter-offer" }));
    await waitFor(() => expect(updated).toHaveBeenCalledWith(base));
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ action: "counter_offer", value: "3.10", expectedUpdatedAt: base.updatedAt });
  });
  it("shows the exact proposal and accepts its ID, without a new request", async () => {
    const request = { ...base, termsProposal: { id: "offer-2", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "250.125", pricePerUsdt: "3.10", fiatAmount: "775.39", createdAt: base.updatedAt } };
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ request }) }); vi.stubGlobal("fetch", fetch);
    render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
    expect(screen.getByText((_, element) => element?.tagName === "P" && /250.13 USDT/.test(element.textContent ?? ""))).toBeTruthy();
    expect(screen.getByTestId("trade-terms-exact-usdt").textContent).toBe("250 → 250.125 USDT");
    fireEvent.click(screen.getByRole("button", { name: "Accept these terms" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ action: "accept_counter_offer", proposalId: "offer-2" });
  });
  it.each([false, true])("shows exact quantities before accepting terms that round to the same summary, Arabic=%s", async isAr => {
    const request = { ...base, usdtAmount: "250.001", termsProposal: { id: "micro-quantity", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "250.004", pricePerUsdt: "3.10", fiatAmount: "775.01", createdAt: base.updatedAt } };
    const fetch = vi.fn().mockResolvedValue(Response.json({ request })); vi.stubGlobal("fetch", fetch);
    render(<TradeTermsPanel request={request} actorId="buyer" isAr={isAr} onUpdated={vi.fn()} />);
    const exact = screen.getByTestId("trade-terms-exact-usdt");
    expect(exact.textContent).toBe("250.001 → 250.004 USDT");
    expect(exact.getAttribute("dir")).toBe("ltr");
    expect(exact.closest("details, [hidden]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: isAr ? "موافقة على الشروط" : "Accept these terms" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ action: "accept_counter_offer", proposalId: "micro-quantity" });
    expect(request.termsProposal.usdtAmount).toBe("250.004");
  });
  it.each(["payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const)("explains why amount adjustment is locked at %s", (status) => {
    render(<TradeTermsPanel request={{ ...base, status }} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Adjust Amount" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/amount is locked/)).toBeTruthy();
  });
});


it.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"].flatMap(paymentMethod => ["pending", "accepted"].map(status => ({ paymentMethod, status: status as "pending" | "accepted" }))))("proposes a correction and requires buyer approval for $paymentMethod at $status", async ({ paymentMethod, status }) => {
  const request = { ...base, status, priceMode: "listing_price" as const, paymentMethod };
  const proposed = { ...request, termsProposal: { id: "amount-1", kind: "amount_correction" as const, status: "pending" as const, usdtAmount: "300", fiatAmount: "900.00", pricePerUsdt: "3.00", createdAt: request.updatedAt } };
  const fetch = vi.fn().mockResolvedValue(Response.json({ request: proposed }));
  vi.stubGlobal("fetch", fetch);
  const updated = vi.fn();
  const { rerender } = render(<TradeTermsPanel request={request} actorId="seller" isAr={false} onUpdated={updated} />);
  fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
  fireEvent.change(screen.getByLabelText(paymentMethod === "Cardless ATM Withdrawal" ? "New withdrawal amount (ILS)" : "Correct USDT amount"), { target: { value: paymentMethod === "Cardless ATM Withdrawal" ? "900" : "300" } });
  fireEvent.click(screen.getByRole("button", { name: "Propose corrected amount" }));
  await waitFor(() => expect(updated).toHaveBeenCalledWith(proposed));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ action: paymentMethod === "Cardless ATM Withdrawal" ? "propose_ils_amount" : "propose_amount", value: paymentMethod === "Cardless ATM Withdrawal" ? "900" : "300", expectedUpdatedAt: request.updatedAt });
  rerender(<TradeTermsPanel request={proposed} actorId="buyer" isAr={false} onUpdated={updated} />);
  fireEvent.click(screen.getByRole("button", { name: "Accept these terms" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ action: "accept_amount", proposalId: "amount-1" });
});

it("does not submit a correction while another trade mutation owns the lock", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<TradeTermsPanel request={{ ...base, status: "pending", priceMode: "listing_price" }} actorId="seller" isAr={false} onUpdated={vi.fn()} onBusyChange={() => false} />);
  fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
  fireEvent.change(screen.getByLabelText("Correct USDT amount"), { target: { value: "300" } });
  fireEvent.click(screen.getByRole("button", { name: "Propose corrected amount" }));
  expect(fetch).not.toHaveBeenCalled();
});

it("submits an ILS total correction for buyer approval", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ request: base }));
  vi.stubGlobal("fetch", fetch);
  render(<TradeTermsPanel request={{ ...base, status: "pending", priceMode: "listing_price" }} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Adjustment unit" }), { target: { value: "ILS" } });
  const input = screen.getByLabelText("Correct total ILS payment (including buyer fee if applicable)") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "1404.50" } });
  expect(input.value).toBe("1,404.50");
  fireEvent.change(input, { target: { value: "1,404.5000001" } });
  fireEvent.click(screen.getByRole("button", { name: "Propose corrected amount" }));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "1,404.50" } });
  fireEvent.click(screen.getByRole("button", { name: "Propose corrected amount" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ action: "propose_ils_amount", value: "1404.50" });
});

it("keeps an amount draft after acceptance and closes it once payment is sent", () => {
  const { rerender } = render(<TradeTermsPanel request={{ ...base, priceMode: "listing_price" }} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"Adjust Amount"}));
  fireEvent.change(screen.getByLabelText("Correct USDT amount"), {target:{value:"150"}});
  rerender(<TradeTermsPanel request={{...base,status:"accepted"}} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  expect((screen.getByLabelText("Correct USDT amount") as HTMLInputElement).value).toBe("150");
  expect((screen.getByRole("button", {name:"Propose corrected amount"}) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole("button", {name:"Make a counter-offer"})).toBeNull();
  rerender(<TradeTermsPanel request={{...base,status:"payment_sent"}} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  expect(screen.queryByLabelText("Correct USDT amount")).toBeNull();
  expect((screen.getByRole("button", {name:"Adjust Amount"}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByTestId("trade-amount-locked")).toBeTruthy();
});

it("prevents the buyer accepting a proposal after payment has been sent", () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  const request = {...base,status:"payment_sent" as const,termsProposal:{id:"stale",kind:"amount_correction" as const,status:"pending" as const,usdtAmount:"500",fiatAmount:"1500",pricePerUsdt:"3",createdAt:base.updatedAt}};
  render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
  const accept=screen.getByRole("button",{name:"Accept these terms"});
  expect((accept as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(accept);
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toContain("amount is locked");
});

it.each([false, true])("disables further counteroffers and hides quantity editing during negotiation, Arabic=%s", isAr => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  render(<TradeTermsPanel request={{...base, amountAdjustmentCount: 2}} actorId="seller" isAr={isAr} onUpdated={vi.fn()} />);
  const adjust = screen.queryByRole("button", {name:isAr ? "تعديل المبلغ" : "Adjust Amount"});
  const counter = screen.getByRole("button", {name:isAr ? "تقديم عرض مقابل" : "Make a counter-offer"});
  expect(adjust).toBeNull();
  expect((counter as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(counter);
  expect(document.getElementById("trade-amount-editor")).toBeNull();
  expect(screen.getByTestId("trade-adjustment-count").textContent).toContain("2/2");
  expect(fetch).not.toHaveBeenCalled();
});

it("closes an open editor if the other seller tab uses the second adjustment", () => {
  const {rerender} = render(<TradeTermsPanel request={{...base, priceMode: "listing_price", amountAdjustmentCount: 1}} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", {name:"Adjust Amount"}));
  expect(screen.getByLabelText("Correct USDT amount")).toBeTruthy();
  rerender(<TradeTermsPanel request={{...base, priceMode: "listing_price", amountAdjustmentCount: 2}} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  expect(screen.queryByLabelText("Correct USDT amount")).toBeNull();
  expect(screen.getByRole("button", {name:"Adjust Amount"}).getAttribute("aria-expanded")).toBe("false");
});

it.each(["pending", "accepted"] as const)("still lets the buyer approve the second proposal at %s before payment", async status => {
  const request = {...base, status, priceMode: "listing_price" as const, amountAdjustmentCount: 2, termsProposal:{id:"second",kind:"amount_correction" as const,status:"pending" as const,usdtAmount:"150",fiatAmount:"450",pricePerUsdt:"3",createdAt:base.updatedAt}};
  const fetch = vi.fn().mockResolvedValue(Response.json({request})); vi.stubGlobal("fetch", fetch);
  render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
  const accept=screen.getByRole("button", {name:"Accept these terms"});
  expect((accept as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(accept);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({action:"accept_amount",proposalId:"second"});
});

it("does not reinterpret an open counter-price draft as an amount when the trade is accepted", () => {
  const { rerender } = render(<TradeTermsPanel request={base} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
  rerender(<TradeTermsPanel request={{ ...base, status: "accepted" }} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  expect(screen.queryByLabelText("Counter price in ILS per USDT")).toBeNull();
  expect(screen.queryByLabelText("Correct USDT amount")).toBeNull();
  expect(screen.getByRole("button", { name: "Adjust Amount" }).getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
  expect((screen.getByLabelText("Correct USDT amount") as HTMLInputElement).value).toBe("");
});

it("keeps legacy counter-offer approval locked after acceptance while allowing withdrawal or decline", () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  const request = { ...base, status: "accepted" as const, termsProposal: { id: "old-counter", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "250", fiatAmount: "775.00", pricePerUsdt: "3.10", createdAt: base.updatedAt } };
  render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
  const accept = screen.getByRole("button", { name: "Accept these terms" }) as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  fireEvent.click(accept);
  expect(fetch).not.toHaveBeenCalled();
  expect((screen.getByRole("button", { name: "Decline proposal" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Counter-offers are only available before");
});

it.each([false, true])("offers accepted amount adjustments with the payment boundary explained, Arabic=%s", isAr => {
  render(<TradeTermsPanel request={{ ...base, status: "accepted", tradeCreatedAt: base.updatedAt, priceOfferAcceptedAt: base.updatedAt }} actorId="seller" isAr={isAr} onUpdated={vi.fn()} />);
  expect((screen.getByRole("button", { name: isAr ? "تعديل المبلغ" : "Adjust Amount" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByText(isAr ? /قبل إرسال الدفعة أو مشاركة رمز السحب أو تأكيد النقد/ : /before payment is sent, a withdrawal code is shared, or cash is confirmed/)).toBeTruthy();
});

it.each(["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"])("previews counter-offer totals including the buyer fee for %s", paymentMethod => {
  const cardless = paymentMethod === "Cardless ATM Withdrawal";
  render(<TradeTermsPanel request={{ ...base, paymentMethod, feePolicyVersion: "buyer_seller_1pct_v1", pricePerUsdt: "3.09", usdtAmount: cardless ? "416.546509" : "420", fiatAmount: cardless ? "1300.00" : "1310.78" }} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
  const preview = screen.getByTestId("trade-adjustment-preview");
  expect(preview.textContent).toContain(cardless ? "416.55 → 416.55 USDT" : "420.00 → 420.00 USDT");
  expect(preview.textContent).toContain(cardless ? "1,304.21" : "1,315.02");
  expect(preview.textContent).toContain("1% fee");
  if (cardless) {
    expect(preview.textContent).toContain("USDT quantity stays fixed");
    expect((screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("100");
  }
  fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.101" } });
  expect((screen.getByLabelText("Counter price in ILS per USDT") as HTMLInputElement).checkValidity()).toBe(false);
  expect(screen.getByLabelText("Counter price in ILS per USDT").getAttribute("aria-invalid")).toBe("true");
});

it.each([false, true])("shows the exact 3.40 ATM total and requires an explicit cash choice, Arabic=%s", async isAr => {
  const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", feePolicyVersion: "buyer_seller_1pct_v1" as const, commissionCalculationVersion: "usdt_6dp_v2" as const, usdtAmount: "92.821782", fiatAmount: "300.00", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" };
  const proposed = { ...request, termsProposal: { id: "atm-counter", kind: "counter_offer" as const, status: "pending" as const, calculationPolicy: "cardless_selected_cash_v2" as const, usdtAmount: "116.482236", fiatAmount: "400.00", pricePerUsdt: "3.40", createdAt: base.updatedAt } };
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const updated = vi.fn();
  const previewChanged = vi.fn();
  render(<TradeTermsPanel request={request} actorId="seller" isAr={isAr} onUpdated={updated} onPreviewChange={previewChanged} />);
  const counter = screen.getByRole("button", { name: isAr ? "تقديم عرض مقابل" : "Make a counter-offer" });
  fireEvent.click(counter);
  expect(counter.getAttribute("aria-expanded")).toBe("true");
  const input = screen.getByLabelText(isAr ? "السعر المقابل بالشيكل لكل USDT" : "Counter price in ILS per USDT") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "3.40" } });
  const preview = screen.getByTestId("trade-adjustment-preview");
  expect(preview.textContent).toContain("92.82 → 92.82 USDT");
  expect(preview.textContent).toContain("3.20 → 3.40");
  expect(preview.textContent).toContain("ILS 300.00 → ILS 318.75");
  expect(within(preview).getByTestId("trade-subtotal").textContent).toContain("315.59");
  expect(within(preview).getByTestId("trade-buyer-fee").textContent).toContain("3.16");
  expect(within(preview).getByTestId("trade-total-commission").textContent).toContain("1.856436 USDT");
  expect(previewChanged).toHaveBeenLastCalledWith({ requestId: request.id, updatedAt: request.updatedAt,
    terms: { usdtAmount: "92.821782", fiatAmount: "318.75", pricePerUsdt: "3.40" } });
  const submit = screen.getByRole("button", { name: isAr ? "إرسال عرض مقابل" : "Send counter-offer" });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(submit);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox", { name: isAr ? "مبلغ رمز السحب للعرض المقابل" : "ATM cash amount for counter-offer" }), { target: { value: "400" } });
  expect(preview.textContent).toContain("92.82 → 116.48 USDT");
  expect(preview.textContent).toContain("ILS 300.00 → ILS 400.00");
  expect(within(preview).getByTestId("trade-total-commission").textContent).toContain("2.329644 USDT");
  expect((submit as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(input.disabled).toBe(true);
  expect(submit.getAttribute("aria-busy")).toBe("true");
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({ action: "counter_offer", value: "3.40", cardlessCashAmount: "400", expectedUpdatedAt: request.updatedAt });
  await act(async () => { finish(Response.json({ request: proposed })); });
  expect(updated).toHaveBeenCalledWith(proposed);
  expect(previewChanged).toHaveBeenLastCalledWith(null);
  expect(screen.queryByLabelText(isAr ? "السعر المقابل بالشيكل لكل USDT" : "Counter price in ILS per USDT")).toBeNull();
});

it.each(["300.00", "400.00"])("discloses the exact pending ATM cash terms (%s) before approval", fiatAmount => {
  const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", usdtAmount: "92.821782", fiatAmount: "300.00", pricePerUsdt: "3.20", termsProposal: { id: "review-counter", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "90.009001", fiatAmount, pricePerUsdt: "3.30", createdAt: base.updatedAt } };
  render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
  expect(screen.getByTestId("trade-amount-action").textContent).toContain(`ILS 300.00 → ILS ${fiatAmount}`);
  expect(screen.getByText(fiatAmount === "300.00" ? /ATM cash amount stays the same/ : /new withdrawal code must match/)).toBeTruthy();
  expect((screen.getByRole("button", { name: "Accept these terms" }) as HTMLButtonElement).disabled).toBe(false);
});

it.each(["Bank Transfer", "Face-to-Face (Meet in Person)"])("recalculates the 3.20 to 3.40 payment and all fee lines for %s", paymentMethod => {
  const request = { ...base, paymentMethod, sellerSafetyAcknowledged: true, feePolicyVersion: "buyer_seller_1pct_v1" as const, commissionCalculationVersion: "usdt_6dp_v2" as const,
    usdtAmount: "100", fiatAmount: "323.20", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" };
  const onPreviewChange = vi.fn();
  render(<TradeTermsPanel request={request} actorId="seller" isAr={false} onUpdated={vi.fn()} onPreviewChange={onPreviewChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.40" } });
  const preview = within(screen.getByTestId("trade-adjustment-preview"));
  expect(preview.getByTestId("trade-subtotal").textContent).toContain("ILS 340.00");
  expect(preview.getByTestId("trade-buyer-fee").textContent).toContain("ILS 3.40");
  expect(preview.getByTestId("trade-seller-commission").textContent).toContain("1.00 USDT");
  expect(preview.getByTestId("trade-buyer-commission").textContent).toContain("1.00 USDT");
  expect(preview.getByTestId("trade-total-commission").textContent).toContain("2.00 USDT");
  expect(screen.getByTestId("trade-adjustment-preview").textContent).toContain("ILS 323.20 → ILS 343.40");
  expect(onPreviewChange).toHaveBeenLastCalledWith({ requestId: request.id, updatedAt: request.updatedAt,
    terms: { usdtAmount: "100", fiatAmount: "343.40", pricePerUsdt: "3.40" } });
  expect((screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement).disabled).toBe(false);
  expect(request).toMatchObject({ usdtAmount: "100", fiatAmount: "323.20", pricePerUsdt: "3.20" });
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  expect(onPreviewChange).toHaveBeenLastCalledWith(null);
});

it("resets an explicit ATM cash choice when the seller edits the rate again", () => {
  const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", feePolicyVersion: "buyer_seller_1pct_v1" as const,
    usdtAmount: "92.821782", fiatAmount: "300.00", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" };
  const onPreviewChange = vi.fn();
  render(<TradeTermsPanel request={request} actorId="seller" isAr={false} onUpdated={vi.fn()} onPreviewChange={onPreviewChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  const rate = screen.getByLabelText("Counter price in ILS per USDT");
  fireEvent.change(rate, { target: { value: "3.30" } });
  fireEvent.change(screen.getByRole("combobox", { name: "ATM cash amount for counter-offer" }), { target: { value: "400" } });
  fireEvent.change(rate, { target: { value: "3.40" } });
  expect((screen.getByRole("combobox", { name: "ATM cash amount for counter-offer" }) as HTMLSelectElement).value).toBe("");
  expect(onPreviewChange).toHaveBeenLastCalledWith({ requestId: request.id, updatedAt: request.updatedAt,
    terms: { usdtAmount: "92.821782", fiatAmount: "318.75", pricePerUsdt: "3.40" } });
  fireEvent.change(rate, { target: { value: "3.401" } });
  expect((rate as HTMLInputElement).checkValidity()).toBe(false);
  expect((rate as HTMLInputElement).value).toBe("3.401");
});

it("offers ATM cash amounts only within the visible listing's USDT capacity", () => {
  const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", feePolicyVersion: "buyer_seller_1pct_v1" as const,
    usdtAmount: "92.821782", fiatAmount: "300.00", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" };
  render(<TradeTermsPanel request={request} actorId="seller" isAr={false} maximumCounterUsdt="100" onUpdated={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
  fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.40" } });
  const select = screen.getByRole("combobox", { name: "ATM cash amount for counter-offer" });
  expect(within(select).getByRole("option", { name: "ILS 300" })).toBeTruthy();
  expect(within(select).queryByRole("option", { name: "ILS 400" })).toBeNull();
});

describe("counter-offer recovery and clear actions", () => {
  it("refreshes a stale proposal draft without resubmitting and uses the fresh version on manual retry", async () => {
    const fresh = { ...base, updatedAt: "2026-09-21T00:01:00Z" };
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: "trade-terms-invalid", error: "Trade changed. Refresh before proposing new terms." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ request: fresh }))
      .mockResolvedValueOnce(Response.json({ request: fresh }));
    vi.stubGlobal("fetch", fetch);
    const refreshed = vi.fn(); const updated = vi.fn();
    render(<TradeTermsPanel request={base} actorId="seller" isAr={false} onUpdated={updated} onRefreshed={refreshed} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Send counter-offer" }));
    await waitFor(() => expect(refreshed).toHaveBeenCalledWith(fresh));
    expect(updated).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toBe("/api/alpha-exchange/trade-room/request-1");
    expect(fetch.mock.calls[1][1].method).toBeUndefined();
    expect((screen.getByLabelText("Counter price in ILS per USDT") as HTMLInputElement).value).toBe("3.10");
    expect(screen.getByRole("alert").textContent).toContain("draft is saved");
    fireEvent.click(screen.getByRole("button", { name: "Send counter-offer" }));
    await waitFor(() => expect(updated).toHaveBeenCalledWith(fresh));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ value: "3.10", expectedUpdatedAt: fresh.updatedAt });
  });

  it("does not use a recovery response belonging to a different trade", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Trade changed. Refresh before proposing new terms." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ request: { ...base, id: "other-trade", updatedAt: "2026-09-21T00:01:00Z" } }));
    vi.stubGlobal("fetch", fetch);
    const refreshed = vi.fn(); const updated = vi.fn();
    render(<TradeTermsPanel request={base} actorId="seller" isAr={false} onUpdated={updated} onRefreshed={refreshed} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.10" } });
    fireEvent.click(screen.getByRole("button", { name: "Send counter-offer" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(refreshed).not.toHaveBeenCalled();
    expect(updated).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Refresh the trade before retrying");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("makes the buyer's next step clear and shows acceptance progress without duplicate submissions", async () => {
    const request = { ...base, termsProposal: { id: "offer-pending", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "250", fiatAmount: "775", pricePerUsdt: "3.10", createdAt: base.updatedAt } };
    let complete!: (value: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>(resolve => { complete = resolve; }));
    vi.stubGlobal("fetch", fetch);
    render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} />);
    expect(screen.getByText(/Your response is needed/)).toBeTruthy();
    expect(screen.getByText(/Declining keeps your original offer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept these terms" }));
    expect((screen.getByRole("button", { name: "Accepting…" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Accepting…" }));
    expect(fetch).toHaveBeenCalledOnce();
    await act(async () => { complete(Response.json({ request })); });
  });

  it("offers one clear action to keep the supported ATM cash amount while recalculating the quantity", () => {
    const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", feePolicyVersion: "buyer_seller_1pct_v1" as const,
      usdtAmount: "92.821782", fiatAmount: "300.00", pricePerUsdt: "3.20", listingPriceAtRequest: "3.40" };
    render(<TradeTermsPanel request={request} actorId="seller" isAr={false} onUpdated={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.40" } });
    expect((screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Keep current cash amount/ }));
    expect((screen.getByRole("combobox", { name: "ATM cash amount for counter-offer" }) as HTMLSelectElement).value).toBe("300");
    expect(screen.getByTestId("trade-adjustment-preview").textContent).toContain("ILS 300.00 → ILS 300.00");
    expect((screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("explains the seller commission blocker in Arabic after safely refreshing", async () => {
    const request = { ...base, termsProposal: { id: "pending", kind: "counter_offer" as const, status: "pending" as const, usdtAmount: "250", fiatAmount: "775", pricePerUsdt: "3.10", createdAt: base.updatedAt } };
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: "seller-not-ready", error: "The seller cannot start this trade yet." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ request }));
    vi.stubGlobal("fetch", fetch);
    render(<TradeTermsPanel request={request} actorId="buyer" isAr={true} onUpdated={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "موافقة على الشروط" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("تسديد العمولة"));
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("seller trade limits", () => {
  it.each([
    ["Bank Transfer", "Correct USDT amount", "499.999999", "500", "1000.000001"],
    ["Face-to-Face (Meet in Person)", "Correct USDT amount", "499.999999", "500", "1000.000001"],
    ["Cardless ATM Withdrawal", "New withdrawal amount (ILS)", "1400", "1500", "3100"],
  ])("blocks invalid corrections before submission for %s", (paymentMethod, label, below, exact, above) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<TradeTermsPanel request={{ ...base, status: "accepted", priceMode: "listing_price", paymentMethod }}
      minimumTrade="500" maximumCounterUsdt="1,000" actorId="seller" isAr={false} onUpdated={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Adjust Amount" }));
    const input = screen.getByLabelText(label);
    const submit = screen.getByRole("button", { name: "Propose corrected amount" }) as HTMLButtonElement;
    for (const value of [below, above]) {
      fireEvent.change(input, { target: { value } });
      expect(submit.disabled).toBe(true);
      fireEvent.submit(submit.form!);
    }
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: exact } });
    expect(submit.disabled).toBe(false);
  });

  it("filters both ends of the ATM counter range after the buyer fee", () => {
    const request = { ...base, paymentMethod: "Cardless ATM Withdrawal", feePolicyVersion: "buyer_seller_1pct_v1" as const };
    render(<TradeTermsPanel request={request} minimumTrade="500" maximumCounterUsdt="535" actorId="seller" isAr={false} onUpdated={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Make a counter-offer" }));
    fireEvent.change(screen.getByLabelText("Counter price in ILS per USDT"), { target: { value: "3.20" } });
    const select = screen.getByRole("combobox", { name: "ATM cash amount for counter-offer" }) as HTMLSelectElement;
    expect(Array.from(select.options, option => option.value)).toEqual(["", "1700"]);
    const send = screen.getByRole("button", { name: "Send counter-offer" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "1700" } });
    expect(send.disabled).toBe(false);
  });

  it("blocks only counter acceptance while the seller is full and recovers when a slot opens", () => {
    const request = { ...base, termsProposal: { id: "counter", kind: "counter_offer" as const, status: "pending" as const,
      usdtAmount: "250", pricePerUsdt: "3.10", fiatAmount: "775.00", createdAt: base.updatedAt } };
    const props = { request, isAr: false, onUpdated: vi.fn() };
    const issue = "The seller has reached the active trade limit.";
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { rerender } = render(<TradeTermsPanel {...props} actorId="buyer" sellerCapacityIssue={issue} />);
    const accept = screen.getByRole("button", { name: "Accept these terms" }) as HTMLButtonElement;
    expect(accept.disabled).toBe(true);
    fireEvent.click(accept);
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/active trade limit/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Decline proposal" }) as HTMLButtonElement).disabled).toBe(false);
    rerender(<TradeTermsPanel {...props} actorId="buyer" sellerCapacityIssue={null} />);
    expect(accept.disabled).toBe(false);
    rerender(<TradeTermsPanel {...props} actorId="seller" sellerCapacityIssue={issue} />);
    expect((screen.getByRole("button", { name: "Withdraw proposal" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("allows confirming an amount correction without consuming another seller slot", () => {
    const request = { ...base, priceMode: "listing_price" as const, termsProposal: { id: "correction", kind: "amount_correction" as const,
      status: "pending" as const, usdtAmount: "200", pricePerUsdt: "3.00", fiatAmount: "600.00", createdAt: base.updatedAt } };
    render(<TradeTermsPanel request={request} actorId="buyer" isAr={false} onUpdated={vi.fn()} sellerCapacityIssue="Seller full" />);
    expect((screen.getByRole("button", { name: "Accept these terms" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("locks acceptance after a limit change and preserves decline and withdrawal", () => {
    const request = { ...base, termsProposal: { id: "counter", kind: "counter_offer" as const, status: "pending" as const,
      usdtAmount: "499.999999", pricePerUsdt: "3.10", fiatAmount: "1550.00", createdAt: base.updatedAt } };
    const props = { request, isAr: false, onUpdated: vi.fn() };
    const { rerender } = render(<TradeTermsPanel {...props} actorId="buyer" minimumTrade="400" />);
    const accept = screen.getByRole("button", { name: "Accept these terms" }) as HTMLButtonElement;
    expect(accept.disabled).toBe(false);
    rerender(<TradeTermsPanel {...props} actorId="buyer" minimumTrade="500" />);
    expect(accept.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Decline proposal" }) as HTMLButtonElement).disabled).toBe(false);
    rerender(<TradeTermsPanel {...props} actorId="seller" minimumTrade="500" />);
    expect((screen.getByRole("button", { name: "Withdraw proposal" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
