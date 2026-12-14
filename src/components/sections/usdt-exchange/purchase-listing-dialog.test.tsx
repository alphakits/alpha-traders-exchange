import { useState, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/i18n/navigation", () => ({ Link: () => null }));
import { PurchaseListingDialog } from "./purchase-listing-dialog";
import { getPriceOfferBounds, validatePriceOffer } from "@/lib/price-offer";
import { getWalletAddressValidationError } from "@/lib/wallet-address";
import { getPurchaseMinimumTrade, calculateCardlessUsdtAmount, calculateFiatAmount, calculateTradeBuyerFiatFee, calculateTradePaymentTotal } from "@alpha-traders/contracts";
type Props = ComponentProps<typeof PurchaseListingDialog>;
const noop = () => {};
type HarnessProps = Partial<Pick<Props, "locale" | "sellerProfileData" | "selectedMinTrade" | "selectedMaxTrade" | "selectedPrice" | "selectedPaymentMethod" | "priceMode" | "onClose" | "onSubmit" | "isSubmittingPurchase" | "wiseEnabled" | "wiseAccounts" | "wiseAccountsLoading">> & { initialBuyerInfo?: Partial<Props["buyerInfo"]>; listing?: Partial<Props["listing"]> };
function Harness({ locale = "en", sellerProfileData = null, selectedMinTrade = 10, selectedMaxTrade = 1000, selectedPrice = 3.2, selectedPaymentMethod = "Cardless ATM Withdrawal", priceMode = "listing_price", onClose = noop, onSubmit = noop, isSubmittingPurchase = false, initialBuyerInfo = {}, listing = {}, wiseEnabled, wiseAccounts, wiseAccountsLoading }: HarnessProps) {
  const [buyerInfo, setBuyerInfo] = useState<Props["buyerInfo"]>({ usdtAmount: "250", receivingNetwork: "TRC20", receivingWalletAddress: "TMDgWpi2huECqaoR6e71ttEiVyV34HUtr8", cardlessVerificationKind: "date_of_birth", ...initialBuyerInfo });
  const [offeredPrice, setOfferedPrice] = useState("3.20");
  const price = priceMode === "buyer_offer" ? Number(offeredPrice) : selectedPrice;
  const amount = Number(buyerInfo.usdtAmount);
  const invalid = Boolean(getWalletAddressValidationError(buyerInfo.receivingNetwork!, buyerInfo.receivingWalletAddress));
  return <PurchaseListingDialog locale={locale} listing={{ id: "test", sellerId: "seller", sellerDisplayName: "Seller", bankName: "Bank Hapoalim, Bank Leumi", network: "TRC20", currency: "ILS", ...listing } as Props["listing"]} wiseEnabled={wiseEnabled} wiseAccounts={wiseAccounts} wiseAccountsLoading={wiseAccountsLoading}
    sellerProfileData={sellerProfileData} isSellerProfileLoading={false} selectedAmount={selectedMaxTrade} selectedPrice={selectedPrice} estimatedTradeValue={Number(calculateFiatAmount(String(amount), price.toFixed(2)) ?? 0)} estimatedBuyerFee={Number(calculateTradeBuyerFiatFee(String(amount), price.toFixed(2)) ?? 0)} estimatedTotal={Number(calculateTradePaymentTotal(String(amount), price.toFixed(2), true) ?? 0)}
    purchaseSubmitted={false} buyerInfo={buyerInfo} onBuyerDetailsChange={(changes) => setBuyerInfo((current) => ({ ...current, ...changes }))}
    selectedPaymentMethods={[selectedPaymentMethod!]} selectedPaymentMethod={selectedPaymentMethod} buyerTradeAmount={amount} selectedMinTrade={selectedMinTrade} selectedMaxTrade={selectedMaxTrade} buyerTradeAmountInvalid={amount <= 0 || amount < getPurchaseMinimumTrade(selectedMinTrade) || amount > selectedMaxTrade}
    buyerWalletValidationError={null} buyerWalletInvalid={invalid} priceMode={priceMode} offeredPrice={offeredPrice} minimumOfferedPrice={getPriceOfferBounds(selectedPrice)!.minimumPrice} maximumOfferedPrice={getPriceOfferBounds(selectedPrice)!.maximumPrice} offerPriceInvalid={!validatePriceOffer(selectedPrice, offeredPrice).ok} offeredTradePrice={Number(offeredPrice)}
    requiresSafetyNotice={false} safetyAcknowledged={false} showVerificationCta={false} isRedirectingToVerification={false} statusMessage={null} isSubmittingPurchase={isSubmittingPurchase}
    onClose={onClose} onSubmit={onSubmit} onPaymentMethodChange={noop} onBuyerAmountChange={(usdtAmount) => setBuyerInfo((current) => ({ ...current, usdtAmount }))}
    onBuyerWalletChange={(receivingWalletAddress) => setBuyerInfo((current) => ({ ...current, receivingWalletAddress }))} onOfferedPriceChange={(value) => {
      setOfferedPrice(value);
      setBuyerInfo((current) => ({ ...current, usdtAmount: calculateCardlessUsdtAmount(current.cardlessIlsAmount ?? "", value, true) ?? "" }));
    }} onSafetyAcknowledgedChange={noop} onGoToVerification={noop}
    formatIls={(value) => String(value)} paymentMethodEmoji={() => ""} paymentMethodLabel={String} sellerLevelToneKey={() => "bronze"} />;
}
const preparedBankCode = { cardlessBankName: "Bank Hapoalim", cardlessWithdrawalCode: "482913", cardlessVerificationValue: "1995-08-25" };
afterEach(cleanup);
it("displays all six decimals of available stock at purchase", () => {
  render(<Harness selectedMaxTrade={1234.123456} />);
  expect(screen.getByText("1,234.123456").classList.contains("currency-money")).toBe(true);
});

it("shows the buyer all three banks accepted by the seller", () => {
  render(<Harness selectedPaymentMethod="Bank Transfer" listing={{ bankName: "Bank Leumi, Bank Hapoalim, Discount" }} />);
  expect(screen.getByText("Bank Leumi, Bank Hapoalim, Discount")).toBeTruthy();
});

it.each(["listing_price", "buyer_offer"] as const)("corrects both limits without submitting a %s request and restores focus on return", priceMode => {
  const openingButton = document.createElement("button");
  document.body.append(openingButton);
  openingButton.focus();
  const close = vi.fn();
  const submit = vi.fn();
  const view = render(<Harness selectedPaymentMethod="Bank Transfer" priceMode={priceMode} selectedMinTrade={0}
    selectedMaxTrade={600.123456} initialBuyerInfo={{ usdtAmount: "199.999999" }} onClose={close} onSubmit={submit} />);
  const field = screen.getByLabelText(/USDT Amount/) as HTMLInputElement;
  const send = screen.getByRole("button", { name: priceMode === "buyer_offer" ? "Submit Price Offer" : "Start Trade" }) as HTMLButtonElement;
  expect(field.getAttribute("aria-describedby")).toBe("buyer-amount-help");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(send.disabled).toBe(true);
  expect(fireEvent.submit(field.form!)).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Use 200 USDT" }));
  expect(field.value).toBe("200");
  expect(document.activeElement).toBe(field);
  expect(send.disabled).toBe(false);
  fireEvent.change(field, { target: { value: "600.123457" } });
  expect(send.disabled).toBe(true);
  expect(document.getElementById("buyer-amount-help")?.textContent).toContain("The available maximum is 600.123456 USDT.");
  fireEvent.click(screen.getByRole("button", { name: "Use 600.123456 USDT" }));
  expect(field.value).toBe("600.123456");
  expect(send.disabled).toBe(false);
  fireEvent.change(field, { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "Back to listings" }));
  expect(close).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  view.unmount();
  expect(document.activeElement).toBe(openingButton);
  openingButton.remove();
});

it("shows the seller's higher minimum and a way back in Arabic", () => {
  const close = vi.fn();
  render(<Harness locale="ar" selectedPaymentMethod="Bank Transfer" selectedMinTrade={500.123456} onClose={close} />);
  expect(document.getElementById("buyer-amount-help")?.textContent).toContain("الحد الأدنى للصفقة 500.123456 USDT.");
  fireEvent.click(screen.getByRole("button", { name: "العودة إلى العروض" }));
  expect(close).toHaveBeenCalledOnce();
});

describe("Wise USD purchase draft", () => {
  const reviewed = { id: "own-wise", provider: "wise" as const, currency: "USD" as const, accountHolderName: "Draft Buyer", accountLast4: "0042", routingLast4: "0000", accountType: "checking" as const, ownershipReviewStatus: "manually_reviewed" as const };
  it("requires a reviewed own sending account and displays the payment total in USD", () => {
    render(<Harness selectedPaymentMethod="Bank Transfer" selectedPrice={1.02} listing={{ currency: "USD", bankTransferProvider: "wise" }} wiseEnabled wiseAccounts={[reviewed]} />);
    const submit = screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Your personal Wise account for sending USD"), { target: { value: reviewed.id } });
    expect(submit.disabled).toBe(false);
    expect(screen.getByRole("dialog").textContent).toContain("USD / USDT");
    expect(screen.getByRole("dialog").textContent).toContain("257.55 USD");
    expect(screen.getByRole("dialog").textContent).not.toContain("ILS / USDT");
    expect(screen.queryByText(/Supported banks/)).toBeNull();
    expect(screen.queryByLabelText(/transaction.*reason|purpose of transfer/i)).toBeNull();
  });
  it.each(["pending_review", "rejected"] as const)("cannot submit a %s sending account even if its ID is supplied", status => {
    render(<Harness selectedPaymentMethod="Bank Transfer" listing={{ currency: "USD", bankTransferProvider: "wise" }} wiseEnabled wiseAccounts={[{ ...reviewed, ownershipReviewStatus: status }]} initialBuyerInfo={{ buyerWiseAccountId: reviewed.id }} />);
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("cannot submit when server availability is absent even with reviewed account data", () => {
    render(<Harness selectedPaymentMethod="Bank Transfer" listing={{ currency: "USD", bankTransferProvider: "wise" }} wiseAccounts={[reviewed]} initialBuyerInfo={{ buyerWiseAccountId: reviewed.id }} />);
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
describe("prepared cardless purchase form", () => {
  it.each(["listing_price", "buyer_offer"] as const)("ties release authorization to the informed %s submit button", priceMode => {
    const submitted = vi.fn();
    render(<Harness priceMode={priceMode} initialBuyerInfo={{ ...preparedBankCode, cardlessIlsAmount: "800", usdtAmount: "247.524752" }}
      onSubmit={event => {
        event.preventDefault();
        submitted((event.nativeEvent as SubmitEvent).submitter?.getAttribute("data-atm-release"));
      }} />);
    const button = screen.getByRole("button", { name: priceMode === "buyer_offer" ? "Submit Price Offer" : "Start Trade" });
    expect(button.getAttribute("aria-describedby")).toBe("atm-release-notice");
    expect(document.getElementById("atm-release-notice")?.textContent).toContain("authorize this seller");
    fireEvent.click(button);
    expect(submitted).toHaveBeenCalledWith("on-acceptance");
  });

  it("requires code, typed birth date and cash; recalculates USDT and clears the wallet when changing network", () => {
    render(<Harness />);
    const submit = screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    const birth = screen.getByPlaceholderText("DD/MM/YYYY") as HTMLInputElement;
    expect(birth.type).toBe("text");
    fireEvent.change(birth, { target: { value: "25/08/1995" } });
    fireEvent.change(screen.getByLabelText("1. Withdrawal code"), { target: { value: "482913" } });
    expect(submit.disabled).toBe(true);
    const cash = screen.getByLabelText("Withdrawal code amount in ILS") as HTMLSelectElement;
    expect(Array.from(cash.options).slice(1).map((option) => Number(option.value))).toEqual(Array.from({ length: 26 }, (_, i) => (i + 7) * 100));
    fireEvent.change(cash, { target: { value: "800" } });
    expect((screen.getByLabelText(/USDT Amount/) as HTMLInputElement).value).toBe("247.524752");
    expect(submit.disabled).toBe(true);
    const bank = screen.getByLabelText(/Bank that issued your withdrawal code/) as HTMLSelectElement;
    expect(bank.required).toBe(true);
    expect(Array.from(bank.options).slice(1).map((option) => option.value)).toEqual(expect.arrayContaining([
      "Bank Hapoalim", "Bank Leumi", "Mizrahi-Tefahot", "Discount", "First International",
      "Yahav", "Mercantile", "Massad", "Jerusalem", "ONE ZERO", "Esh",
    ]));
    // The buyer's withdrawal bank is independent of the seller's listed banks.
    fireEvent.change(bank, { target: { value: "Mercantile" } });
    expect(bank.value).toBe("Mercantile");
    expect(submit.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("USDT receiving network"), { target: { value: "BEP20" } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Receiving Wallet|Receiving Address|receiving wallet/i), { target: { value: "0x7088a120cde7351dbf3e7831a9da3f74058c89a0" } });
    expect(submit.disabled).toBe(false);
  });
});


describe("cardless listing limits and escape", () => {
  it("accepts typed cash, normalizes Arabic digits and blocks incomplete or incompatible amounts", () => {
    render(<Harness initialBuyerInfo={preparedBankCode} />);
    const cash = screen.getByLabelText("Enter withdrawal amount in ILS") as HTMLInputElement;
    const amount = screen.getByLabelText(/USDT Amount/) as HTMLInputElement;
    const submit = screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement;
    fireEvent.change(cash, { target: { value: "٥٠٠" } });
    expect(cash.value).toBe("500");
    expect(amount.value).toBe("154.70297");
    expect(submit.disabled).toBe(true);
    expect(document.getElementById("buyer-amount-help")?.textContent).toContain("The minimum trade is 200 USDT.");
    expect(screen.queryByRole("button", { name: /Use 200 USDT/ })).toBeNull();
    fireEvent.change(cash, { target: { value: "1,000" } });
    expect(cash.value).toBe("1,000");
    expect(amount.value).toBe("309.405941");
    expect(submit.disabled).toBe(false);
    for (const value of ["1", "550", ""]) {
      fireEvent.change(cash, { target: { value } });
      expect(amount.value).toBe("");
      expect(submit.disabled).toBe(true);
    }
  });

  it.each(["en", "ar"] as const)("blocks a 1300 code below the fixed 420 USDT minimum after the fee in %s", (locale) => {
    render(<Harness locale={locale} selectedMinTrade={420} selectedMaxTrade={420} selectedPrice={3.10} initialBuyerInfo={preparedBankCode} />);
    const cash = document.getElementById("cardless-cash-input") as HTMLInputElement;
    const amount = document.getElementById("buyer-usdt-amount") as HTMLInputElement;
    const submit = screen.getByRole("button", { name: locale === "ar" ? "بدء الصفقة" : "Start Trade" }) as HTMLButtonElement;
    fireEvent.change(cash, { target: { value: locale === "ar" ? "١٣٠٠" : "1300" } });
    expect(amount.value).toBe("415.202811");
    expect(amount.readOnly).toBe(true);
    expect(submit.disabled).toBe(true);
    fireEvent.change(cash, { target: { value: "1000" } });
    expect(amount.value).toBe("319.386777");
    expect(submit.disabled).toBe(true);
    for (const value of ["1315", "1315.02", "1400", "10001"]) {
      fireEvent.change(cash, { target: { value } });
      expect(submit.disabled).toBe(true);
    }
    expect(document.getElementById("cardless-amount-help")?.textContent).toContain(locale === "ar" ? "حدود الصفقة" : "seller’s minimum");
  });

  it.each(["listing_price", "buyer_offer"] as const)("blocks a typed amount below 500 and recovers on a valid step for %s", priceMode => {
    render(<Harness priceMode={priceMode} selectedMinTrade={500} selectedMaxTrade={600} selectedPrice={3.20} initialBuyerInfo={preparedBankCode} />);
    const cash = document.getElementById("cardless-cash-input")!;
    const submit = screen.getByRole("button", { name: priceMode === "buyer_offer" ? "Submit Price Offer" : "Start Trade" }) as HTMLButtonElement;
    fireEvent.change(cash, { target: { value: "1600" } });
    expect(submit.disabled).toBe(true);
    expect(document.getElementById("buyer-amount-help")?.textContent).toContain("500 - 600 USDT");
    fireEvent.change(cash, { target: { value: "1700" } });
    expect(submit.disabled).toBe(false);
  });

  it("offers only compatible cash amounts for the reported 600–660 listing", () => {
    render(<Harness selectedMinTrade={600} selectedMaxTrade={660} selectedPrice={3.03} initialBuyerInfo={preparedBankCode} />);
    const cash = screen.getByLabelText("Withdrawal code amount in ILS") as HTMLSelectElement;
    expect(Array.from(cash.options).filter((option) => option.value).map((option) => option.value)).toEqual(["1900", "2000"]);
    fireEvent.change(cash, { target: { value: "1900" } });
    const amount = screen.getByLabelText(/USDT Amount/) as HTMLInputElement;
    expect(amount.value).toBe("620.854165");
    expect(amount.readOnly).toBe(true);
    expect(cash.compareDocumentPosition(amount) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Quick Buy" })).toBeNull();
  });

  it("preserves an incompatible bank amount, explains it, and permits cancellation", () => {
    const close = vi.fn();
    const submit = vi.fn();
    render(<Harness selectedMinTrade={600} selectedMaxTrade={660} selectedPrice={3.03} onClose={close} onSubmit={submit} initialBuyerInfo={{ ...preparedBankCode, cardlessIlsAmount: "2100", usdtAmount: "686.207921" }} />);
    const cash = screen.getByLabelText("Withdrawal code amount in ILS") as HTMLSelectElement;
    expect(cash.value).toBe("2100");
    expect(cash.selectedOptions[0].disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Do not use a code for a different amount");
    expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Quick Buy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it("revalidates a price offer without silently changing the bank cash amount", () => {
    render(<Harness selectedMinTrade={600} selectedMaxTrade={650} priceMode="buyer_offer" initialBuyerInfo={{ ...preparedBankCode, cardlessIlsAmount: "2000", usdtAmount: "618.811881" }} />);
    expect((screen.getByRole("button", { name: "Submit Price Offer" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(document.getElementById("buyer-offered-price")!, { target: { value: "3.03" } });
    expect((screen.getByLabelText(/USDT Amount/) as HTMLInputElement).value).toBe("653.5307");
    expect((screen.getByLabelText("Withdrawal code amount in ILS") as HTMLSelectElement).value).toBe("2000");
    expect(screen.getByRole("alert")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Submit Price Offer" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["en", "ar"] as const)("explains an empty cash range and keeps Cancel available in %s", (locale) => {
    const close = vi.fn();
    render(<Harness locale={locale} selectedMinTrade={1} selectedMaxTrade={10} selectedPrice={3.03} onClose={close} />);
    const cash = document.getElementById("cardless-ils-amount") as HTMLSelectElement;
    expect(cash.options.length).toBe(1);
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "إلغاء" : "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("shows fractional trade limits accurately", () => {
    render(<Harness selectedPaymentMethod="Bank Transfer" selectedMinTrade={627.062706} selectedMaxTrade={660.066007} selectedPrice={3.03} />);
    expect(document.getElementById("buyer-amount-help")?.textContent).toContain("627.062706 - 660.066007 USDT");
  });

  it.each(["Bank Transfer", "Face-to-Face (Meet in Person)"])("keeps manual USDT entry and Cancel for %s", (selectedPaymentMethod) => {
    const close = vi.fn();
    render(<Harness selectedPaymentMethod={selectedPaymentMethod} onClose={close} />);
    const amount = screen.getByLabelText(/USDT Amount/) as HTMLInputElement;
    expect(amount.readOnly).toBe(false);
    fireEvent.change(amount, { target: { value: "1,660.123000" } });
    expect(amount.value).toBe("1,660.123000");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it("prevents closing while a request is being submitted", () => {
    const close = vi.fn();
    render(<Harness isSubmittingPurchase onClose={close} />);
    const cancel = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    const x = screen.getByRole("button", { name: "Close Buy USDT sheet" }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    expect(x.disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent.click(x);
    expect(close).not.toHaveBeenCalled();
  });
});


describe("purchase dialog seller privacy", () => {
  it.each(["en", "ar"] as const)("never renders private histories or management controls in %s, even with a stale privileged payload", (locale) => {
    const privatePayload = {
      sellerId: "seller", sellerLevel: "bronze", trustScore: 75, completedTrades: 12, averageRating: 5, responseTimeMinutes: 4,
      profile: { sellerId: "seller", sellerName: "AT-123456", onlineStatus: "offline", profilePhotoUrl: "" },
      ownerTools: {
        auditHistory: [{ id: "private-audit", action: "listing_renewed", createdAt: "2026-10-04" }],
        commissionHistory: [{ id: "private-commission", commissionAmount: 987.65, createdAt: "2026-10-04" }],
        tradeHistory: [{ id: "private-trade", tradeId: "TR-000151", status: "cancelled" }],
      },
    } as Props["sellerProfileData"];
    render(<Harness locale={locale} sellerProfileData={privatePayload} />);
    expect(screen.getByRole("dialog").textContent).not.toMatch(/987\.65|TR-000151|Recent Commission|Commission History|Audit History|Recent Trades|أحدث العمولات|سجل العمولات|سجل التدقيق|أحدث الصفقات/);
    expect(screen.queryByRole("button", { name: /Feature Seller|Unfeature Seller|Hide Seller|Suspend Seller|تعليق البائع/ })).toBeNull();
    expect(screen.getByLabelText(locale === "en" ? /USDT Amount/ : /كمية USDT/)).toBeTruthy();
  });
});

it.each(["Bank Transfer", "Face-to-Face (Meet in Person)"])("blocks a zero-rounded payment in the %s purchase form", selectedPaymentMethod => {
  render(<Harness selectedPaymentMethod={selectedPaymentMethod} selectedMinTrade={0} initialBuyerInfo={{ usdtAmount: "0.000001" }} />);
  expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("at least 0.01");
  fireEvent.change(screen.getByLabelText(/USDT Amount/), { target: { value: "1" } });
  expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/USDT Amount/), { target: { value: "200" } });
  expect((screen.getByRole("button", { name: "Start Trade" }) as HTMLButtonElement).disabled).toBe(false);
});

it("shows and enforces the symmetric buyer offer range", () => {
  render(<Harness priceMode="buyer_offer" selectedPrice={3.2} />);
  const field = screen.getByRole("spinbutton", { name: /price|offer/i }) as HTMLInputElement;
  expect(field.min).toBe("2.85");
  expect(field.max).toBe("3.55");
  fireEvent.change(field, { target: { value: "2.84" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(field, { target: { value: "3.55" } });
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  fireEvent.change(field, { target: { value: "3.56" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
});

it.each(["en", "ar"] as const)("groups four-digit negotiated prices and rejects out-of-range offers in %s", locale => {
  render(<Harness locale={locale} priceMode="buyer_offer" selectedPrice={1250} />);
  const field = screen.getByRole("textbox", { name: locale === "en" ? /price|offer/i : /سعر/ }) as HTMLInputElement;
  expect(field.id).toBe("buyer-offered-price");
  expect(field.getAttribute("aria-describedby")).toBe("buyer-offer-price-help");
  fireEvent.change(field, { target: { value: "1250.30" } });
  expect(field.value).toBe("1,250.30");
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  fireEvent.change(field, { target: { value: "1,250.36" } });
  expect(field.getAttribute("aria-invalid")).toBe("true");
});
