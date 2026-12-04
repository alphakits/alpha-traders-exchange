import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActualDeliveryFields } from "./actual-delivery-fields";
import type { PurchaseRequest } from "@/types/alpha-exchange";

vi.mock("@/i18n/navigation", () => ({ Link: (props: React.ComponentProps<"a">) => <a {...props} /> }));
const request = {
  id: "request", sellerId: "seller", buyerId: "buyer", updatedAt: "2026-12-01", usdtAmount: "10000", fiatAmount: "35249.00",
  pricePerUsdt: "3.49", paymentMethod: "Face-to-Face (Meet in Person)", currency: "ILS", feePolicyVersion: "buyer_seller_1pct_v1",
  commissionCalculationVersion: "usdt_6dp_v2", status: "funds_received",
} as PurchaseRequest;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount(requestData: PurchaseRequest, seller: boolean) {
  function Form() {
    const [value, onValue] = useState(requestData.usdtAmount);
    return <ActualDeliveryFields request={requestData} value={value} onValue={onValue} disabled={false}
      seller={seller} locale="en" onChange={async () => undefined} />;
  }
  render(<Form />);
}
it("requires the actual cash before asking a buyer to verify a partial sale", async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockResolvedValue(Response.json({ request }));
  vi.stubGlobal("fetch", fetcher);
  mount(request, true);
  const input = screen.getByLabelText("How much USDT did you actually send?") as HTMLInputElement;
  expect(input.value).toBe("10000");
  fireEvent.change(input, { target: { value: "5390" } });
  const button = screen.getByRole("button", { name: /ask buyer to verify/ }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/Cash actually received/), { target: { value: "18999.21" } });
  fireEvent.click(button);
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ action: "report_partial_delivery", value: "5390", actualCash: "18999.21", expectedUpdatedAt: request.updatedAt });
});
it("requires buyer verification and exposes decline without charging commission", async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockResolvedValue(Response.json({ request }));
  vi.stubGlobal("fetch", fetcher);
  mount({ ...request, termsProposal: { id: "proposal", kind: "amount_correction", status: "pending", usdtAmount: "5390", fiatAmount: "18999.21",
    pricePerUsdt: "3.49", createdAt: request.updatedAt, partialDelivery: { originalFiatAmount: "35249.00", originalUsdtAmount: "10000", currency: "ILS" } } }, false);
  const button = screen.getByRole("button", { name: /I received the USDT/ }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "The amounts do not match" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Cash actually paid/), { target: { value: "18999.21" } });
  fireEvent.click(button);
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ action: "confirm_partial_delivery", value: "5390", actualCash: "18999.21", proposalId: "proposal" });
});
it("keeps evidence-backed amounts open and lets the seller restore the agreed quantity", () => {
  mount({ ...request, paymentMethod: "Bank Transfer" }, true);
  const input = screen.getByLabelText("How much USDT did you actually send?") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "5390" } });
  expect(screen.queryByRole("button", { name: /ask buyer to verify/ })).toBeNull();
  expect(screen.getByRole("link", { name: /Ask the owner/ }).getAttribute("href")).toBe("/support");
  fireEvent.click(screen.getByRole("button", { name: "Use agreed quantity" }));
  expect(input.value).toBe("10000");
});
