import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsdtExchangePage } from "@/components/sections/usdt-exchange/usdt-exchange-page";
import { USD_ILS_REFERENCE_SYMBOL } from "@alpha-traders/contracts";

vi.mock("next/image", () => ({ default: () => <span /> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a>,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));

const seller = {
  id: "seller-bank-ui", fullName: "Seller", email: "seller@example.test",
  role: "approved_seller" as const, roles: ["approved_seller" as const, "buyer" as const],
  sellerStatus: "approved_seller" as const, sellerApprovalVerified: true,
  whatsappNumber: "", preferredNetworks: [], preferredPaymentMethods: ["Bank Transfer"],
  profilePhotoUrl: "", languages: ["English"], bio: "", country: "Israel", city: "",
  onlineStatus: "online" as const, availabilityStatus: "available" as const,
  createdAt: "2026-09-04T00:00:00.000Z",
};

const savedAccount = { id: "saved-bank", bankName: "Bank Leumi", maskedAccountNumber: "****7890", accountLast4: "7890", isDefault: true };
let bankAccounts: typeof savedAccount[];
let submittedListing: Record<string, unknown> | undefined;
let mobile: boolean;
let marketAvailable: boolean;
let wiseEnabled: boolean;
const reviewedWiseAccount = { id: "wise-seller", provider: "wise", currency: "USD", accountHolderName: "Seller", accountLast4: "0042", routingLast4: "0021", accountType: "checking", ownershipReviewStatus: "manually_reviewed" };

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
  bankAccounts = [];
  submittedListing = undefined;
  mobile = false;
  marketAvailable = true;
  wiseEnabled = false;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: mobile && query.includes("max-width: 768px"), media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    })),
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/wise-accounts")) return json({ enabled: wiseEnabled, accounts: wiseEnabled ? [reviewedWiseAccount] : [] });
    if (url.includes("/api/market/center")) return marketAvailable ? json({ snapshot: {
      status: "live", updatedAt: new Date().toISOString(), stale: false, unavailablePairs: [],
      pairs: {
        btcUsdt: { key: "btcUsdt", label: "BTC / USDT", price: 81000, source: "test", changePercent: null },
        ethUsdt: { key: "ethUsdt", label: "ETH / USDT", price: 2700, source: "test", changePercent: null },
        usdtIls: { key: "usdtIls", label: "USD / ILS", price: 3.054, source: USD_ILS_REFERENCE_SYMBOL,
          changePercent: null, quoteStatus: "live", quotedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 60_000).toISOString() },
      },
    } }) : json({}, 503);
    if (url.includes("/seller-settings")) return json({ bankAccounts });
    if (url.includes("/my-listings")) return json({
      listings: [], summary: { activeListingLimit: 3, openListingCount: 0, openTradeCount: 0, pendingCommissionCount: 0, canCreateListing: true, blockedReason: null },
      commissionStatus: { status: "clear", pendingCount: 0, amountDue: 0, totalAmountDue: 0, payableRecords: [] },
    });
    if (url.includes("/api/alpha-exchange/listings") && init?.method === "POST") {
      submittedListing = JSON.parse(String(init.body));
      return json({ listing: { id: "listing-submitted", sellerId: seller.id, ...submittedListing, status: "active", approvalStatus: "approved", updatedAt: new Date().toISOString() } }, 201);
    }
    if (url.includes("/api/alpha-exchange/listings")) return json({ listings: [] });
    if (url.includes("/purchase-requests")) return json({ requests: [] });
    if (url.includes("/notifications")) return json({ notifications: [], activity: [], unreadCount: 0 });
    if (url.includes("/seller-application")) return json({ application: null });
    if (url.includes("/discord-sharing")) return json({ linked: false, available: false, listings: [] });
    return json({});
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openForm(preferredPaymentMethods = ["Bank Transfer"], locale: "ar" | "en" = "en") {
  render(<UsdtExchangePage locale={locale} initialSessionUser={{ ...seller, preferredPaymentMethods }} workspaceMode="seller" />);
  await waitFor(() => expect(document.getElementById("create-available")).not.toBeNull(), { timeout: 5000 });
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/alpha-exchange/seller-settings", expect.anything()));
  const form = within(document.getElementById("create-listing")!);
  for (const [id, value] of [["create-available", "1000"], ["create-price", "3.10"], ["create-max-trade", "1000"]]) {
    fireEvent.change(document.getElementById(id)!, { target: { value } });
  }
  return form;
}

describe("listing payment-method bank requirements", () => {
  it("explains the floor on each field and uses 200 for a blank minimum", async () => {
    const form = await openForm(["Face-to-Face (Meet in Person)"]);
    const minimum = document.getElementById("create-min-trade") as HTMLInputElement;
    expect(minimum.value).toBe("200");
    const next = form.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement;
    for (const [field, text, valid] of [
      ["create-min-trade", "minimum trade", "200"],
      ["create-max-trade", "maximum trade", "1000"],
      ["create-available", "available amount", "1000"],
    ]) {
      const input = document.getElementById(field)!;
      fireEvent.change(input, { target: { value: "199.999999" } });
      expect(next.disabled).toBe(true);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(form.getByRole("alert").textContent).toContain(text);
      expect(form.getByRole("alert").textContent).toContain("200 USDT");
      fireEvent.change(input, { target: { value: valid } });
      expect(next.disabled).toBe(false);
    }
    fireEvent.change(minimum, { target: { value: "1000.000001" } });
    expect(next.disabled).toBe(true);
    expect(form.getByRole("alert").textContent).toContain("Increase the available amount");
    expect(minimum.value).toBe("1,000.000001");
    fireEvent.change(minimum, { target: { value: "0" } });
    expect(next.disabled).toBe(true);
    fireEvent.change(minimum, { target: { value: "" } });
    fireEvent.click(next);
    fireEvent.click(form.getByRole("button", { name: "Review listing" }));
    expect(form.getByTestId("create-summary-range").textContent).toContain("200 –");
    fireEvent.click(form.getByRole("checkbox"));
    fireEvent.click(form.getByRole("button", { name: "Publish listing" }));
    await waitFor(() => expect(submittedListing).toMatchObject({ minimumTrade: "200" }));
  }, 20000);

  it("creates a Wise USD listing with reviewed receiving details, without converting ILS or using a legacy account", async () => {
    wiseEnabled = true;
    marketAvailable = false;
    bankAccounts = [savedAccount];
    const form = await openForm();
    const provider = await form.findByLabelText("Payment route and currency");
    fireEvent.change(provider, { target: { value: "wise" } });
    expect((document.getElementById("create-price") as HTMLInputElement).value).toBe("");
    fireEvent.change(document.getElementById("create-price")!, { target: { value: "1.02" } });
    fireEvent.click(form.getByRole("button", { name: "Continue to payment" }));
    const review = form.getByRole("button", { name: "Review listing" }) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    expect((form.getByRole("button", { name: /Meet in Person/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(form.queryByText("Payout bank account")).toBeNull();
    fireEvent.change(form.getByLabelText("Your personal Wise account for receiving USD"), { target: { value: reviewedWiseAccount.id } });
    expect(review.disabled).toBe(false);
    fireEvent.click(review);
    expect(form.getByTestId("create-summary-total").textContent).toBe("1,020.00 USD");
    const receivingAccount = form.getByText((_, element) => element?.textContent === "USD receiving account", { selector: "dt" });
    expect(receivingAccount.nextElementSibling?.textContent).toBe("Seller · ****0042");
    fireEvent.click(form.getByRole("checkbox"));
    const submit = form.getByRole("button", { name: "Publish listing" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => expect(submittedListing).toBeDefined());
    expect(submittedListing).toMatchObject({ currency: "USD", price: "1.02", bankTransferProvider: "wise", wiseAccountId: "wise-seller", paymentMethods: ["Bank Transfer"] });
    expect(submittedListing).not.toHaveProperty("bankAccountId");
    expect(submittedListing).not.toHaveProperty("bankName");
  }, 20000);
  it.each([true, false])("submits cash methods without profile bank details and gates Bank Transfer (mobile=%s)", async (isMobile) => {
    mobile = isMobile;
    const form = await openForm();
    fireEvent.click(form.getByRole("button", { name: "Continue to payment" }));
    const submit = () => form.getByRole("button", { name: "Review listing" }) as HTMLButtonElement;
    expect(submit().disabled).toBe(true);
    expect(form.getByText(/No saved bank accounts found/)).toBeTruthy();

    fireEvent.click(form.getByRole("button", { name: /Bank Transfer/ }));
    expect(form.getByRole("button", { name: /Bank Transfer/ }).getAttribute("aria-pressed")).toBe("false");
    expect(form.queryByText("Payout bank account")).toBeNull();
    expect(submit().disabled).toBe(true);
    fireEvent.click(form.getByRole("button", { name: /Meet in Person/ }));
    expect(form.queryByText("Payout bank account")).toBeNull();
    await waitFor(() => expect(submit().disabled).toBe(false));

    fireEvent.click(form.getByRole("button", { name: /Cardless ATM/ }));
    fireEvent.click(form.getByRole("button", { name: /Bank Hapoalim/ }));
    expect(form.queryByText(/No saved bank accounts found/)).toBeNull();
    expect(form.getByText("Cardless withdrawal banks")).toBeTruthy();
    expect(submit().disabled).toBe(false);

    fireEvent.click(form.getByRole("button", { name: /Bank Transfer/ }));
    expect(submit().disabled).toBe(true);
    expect(form.getByText(/No saved bank accounts found/)).toBeTruthy();
    fireEvent.click(form.getByRole("button", { name: /Bank Transfer/ }));
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    fireEvent.click(form.getByRole("checkbox"));
    fireEvent.click(form.getByRole("button", { name: "Publish listing" }));
    await waitFor(() => expect(submittedListing).toBeDefined());
    expect(submittedListing).toMatchObject({
      paymentMethods: ["Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"], bankName: "Bank Hapoalim",
    });
    expect(submittedListing).not.toHaveProperty("bankAccountId");
  }, 15000);

  it("does not replace cardless ATM choices with the seller's saved payout bank", async () => {
    bankAccounts = [savedAccount];
    const form = await openForm(["Cardless ATM Withdrawal"]);
    fireEvent.click(form.getByRole("button", { name: "Continue to payment" }));
    fireEvent.click(form.getByRole("button", { name: /Bank Hapoalim/ }));
    expect(form.queryByText("Payout bank account")).toBeNull();
    fireEvent.click(form.getByRole("button", { name: "Review listing" }));
    const submit = form.getByRole("button", { name: "Publish listing" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(form.getByRole("checkbox"));
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(submittedListing).toBeDefined());
    expect(submittedListing).toMatchObject({ paymentMethods: ["Cardless ATM Withdrawal"], bankName: "Bank Hapoalim" });
    expect(submittedListing).not.toHaveProperty("bankAccountId");
  }, 15000);
});

describe("create-listing review summary", () => {
  it.each(["en", "ar"] as const)("explains unavailable quotes in review and does not submit using a fallback price (%s)", async (locale) => {
    marketAvailable = false;
    const form = await openForm(["Face-to-Face (Meet in Person)"], locale);
    fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "متابعة إلى الدفع" : "Continue to payment" }));
    fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "مراجعة العرض" : "Review listing" }));
    fireEvent.click(form.getByRole("checkbox"));
    const review = within(form.getByRole("region", { name: locale === "ar" ? "المراجعة والنشر" : "Review & publish" }));
    expect(review.getByText(locale === "ar" ? /بانتظار سعر USD/ : /Waiting for a fresh USD/)).toBeTruthy();
    const submit = review.getByRole("button", { name: locale === "ar" ? "نشر العرض" : "Publish listing" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(submittedListing).toBeUndefined();
  });

  it.each(["en", "ar"] as const)("keeps exact amounts and commission consent through submission (%s)", async (locale) => {
    const form = await openForm(["Face-to-Face (Meet in Person)"], locale);
    const available = document.getElementById("create-available") as HTMLInputElement;
    const maximum = document.getElementById("create-max-trade") as HTMLInputElement;

    fireEvent.change(available, { target: { value: "1000.123456" } });
    expect(available.value).toBe("1,000.123456");
    expect(maximum.value).toBe("1,000.123456");
    fireEvent.change(document.getElementById("create-min-trade")!, { target: { value: "300.125001" } });
    fireEvent.change(maximum, { target: { value: "500.500001" } });
    fireEvent.change(document.getElementById("create-network")!, { target: { value: "BEP20" } });

    fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "متابعة إلى الدفع" : "Continue to payment" }));
    fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "مراجعة العرض" : "Review listing" }));
    const review = within(form.getByRole("region", { name: locale === "ar" ? "المراجعة والنشر" : "Review & publish" }));
    expect(review.getByTestId("create-summary-amount").textContent).toBe("1,000.123456 USDT");
    expect(review.getByTestId("create-summary-range").textContent).toBe("300.125001 – 500.500001 USDT");
    expect(review.getByTestId("create-summary-total").textContent).toBe("₪3,100.38");
    expect(review.getByText("BEP20")).toBeTruthy();
    expect(form.queryByText(locale === "ar" ? "حساب البنك لاستلام الدفع" : "Payout bank account")).toBeNull();

    const submit = form.getByRole("button", { name: locale === "ar" ? "نشر العرض" : "Publish listing" }) as HTMLButtonElement;
    const agreement = review.getByRole("checkbox");
    expect(submit.disabled).toBe(true);
    expect(submittedListing).toBeUndefined();
    fireEvent.click(agreement);
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);

    await waitFor(() => expect(submittedListing).toBeDefined());
    expect(submittedListing).toMatchObject({
      availableAmount: "1000.123456",
      price: "3.10",
      currency: "ILS",
      network: "BEP20",
      minimumTrade: "300.125001",
      maximumTrade: "500.500001",
      paymentMethods: ["Face-to-Face (Meet in Person)"],
      acceptedCommissionPolicy: true,
    });
    expect(submittedListing).not.toHaveProperty("bankAccountId");
    expect(submittedListing).not.toHaveProperty("bankName");
  });
});


it.each(["en", "ar"] as const)("groups the seller's 50,000 / 5,000 inputs and submits exact ungrouped amounts (%s)", async (locale) => {
  const form = await openForm(["Face-to-Face (Meet in Person)"], locale);
  const available = document.getElementById("create-available") as HTMLInputElement;
  const minimum = document.getElementById("create-min-trade") as HTMLInputElement;
  const maximum = document.getElementById("create-max-trade") as HTMLInputElement;
  fireEvent.change(available, { target: { value: "50000.120000" } });
  fireEvent.change(minimum, { target: { value: "5,000.000001" } });
  expect(available.value).toBe("50,000.120000");
  expect(minimum.value).toBe("5,000.000001");
  expect(maximum.value).toBe("50,000.120000");
  fireEvent.change(maximum, { target: { value: "60,000" } });
  expect(maximum.value).toBe("50,000.12");
  fireEvent.change(maximum, { target: { value: "10,000.100000" } });
  expect(maximum.value).toBe("10,000.100000");
  fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "متابعة إلى الدفع" : "Continue to payment" }));
  fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "مراجعة العرض" : "Review listing" }));
  fireEvent.click(form.getByRole("checkbox"));
  fireEvent.click(form.getByRole("button", { name: locale === "ar" ? "نشر العرض" : "Publish listing" }));
  await waitFor(() => expect(submittedListing).toBeDefined());
  expect(submittedListing).toMatchObject({ availableAmount: "50000.120000", minimumTrade: "5000.000001", maximumTrade: "10000.100000", price: "3.10" });
}, 15000);
