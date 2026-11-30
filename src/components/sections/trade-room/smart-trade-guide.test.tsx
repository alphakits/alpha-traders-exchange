import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getSmartTradeGuidance } from "@/lib/smart-trade-guidance";
import { SmartTradeGuide } from "./smart-trade-guide";
import { TradeRoomLocaleProvider } from "./trade-room-locale";

afterEach(cleanup);
const make = (status: "accepted" | "payment_sent" | "funds_received" | "usdt_sent", paymentMethod: string, actorId: string, paused = false) => getSmartTradeGuidance({
  request: { status, paymentMethod, buyerId: "buyer", sellerId: "seller" },
  actorId, online: true, synchronized: true, hasOpenDispute: paused,
});

it.each(["payment_sent", "funds_received", "usdt_sent"] as const)("never tells the bank buyer at %s to pay or upload again", status => {
  render(<SmartTradeGuide guidance={make(status, "Bank Transfer", "buyer")} onNavigate={vi.fn()} />);
  const instructions = screen.getByTestId("smart-payment-instructions").textContent;
  expect(instructions).toContain("Do not pay again");
  expect(instructions).not.toContain("pay the displayed total once");
  expect(instructions).not.toContain("upload your receipt");
});

it.each(["funds_received", "usdt_sent"] as const)("never tells the ATM seller at %s to collect cash again", status => {
  render(<SmartTradeGuide guidance={make(status, "Cardless ATM Withdrawal", "seller")} onNavigate={vi.fn()} />);
  const instructions = screen.getByTestId("smart-payment-instructions").textContent;
  expect(instructions).toContain("duplicate");
  expect(instructions).not.toContain("collect the full cash amount from");
});

it("preserves the buyer-attestation caveat before Face-to-Face delivery", () => {
  render(<SmartTradeGuide guidance={make("funds_received", "Face-to-Face (Meet in Person)", "seller")} onNavigate={vi.fn()} />);
  expect(screen.getByTestId("smart-payment-instructions").textContent).toContain("even if the buyer recorded cash handover");
  expect(screen.queryByRole("button", { name: "Arrange the meeting in chat" })).toBeNull();
});

it.each(["observer", "dispute", "offline"] as const)("applies %s precedence to instructions and after-help, not just its banner", overlay => {
  const guidance = make("accepted", "Face-to-Face (Meet in Person)", overlay === "observer" ? "owner" : "buyer", overlay === "dispute");
  if (overlay === "offline") Object.assign(guidance, { block: "offline", nextActor: "sync", blocksProgress: true, blocksTerms: true });
  render(<SmartTradeGuide guidance={guidance} onNavigate={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "Arrange the meeting in chat" })).toBeNull();
  const help = screen.getByTestId("smart-trade-help");
  expect(within(help).getByText("After this step").nextElementSibling?.textContent)
    .toContain(overlay === "observer" ? "does not authorize participant payments" : "Do not repeat any payment");
});

it("renders the post-payment Hebrew guidance instead of initial payment instructions", () => {
  render(<TradeRoomLocaleProvider locale="he"><SmartTradeGuide guidance={make("payment_sent", "Bank Transfer", "buyer")} onNavigate={vi.fn()} /></TradeRoomLocaleProvider>);
  expect(screen.getByTestId("smart-payment-instructions").textContent).toContain("אל תשלמו שוב");
  expect(screen.getByTestId("smart-payment-instructions").textContent).not.toContain("Pay");
});

it.each([
  ["Bank Transfer", "buyer"], ["Bank Transfer", "seller"],
  ["Cardless ATM Withdrawal", "buyer"], ["Cardless ATM Withdrawal", "seller"],
  ["Face-to-Face (Meet in Person)", "buyer"], ["Face-to-Face (Meet in Person)", "seller"],
])("does not instruct a repeated payment in a recovered accepted %s room for %s", (method, actorId) => {
  const guidance = getSmartTradeGuidance({
    request: { status: "accepted", paymentMethod: method, buyerId: "buyer", sellerId: "seller" },
    actorId, online: true, synchronized: true, hasOpenDispute: false, hasRecordedPayment: true,
  });
  expect(guidance.block).toBeNull();
  expect(guidance.blocksProgress).toBe(false);
  render(<SmartTradeGuide guidance={guidance} onNavigate={vi.fn()} />);
  expect(screen.getByTestId("smart-payment-instructions").textContent).toContain("Do not pay again or create another code");
  expect(screen.getByTestId("smart-trade-help").textContent).toContain("Check the existing record and follow the current step");
  expect(screen.getByTestId("smart-payment-instructions").textContent).not.toContain("pay the displayed total once");
});
