import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { TradeRoomLocaleProvider } from "./trade-room-locale";
import { TradeRoomParticipants } from "./trade-room-participants";

afterEach(cleanup);

const counterpart = {
  buyerName: "AT-123456",
  sellerName: "AT-987654",
  buyerPublicId: "AT-123456",
  sellerPublicId: "AT-987654",
};

describe("visible trade participants", () => {
  it.each(["buyer", "seller"] as const)("puts the counterparty first for a %s without requiring a disclosure", viewerRole => {
    render(<TradeRoomParticipants counterpart={counterpart} viewerRole={viewerRole} />);
    const cards = screen.getByTestId("trade-room-participants").children;
    const otherRole = viewerRole === "buyer" ? "seller" : "buyer";
    expect(cards[0]).toBe(screen.getByTestId(`trade-participant-${otherRole}`));
    expect(screen.getByTestId(`trade-participant-${viewerRole}`).getAttribute("data-own")).toBe("true");
    expect(screen.getAllByText(counterpart.buyerName)).toHaveLength(1);
    expect(screen.getAllByText(counterpart.sellerName)).toHaveLength(1);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("does not label either participant as the observer's account", () => {
    render(<TradeRoomParticipants counterpart={counterpart} viewerRole="observer" />);
    expect(screen.queryByText(/Your account/)).toBeNull();
    expect(screen.getByTestId("trade-participant-buyer").getAttribute("data-own")).toBeNull();
    expect(screen.getByTestId("trade-participant-seller").getAttribute("data-own")).toBeNull();
  });

  it("uses authorized names and falls back only to supplied public IDs", () => {
    render(<TradeRoomParticipants counterpart={{ ...counterpart, buyerName: "", sellerName: "Alpha Traders Owner" }} viewerRole="buyer" />);
    expect(screen.getByText("AT-123456")).toBeTruthy();
    expect(within(screen.getByTestId("trade-participant-seller")).getByText("Alpha Traders Owner")).toBeTruthy();
    expect(within(screen.getByTestId("trade-participant-seller")).getByText("AT-987654")).toBeTruthy();
  });

  it("preserves already authorized owner labels without repeating an embedded account ID", () => {
    render(<TradeRoomParticipants counterpart={{ ...counterpart, buyerName: "AT-123456 (Authorized Buyer)" }} viewerRole="observer" />);
    const buyer = screen.getByTestId("trade-participant-buyer");
    expect(within(buyer).getByText("AT-123456 (Authorized Buyer)")).toBeTruthy();
    expect(within(buyer).queryByText("AT-123456", { exact: true })).toBeNull();
  });

  it.each([
    ["en", "Buyer", "Seller", "Your account"],
    ["ar", "المشتري", "البائع", "حسابك"],
    ["he", "קונה", "מוכר", "החשבון שלך"],
  ] as const)("shows localized roles in %s without changing account identifiers", (locale, buyerLabel, sellerLabel, ownLabel) => {
    render(<TradeRoomLocaleProvider locale={locale}><TradeRoomParticipants counterpart={counterpart} viewerRole="buyer" /></TradeRoomLocaleProvider>);
    expect(screen.getByText(buyerLabel)).toBeTruthy();
    expect(screen.getByText(sellerLabel)).toBeTruthy();
    expect(screen.getByText(`· ${ownLabel}`)).toBeTruthy();
    expect(screen.getByText("AT-987654").getAttribute("dir")).toBe("auto");
  });
});
