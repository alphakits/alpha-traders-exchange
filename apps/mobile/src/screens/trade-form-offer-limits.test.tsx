import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";

const fixture = vi.hoisted(() => ({ focused: true, canOffer: true, minimum: "200", maximum: "2000", available: "2000", methods: ["Bank Transfer"], price: "4.00", reads: vi.fn() }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <span>Loading</span>,
  Pressable: ({ children, onPress, disabled }: { children: ReactNode; onPress?: () => void; disabled?: boolean }) => <button onClick={onPress} disabled={disabled}>{children}</button>,
  TextInput: ({ value, onChangeText, accessibilityLabel }: { value: string; onChangeText: (value: string) => void; accessibilityLabel?: string }) => <input value={value} onChange={event => onChangeText(event.target.value)} aria-label={accessibilityLabel} />,
  StyleSheet: { create: (value: unknown) => value },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("expo-router", () => ({ useIsFocused: () => fixture.focused, useRouter: () => ({ replace: vi.fn(), back: vi.fn(), canGoBack: () => true }) }));
vi.mock("../auth/auth-context", () => ({ useAuth: () => ({ user: { id: "synthetic-buyer" }, requestWithSession: (operation: (tokens: unknown, locale: string) => unknown) => operation({}, "en") }) }));
vi.mock("../i18n/locale-context", () => ({ useLocale: () => ({ locale: "en", isRTL: false, t: (key: string) => key }) }));
vi.mock("../finance/use-usd-display-rate", () => ({ useUsdDisplayRate: () => 3.2 }));
vi.mock("../components/branded-text", () => ({ BrandedText: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock("../components/gold-button", () => ({ GoldButton: ({ children, onPress, disabled }: { children: ReactNode; onPress: () => void; disabled?: boolean }) => <button disabled={disabled} onClick={onPress}>{children}</button> }));
vi.mock("../api/mobile-api", () => ({
  createMobileTrade: vi.fn(), MobileApiError: class extends Error {},
  getMobileMarketplaceListing: async () => {
    fixture.reads();
    return { listings: [{ id: "synthetic-listing", availableAmount: fixture.available, maximumTrade: fixture.maximum, minimumTrade: fixture.minimum, currency: "ILS", price: fixture.price, network: "BEP20", paymentMethods: fixture.methods, actions: { canBuyNow: true, canMakeOffer: fixture.canOffer }, seller: { isCurrentUser: false, displayName: "AT-SYNTHETIC" } }] };
  },
}));

import { TradeFormScreen } from "./trade-form-screen";

let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers(); fixture.canOffer = true; fixture.methods = ["Bank Transfer"]; fixture.available = "2000"; fixture.minimum = "200"; fixture.focused = true; fixture.maximum = "2000"; fixture.price = "4.00"; fixture.reads.mockClear();
  focusManager.setFocused(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => { cleanup(); client.clear(); focusManager.setFocused(undefined); vi.useRealTimers(); });
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }


it.each(["buy", "offer"] as const)("explains both limits and lets buyers correct their amount in %s mode", async mode => {
  fixture.minimum = "500";
  fixture.available = "750";
  render(<QueryClientProvider client={client}><TradeFormScreen listingId="synthetic-listing" mode={mode} /></QueryClientProvider>);
  await advance(1);
  const amount = screen.getByLabelText("tradeAmount") as HTMLInputElement;
  fireEvent.change(screen.getByLabelText("receivingWallet · BEP20"), { target: { value: `0x${"1".repeat(40)}` } });
  const button = screen.getByRole("button", { name: mode === "buy" ? "submitBuy" : "submitOffer" }) as HTMLButtonElement;
  for (const [invalid, valid, reason] of [["200", "500", /minimum for this listing is 500 USDT/], ["751", "750", /available maximum is 750 USDT/]] as const) {
    fireEvent.change(amount, { target: { value: invalid } });
    expect(screen.getByText(reason)).toBeTruthy();
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: `Use ${valid} USDT` }));
    expect(amount.value).toBe(valid);
    expect(button.disabled).toBe(false);
  }
});

it("checks offer permission independently when opening a direct link", async () => {
  fixture.canOffer = false;
  render(<QueryClientProvider client={client}><TradeFormScreen listingId="synthetic-listing" mode="offer" /></QueryClientProvider>);
  await advance(1);
  expect(screen.getByText("currentListingUnavailable")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "submitOffer" })).toBeNull();
});

it.each([
  { listingPrice: "4.00", usdOffer: "1.1406", expectedIls: "3.65", valid: true },
  { listingPrice: "4.00", usdOffer: "1.2500", expectedIls: "4.00", valid: true },
  { listingPrice: "4.00", usdOffer: "1.3594", expectedIls: "4.35", valid: true },
  { listingPrice: "4.00", usdOffer: "1.1375", expectedIls: "3.64", valid: false },
  { listingPrice: "4.00", usdOffer: "1.3625", expectedIls: "4.36", valid: false },
  { listingPrice: "0.10", usdOffer: "0.0031", expectedIls: "0.01", valid: true },
  { listingPrice: "0.10", usdOffer: "0", expectedIls: "0.00", valid: false },
])("enforces the shared offer boundary: listing ₪$listingPrice, offer ₪$expectedIls", async ({ listingPrice, usdOffer, valid }) => {
  fixture.price = listingPrice;
  render(<QueryClientProvider client={client}><TradeFormScreen listingId="synthetic-listing" mode="offer" /></QueryClientProvider>);
  await advance(1);
  fireEvent.change(screen.getByLabelText("tradeAmount"), { target: { value: "700" } });
  fireEvent.change(screen.getByLabelText("receivingWallet · BEP20"), { target: { value: `0x${"1".repeat(40)}` } });
  fireEvent.change(screen.getByLabelText("offerPrice"), { target: { value: usdOffer } });
  const submit = screen.getByRole("button", { name: "submitOffer" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(!valid);
});

it.each(["buy", "offer"] as const)("checks ATM conversion against seller minimum and remaining stock in %s mode", async mode => {
  fixture.methods = ["Cardless ATM Withdrawal", "Bank Transfer"];
  fixture.minimum = "500";
  fixture.available = "600";
  render(<QueryClientProvider client={client}><TradeFormScreen listingId="synthetic-listing" mode={mode} /></QueryClientProvider>);
  await advance(1);
  expect(screen.getByText("amountHint: 500–600 USDT")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("receivingWallet · BEP20"), { target: { value: `0x${"1".repeat(40)}` } });
  fireEvent.click(screen.getByRole("button", { name: "Bank Leumi" }));
  fireEvent.change(screen.getByLabelText("Withdrawal code"), { target: { value: "111111" } });
  fireEvent.change(screen.getByLabelText("ID number"), { target: { value: "222222222" } });
  const cash = screen.getByLabelText("Withdrawal amount ILS");
  const submit = screen.getByRole("button", { name: mode === "buy" ? "submitBuy" : "submitOffer" }) as HTMLButtonElement;
  fireEvent.change(cash, { target: { value: "2000" } });
  expect(submit.disabled).toBe(true);
  if (mode === "offer") {
    const offer = screen.getByLabelText("offerPrice");
    fireEvent.change(offer, { target: { value: "1.1875" } });
    expect(submit.disabled).toBe(false);
    fireEvent.change(offer, { target: { value: "1.25" } });
    expect(submit.disabled).toBe(true);
  }
  fireEvent.change(cash, { target: { value: "2100" } });
  expect(submit.disabled).toBe(false);
  fireEvent.change(cash, { target: { value: "2500" } });
  expect(submit.disabled).toBe(true);
});
