import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as sessionProvider from "@/components/auth/canonical-session-provider";
import { CommissionCheckoutPanel } from "./commission-checkout-panel";
import { CANONICAL_TRC20_COMMISSION_WALLET } from "@/lib/commission-config";
const wallet = "0x7088a120cde7351dbf3e7831a9da3f74058c89a0";
const ready = { status: "ready", checkout: null, walletAddress: null, pendingCount: 1, totalDueUsdt: 40 };
const waiting = { ...ready, status: "waiting", walletAddress: wallet, checkout: { id: "checkout", sellerId: "seller", network: "BEP20", expectedMicros: 39_000_000, dueMicros: 40_000_000 } };
const tronWallet = CANONICAL_TRC20_COMMISSION_WALLET;
const fetchMock = vi.fn();
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset(); fetchMock.mockResolvedValue(response(ready));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function flush() { await act(async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); }); }
it.each([false, true])("shows a corrected trade credit separately from an outstanding payable (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...ready, correctionCreditUsdt: 92.2 }));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  const credit = await screen.findByText(isAr ? /رصيد دائن غير مستخدم/ : /Unapplied credit from corrected trades/);
  expect(credit.textContent).toContain("92.20 USDT");
  expect(screen.getAllByText("40.00 USDT").length).toBeGreaterThan(0);
});
it.each([false, true])("discloses the carried balance after a verified payment (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...ready, status: "paid", pendingCount: 0, totalDueUsdt: 0, carriedShortfallUsdt: 2 }));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  const carried = await screen.findByText(isAr ? /المتبقي للعمولة التالية/ : /Remaining for your next commission/);
  expect(carried.textContent).toContain("2.00 USDT");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText(/Paid\. No commission due\./)).toBeNull();
});
it.each([false, true])("explains why the next commission includes the previous missing amount (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...ready, totalDueUsdt: 102,
    amountBreakdown: { commissionsUsdt: 100, previousPaymentBalanceUsdt: 2 },
    lastPayment: { dueUsdt: 100, receivedUsdt: 98, carriedUsdt: 2 } }));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  await screen.findByText(isAr ? "المتبقي من دفعات سابقة" : "Remaining from previous payments");
  expect(screen.getAllByText("102.00 USDT").some(node => node.tagName === "STRONG")).toBe(true);
  expect(screen.getByText(isAr ? /نسبة عمولتك لم تتغيّر/ : /Your commission rate has not changed/)).toBeTruthy();
  expect((screen.getByLabelText(isAr ? "مبلغ الاستلام (USDT)" : "Amount to receive (USDT)") as HTMLInputElement).value).toBe("102");
});
it("updates the receiving amount when a new commission includes a carried balance", async () => {
  render(<CommissionCheckoutPanel isAr={false} />);
  const input = await screen.findByLabelText("Amount to receive (USDT)");
  await waitFor(() => expect((input as HTMLInputElement).value).toBe("40"));
  fetchMock.mockResolvedValue(response({ ...ready, totalDueUsdt: 42,
    amountBreakdown: { commissionsUsdt: 40, previousPaymentBalanceUsdt: 2 } }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await waitFor(() => expect((input as HTMLInputElement).value).toBe("42"));
});
it("rejects an inconsistent payment breakdown instead of showing conflicting totals", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, totalDueUsdt: 102,
    amountBreakdown: { commissionsUsdt: 100, previousPaymentBalanceUsdt: 3 } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert");
  expect(screen.queryByLabelText("Amount to receive (USDT)")).toBeNull();
});
it.each([0.002, 8.304056])("prefills the exact %s commission without rounding it to cents", async totalDueUsdt => {
  fetchMock.mockResolvedValue(response({ ...ready, totalDueUsdt }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const input = await screen.findByLabelText("Amount to receive (USDT)");
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(String(totalDueUsdt)));
});
it.each([false, true])("copies the exact net receipt target without adding the example network fee (Arabic=%s)", async isAr => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    fetchMock.mockResolvedValue(response({ ...waiting, checkout: { ...waiting.checkout, expectedMicros: 40_006_001 } }));
    render(<CommissionCheckoutPanel isAr={isAr} />);
    const copyAmount = await screen.findByRole("button", { name: isAr ? "نسخ مبلغ الاستلام" : "Copy receive amount" });
    expect(copyAmount.getAttribute("title")).toBe("40.006001 USDT");
    const displayedAmount = screen.getByText("40.01").closest("p");
    expect(displayedAmount?.textContent).toBe("≈ 40.01 USDT");
    expect(displayedAmount?.getAttribute("title")).toBe("40.006001 USDT");
    expect(screen.getByTestId("commission-exact-receive-amount").textContent).toBe("40.006001 USDT");
    fireEvent.click(copyAmount);
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith("40.006001"));
    expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(0);
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
it("opens a network change without old wallet controls, permits cancellation, and requires acknowledgement", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: true }));
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change network" }));
  expect(screen.queryByText(wallet)).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy receiving address" })).toBeNull();
  expect(screen.queryByLabelText("Amount to receive (USDT)")).toBeNull();
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "TRC20" } });
  expect((screen.getByRole("button", { name: "Update payment network" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Keep current network" }));
  expect(screen.getByText(wallet)).toBeTruthy();
  expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(0);
});
it("switches TRC20 to BEP20 using canonical new instructions and clears the acknowledgement", async () => {
  const initial = { ...waiting, canChangeNetwork: true, walletAddress: tronWallet,
    checkout: { ...waiting.checkout, id: "checkout-tron", network: "TRC20" } };
  fetchMock.mockResolvedValue(response(initial));
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change network" }));
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "BEP20" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(response({ status: "waiting" }, 201)).mockResolvedValue(response({ ...waiting, canChangeNetwork: true }));
  fireEvent.click(screen.getByRole("button", { name: "Update payment network" }));
  await screen.findByText(wallet);
  expect(screen.queryByText(tronWallet)).toBeNull();
  const post = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
  expect(JSON.parse(post?.[1].body)).toEqual({ network: "BEP20", currentCheckoutId: "checkout-tron", hasNotPaidYet: true });
  fireEvent.click(screen.getByRole("button", { name: "Change network" }));
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
});
it("does not offer a network change after payment detection or settlement", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: false, verificationCode: "receipt_pending" }));
  render(<CommissionCheckoutPanel isAr={false} />); await screen.findByText(wallet);
  expect(screen.queryByRole("button", { name: "Change network" })).toBeNull();
});
it("shows a rejected network change and restores canonical instructions", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: true }));
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "Change network" }));
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "TRC20" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(response({ error: "payment_in_progress" }, 409))
    .mockResolvedValue(response({ ...waiting, canChangeNetwork: false, verificationCode: "receipt_pending" }));
  fireEvent.click(screen.getByRole("button", { name: "Update payment network" }));
  await screen.findByText("A payment is already being checked. Keep the current network and do not send again.");
  expect(screen.getByText(wallet)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Change network" })).toBeNull();
});
it("does not permit payment creation without pre-payment acknowledgement", async () => {
  render(<CommissionCheckoutPanel isAr={false} />);
  const button = await screen.findByRole("button", { name: "Get payment instructions" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText(wallet)).toBeNull();
});
it("groups the receiving amount and posts the seller's exact valid decimal only", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, totalDueUsdt: 1234.00005 }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const input = await screen.findByLabelText("Amount to receive (USDT)") as HTMLInputElement;
  await waitFor(() => expect(input.value).toBe("1,234.00005"));
  fireEvent.click(screen.getByRole("checkbox"));
  const submit = screen.getByRole("button", { name: "Get payment instructions" });
  fireEvent.change(input, { target: { value: "1,234.0000501" } });
  fireEvent.click(submit);
  expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(0);
  fireEvent.change(input, { target: { value: "1234.000050" } });
  expect(input.value).toBe("1,234.000050");
  fireEvent.click(submit);
  await waitFor(() => expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(1));
  const post = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
  expect(JSON.parse(post?.[1].body)).toMatchObject({ desiredAmount: "1234.000050", hasNotPaidYet: true });
});
it("39 for 40 is requested by seller and waits for independent verification, not owner approval", async () => {
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.change(await screen.findByLabelText("Amount to receive (USDT)"), { target: { value: "39" } });
  fireEvent.change(screen.getByLabelText("Network"), { target: { value: "BEP20" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(response({ status: "waiting" }, 201)).mockResolvedValue(response(waiting));
  fireEvent.click(screen.getByRole("button", { name: "Get payment instructions" }));
  await screen.findByText("39.00");
  const post = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
  expect(JSON.parse(post?.[1].body)).toEqual({ network: "BEP20", desiredAmount: "39", hasNotPaidYet: true });
  expect(screen.queryByText(/Paid\. No commission/)).toBeNull();
  expect(screen.getByText(/No screenshot, transaction ID, or owner approval/)).toBeTruthy();
});
it("hides recipient instructions when a backend amount/address response is invalid", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, walletAddress: "0x1111111111111111111111111111111111111111" }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert"); expect(screen.queryByText("39.00")).toBeNull();
});
it("401 clears private values and never becomes successful zero dues", async () => {
  fetchMock.mockResolvedValue(response(waiting)); render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByText(wallet);
  fetchMock.mockResolvedValue(response({ error: "Unauthorized" }, 401));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await screen.findByText("Sign in with your seller account."); expect(screen.queryByText(wallet)).toBeNull();
  expect(screen.queryByText(/No commission due/)).toBeNull();
});
it("provider/backend outage hides payment controls rather than requesting duplicate payment", async () => {
  fetchMock.mockRejectedValue(Error("unavailable")); render(<CommissionCheckoutPanel isAr={false} />);
  expect((await screen.findByRole("alert")).textContent).toContain("Do not send another payment");
  expect(screen.queryByRole("checkbox")).toBeNull();
});
it("paid result is displayed only after a successful status read", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, status: "paid", pendingCount: 0, totalDueUsdt: 0 }));
  render(<CommissionCheckoutPanel isAr={false} />); await screen.findByText("All clear");
  expect(screen.queryByText(/Payment verified|Payment confirmed|Payment received and confirmed/)).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
it("Arabic uses the same owner-free workflow and localized entry", async () => {
  render(<CommissionCheckoutPanel isAr />); await screen.findByText("دفع العمولة");
  await waitFor(() => expect(screen.getByRole("button", { name: "عرض تعليمات الدفع" })).toBeTruthy());
  expect(screen.getByRole("link", { name: "العودة للسوق" }).getAttribute("href")).toBe("/ar/usdt-exchange");
});
it("changed commission group does not show instructions to resend", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, status: "changed" })); render(<CommissionCheckoutPanel isAr={false} />);
  expect((await screen.findByRole("alert")).textContent).toContain("The amount due changed"); expect(screen.queryByText(wallet)).toBeNull();
});
it("embedded checkout refreshes the seller workspace once after canonical paid status", async () => {
  const onSettled = vi.fn();
  fetchMock.mockResolvedValue(response(waiting));
  render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
  await screen.findByText(wallet);
  expect(screen.queryByRole("main")).toBeNull();
  expect(onSettled).not.toHaveBeenCalled();
  fetchMock.mockResolvedValue(response({ ...ready, status: "paid", pendingCount: 0, totalDueUsdt: 0 }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  expect(onSettled).toHaveBeenCalledOnce();
});
it.each(["fetch", "body"])("releases a stalled status %s and permits a fresh read", async (phase) => {
  vi.useFakeTimers();
  fetchMock.mockImplementationOnce(() => phase === "fetch" ? new Promise(() => {})
    : Promise.resolve({ ok: true, status: 200, json: () => new Promise(() => {}) }));
  render(<CommissionCheckoutPanel isAr={false} />); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
  expect(screen.getByRole("alert").textContent).toContain("Do not send another payment");
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" })); await flush();
  expect(screen.getByLabelText("Amount to receive (USDT)")).toBeTruthy();
});
it.each(["fetch", "body"])("reconciles a stalled checkout %s using a read without repeating the mutation", async (phase) => {
  vi.useFakeTimers();
  let issued = false;
  fetchMock.mockImplementation((_url, init) => {
    if (init?.method === "POST") {
      issued = true;
      return phase === "fetch" ? new Promise(() => {})
        : Promise.resolve({ ok: true, status: 201, json: () => new Promise(() => {}) });
    }
    return Promise.resolve(response(issued ? waiting : ready));
  });
  render(<CommissionCheckoutPanel isAr={false} />); await flush();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Get payment instructions" })); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); }); await flush();
  expect(screen.getByText("39.00")).toBeTruthy();
  expect(screen.queryByText("Preparing…")).toBeNull();
  expect(fetchMock.mock.calls.filter((call) => call[1]?.method === "POST")).toHaveLength(1);
});
it("hides private payment details immediately on sign-out and ignores a late read", async () => {
  let resolveRead!: (value: unknown) => void;
  fetchMock.mockResolvedValue(response(waiting));
  render(<CommissionCheckoutPanel isAr={false} />); await screen.findByText(wallet);
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await flush();
  act(() => window.dispatchEvent(new Event("alpha-auth-signed-out")));
  expect(screen.queryByText(wallet)).toBeNull();
  await act(async () => { resolveRead(response(waiting)); });
  expect(screen.queryByText(wallet)).toBeNull();
  expect((screen.getByRole("button", { name: "Refresh payment status" }) as HTMLButtonElement).disabled).toBe(true);
});
it("clears authorization on a rejected mutation without waiting for its body", async () => {
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.click(await screen.findByRole("checkbox"));
  fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: () => new Promise(() => {}) });
  fireEvent.click(screen.getByRole("button", { name: "Get payment instructions" })); await flush();
  expect(screen.getByText("Sign in with your seller account.")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
});
it("replaces a cancelled locale read immediately and ignores its late response", async () => {
  let resolveRead!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveRead = resolve; }));
  const view = render(<CommissionCheckoutPanel isAr={false} />); await flush();
  view.rerender(<CommissionCheckoutPanel isAr />); await flush();
  expect(screen.getByLabelText("مبلغ الاستلام (USDT)")).toBeTruthy();
  await act(async () => { resolveRead(response(waiting)); });
  expect(screen.queryByText(wallet)).toBeNull();
});
it("pauses offline reads and recovers automatically when connectivity returns", async () => {
  vi.useFakeTimers();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  render(<CommissionCheckoutPanel isAr={false} />); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(fetchMock).not.toHaveBeenCalled();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  act(() => window.dispatchEvent(new Event("online"))); await flush();
  expect(screen.getByLabelText("Amount to receive (USDT)")).toBeTruthy();
});
it("rejects a contradictory paid result without notifying the workspace", async () => {
  const onSettled = vi.fn();
  fetchMock.mockResolvedValue(response({ ...ready, status: "paid", pendingCount: 0, totalDueUsdt: 40 }));
  render(<CommissionCheckoutPanel isAr={false} onSettled={onSettled} />);
  await screen.findByRole("alert");
  expect(screen.queryByText(/Payment verified/)).toBeNull();
  expect(onSettled).not.toHaveBeenCalled();
});
it("keeps the reserved rounded alternative available with a single-payment instruction", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, totalDueUsdt: 29.2,
    checkout: { ...waiting.checkout, dueMicros: 29_200_000, expectedMicros: 29_200_000, roundedMicros: 30_000_000 } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByText("29.20");
  expect(screen.getByText("30.00 USDT")).toBeTruthy();
  expect(screen.getByText(/Send only one payment/)).toBeTruthy();
  fireEvent.click(screen.getByText("Payment details"));
  expect(screen.getByRole("button", { name: "Copy rounded amount" })).toBeTruthy();
});
it("hides instructions if a returned rounded option exceeds the allowed commission difference", async () => {
  fetchMock.mockResolvedValue(response({ ...waiting, checkout: { ...waiting.checkout, roundedMicros: 42_000_000 } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert");
  expect(screen.queryByText(wallet)).toBeNull();
});

it.each([38_000_000, 42_000_000])("renders valid two-dollar-boundary instructions for %s micros", async (expectedMicros) => {
  fetchMock.mockResolvedValue(response({ ...waiting, checkout: { ...waiting.checkout, expectedMicros } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  expect(await screen.findByText((expectedMicros / 1e6).toFixed(2))).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("offers only the invoice's supported network", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, allowedNewNetworks: ["TRC20"] }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const select = await screen.findByLabelText("Network") as HTMLSelectElement;
  expect(Array.from(select.options).map(option => option.value)).toEqual(["TRC20"]);
});

it.each([false, true])("withholds payment controls when different destinations require review (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...ready, allowedNewNetworks: [] }));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  await screen.findByText(isAr ? /احتفظ بالإيصال الأصلي/ : /Keep your original receipt/);
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("selects the only available network and submits that network", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, legacyPaymentInstructionsRetired: true, allowedNewNetworks: ["ERC20"] }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const select = await screen.findByRole("combobox") as HTMLSelectElement;
  await waitFor(() => expect(select.value).toBe("ERC20"));
  expect(Array.from(select.options, item => item.value)).toEqual(["ERC20"]);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Get payment instructions" }));
  await waitFor(() => expect(fetchMock.mock.calls.some(call =>
    call[1]?.method === "POST" && JSON.parse(call[1].body).network === "ERC20")).toBe(true));
});
it("withholds the address when the invoice and token network disagree", async () => {
  const owner = "0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF";
  const onchainRoute = { version:3, network:"ERC20", chainId:56, decimals:6, recipient:owner,
    tokenContract:"0xdac17f958d2ee523a2206206994597c13d831ec7", fromBlock:2, fromBlockHash:"0x"+"0".repeat(64) };
  fetchMock.mockResolvedValue(response({ ...waiting, legacyPaymentInstructionsRetired:true, walletAddress:owner,
    checkout:{ ...waiting.checkout,network:"ERC20",onchainRoute } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert");
  expect(screen.queryByText(owner)).toBeNull();
  expect(screen.queryByRole("button", {name:"Copy receiving address"})).toBeNull();
});

const automaticallyPaid = {
  ...ready, status: "paid", pendingCount: 0, totalDueUsdt: 0, carriedShortfallUsdt: 0.005748,
  lastPayment: { dueUsdt: 42.005748, receivedUsdt: 42, carriedUsdt: 0.005748,
    confirmation: { source: "automatic_blockchain", network: "BEP20", confirmedAt: "2026-11-27T17:38:05.000Z" } },
};
it.each([false, true])("shows actual blockchain-confirmed receipt and a return to selling without another payment (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response(automaticallyPaid));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  const success = await screen.findByTestId("commission-payment-success");
  expect(success.textContent).toContain(isAr ? "تم استلام الدفعة وتأكيدها تلقائيًا عبر البلوكشين." : "Payment received and confirmed automatically by the blockchain.");
  expect(screen.getByTestId("commission-confirmed-received").textContent).toBe("42.00 USDT");
  expect(screen.getByTestId("commission-confirmed-received").getAttribute("dir")).toBe("ltr");
  expect(success.textContent).toContain("BEP20");
  expect(success.textContent).not.toContain("42.01 USDT");
  const resume = screen.getByRole("link", { name: isAr ? "متابعة البيع" : "Continue selling" });
  expect(resume.getAttribute("href")).toBe(`/${isAr ? "ar" : "en"}/usdt-exchange#create-listing`);
  expect(screen.getByText(isAr ? /المتبقي للعمولة التالية/ : /Remaining for your next commission/).textContent).toContain("0.01 USDT");
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: isAr ? "عرض تعليمات الدفع" : "Get payment instructions" })).toBeNull();
  expect(screen.queryByTestId("commission-payment-progress")).toBeNull();
});
it("keeps manually confirmed or legacy-paid states free of automatic blockchain claims", async () => {
  fetchMock.mockResolvedValue(response({ ...automaticallyPaid, lastPayment: { dueUsdt: 42.005748, receivedUsdt: 42, carriedUsdt: 0.005748 } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const success = await screen.findByTestId("commission-payment-success");
  expect(success.textContent).toContain("Payment verified. No commission payment is due now.");
  expect(success.textContent).not.toContain("blockchain");
});
it.each(["receipt_pending", "verification_unavailable"])("keeps %s separate from a successful receipt", async verificationCode => {
  fetchMock.mockResolvedValue(response({ ...waiting, verificationCode }));
  render(<CommissionCheckoutPanel isAr={false} />);
  const progress = await screen.findByTestId("commission-payment-progress");
  expect(progress.textContent).toContain(verificationCode === "receipt_pending" ? "Payment found" : "Verification is taking longer");
  expect(progress.textContent).toContain("Do not send again");
  expect(screen.queryByTestId("commission-payment-success")).toBeNull();
  expect(screen.queryByRole("link", { name: "Continue selling" })).toBeNull();
});
it("does not show an old successful payment as an unlock when a new commission is outstanding", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, lastPayment: automaticallyPaid.lastPayment }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("checkbox");
  expect(screen.queryByTestId("commission-payment-success")).toBeNull();
  expect(screen.queryByRole("link", { name: "Continue selling" })).toBeNull();
});
it.each([
  { source: "manual", network: "BEP20", confirmedAt: "2026-11-27T17:38:05.000Z" },
  { source: "automatic_blockchain", network: "unknown", confirmedAt: "2026-11-27T17:38:05.000Z" },
  { source: "automatic_blockchain", network: "BEP20", confirmedAt: "invalid" },
])("rejects malformed automatic confirmation metadata: %j", async confirmation => {
  fetchMock.mockResolvedValue(response({ ...automaticallyPaid, lastPayment: { ...automaticallyPaid.lastPayment, confirmation } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert");
  expect(screen.queryByTestId("commission-payment-success")).toBeNull();
});
it("replaces waiting instructions with one confirmed receipt after a canonical refresh", async () => {
  const onSettled = vi.fn();
  fetchMock.mockResolvedValue(response(waiting));
  render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
  await screen.findByTestId("commission-payment-progress");
  expect(onSettled).not.toHaveBeenCalled();
  fetchMock.mockResolvedValue(response(automaticallyPaid));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await screen.findByTestId("commission-payment-success");
  expect(screen.queryByText(wallet)).toBeNull();
  expect(screen.queryByTestId("commission-payment-progress")).toBeNull();
  expect(screen.queryByRole("button", { name: "Copy receiving address" })).toBeNull();
  await waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  expect(onSettled).toHaveBeenCalledOnce();
});

it.each([false, true])("keeps one compact payment panel and distinguishes ready from a detected payment (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: true, allowedNewNetworks: ["TRC20", "BEP20", "ERC20"] }));
  const view = render(<CommissionCheckoutPanel isAr={isAr} embedded />);
  const progress = await screen.findByTestId("commission-payment-progress");
  expect(view.container.querySelectorAll("#commission-checkout")).toHaveLength(1);
  expect(progress.textContent).toContain(isAr ? "جاهز لاستلام الدفعة" : "Ready for payment");
  expect(progress.textContent).not.toContain(isAr ? "تم العثور على الدفعة" : "Payment found");
  const details = view.container.querySelector("details");
  expect(details?.open).toBe(false);
  expect(screen.getAllByRole("button", { name: isAr ? "نسخ عنوان الاستلام" : "Copy receiving address" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: isAr ? "نسخ مبلغ الاستلام" : "Copy receive amount" })).toHaveLength(1);
  expect(screen.queryByRole("button", { name: isAr ? "عرض تعليمات الدفع" : "Get payment instructions" })).toBeNull();
});

it.each([false, true])("switches configured owner-wallet networks only after acknowledgement and keeps the canonical address paired (Arabic=%s)", async isAr => {
  const owner = "0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF";
  const route = (network: "ERC20" | "BEP20") => ({
    version: 3, network, chainId: network === "ERC20" ? 1 : 56, decimals: network === "ERC20" ? 6 : 18,
    recipient: owner, tokenContract: network === "ERC20" ? "0xdac17f958d2ee523a2206206994597c13d831ec7" : "0x55d398326f99059ff775485246999027b3197955",
    fromBlock: 2, fromBlockHash: "0x" + "0".repeat(64),
  });
  const payload = (network: "ERC20" | "BEP20") => ({
    ...waiting, allowedNewNetworks: ["TRC20", "BEP20", "ERC20"], canChangeNetwork: true,
    legacyPaymentInstructionsRetired: true, walletAddress: owner,
    checkout: { ...waiting.checkout, id: "owner-" + network, network, onchainRoute: route(network) },
  });
  fetchMock.mockResolvedValue(response(payload("ERC20")));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  fireEvent.click(await screen.findByRole("button", { name: isAr ? "تغيير الشبكة" : "Change network" }));
  expect(screen.queryByText(owner)).toBeNull();
  expect(screen.queryByRole("button", { name: isAr ? "نسخ عنوان الاستلام" : "Copy receiving address" })).toBeNull();
  const select = screen.getByLabelText(isAr ? "الشبكة" : "Network") as HTMLSelectElement;
  expect(Array.from(select.options, option => option.value)).toEqual(["TRC20", "BEP20", "ERC20"]);
  const submit = screen.getByRole("button", { name: isAr ? "تحديث شبكة الدفع" : "Update payment network" }) as HTMLButtonElement;
  fireEvent.change(select, { target: { value: "BEP20" } });
  expect(submit.disabled).toBe(true);
  expect(fetchMock.mock.calls.filter(call => call[1]?.method === "POST")).toHaveLength(0);
  fireEvent.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(response({ status: "waiting" }, 201)).mockResolvedValue(response(payload("BEP20")));
  fireEvent.click(submit);
  await screen.findByText(owner);
  const posts = fetchMock.mock.calls.filter(call => call[1]?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]?.[1].body)).toEqual({ network: "BEP20", currentCheckoutId: "owner-ERC20", hasNotPaidYet: true });
  expect(screen.getByText("BNB Smart Chain · BEP20")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
});

it.each([false, true])("focuses and scrolls to the confirmed receipt once after payment without stealing later focus (Arabic=%s)", async isAr => {
  const scroll = vi.fn();
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scroll });
  const onSettled = vi.fn();
  try {
    fetchMock.mockResolvedValue(response(waiting));
    render(<CommissionCheckoutPanel isAr={isAr} embedded onSettled={onSettled} />);
    await screen.findByTestId("commission-payment-progress");
    fetchMock.mockResolvedValue(response(automaticallyPaid));
    const refresh = screen.getByRole("button", { name: isAr ? "تحديث حالة الدفع" : "Refresh payment status" });
    fireEvent.click(refresh);
    const success = await screen.findByTestId("commission-payment-success");
    await waitFor(() => expect(document.activeElement).toBe(success));
    expect(scroll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ block: "start" }));
    expect(onSettled).toHaveBeenCalledOnce();
    refresh.focus();
    fireEvent.click(refresh);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(document.activeElement).toBe(refresh);
    expect(scroll).toHaveBeenCalledOnce();
    expect(onSettled).toHaveBeenCalledOnce();
  } finally {
    if (descriptor) Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

it.each([false, true])("offers the sole operational alternative when the current network is unavailable (Arabic=%s)", async isAr => {
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: true, allowedNewNetworks: ["TRC20"] }));
  render(<CommissionCheckoutPanel isAr={isAr} />);
  fireEvent.click(await screen.findByRole("button", { name: isAr ? "تغيير الشبكة" : "Change network" }));
  const select = screen.getByLabelText(isAr ? "الشبكة" : "Network") as HTMLSelectElement;
  expect(Array.from(select.options, option => option.value)).toEqual(["TRC20"]);
  expect(select.value).toBe("TRC20");
  expect(screen.queryByText(wallet)).toBeNull();
  expect(screen.queryByRole("button", { name: isAr ? "نسخ عنوان الاستلام" : "Copy receiving address" })).toBeNull();
  const submit = screen.getByRole("button", { name: isAr ? "تحديث شبكة الدفع" : "Update payment network" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(submit);
  expect(fetchMock.mock.calls.filter(call => call[1]?.method === "POST")).toHaveLength(0);
  fireEvent.click(screen.getByRole("checkbox"));
  fetchMock.mockResolvedValueOnce(response({ status: "waiting" }, 201)).mockResolvedValue(response({
    ...waiting, canChangeNetwork: true, allowedNewNetworks: ["TRC20"], walletAddress: tronWallet,
    checkout: { ...waiting.checkout, id: "sole-alternative-tron", network: "TRC20" },
  }));
  fireEvent.click(submit);
  await screen.findByText(tronWallet);
  const posts = fetchMock.mock.calls.filter(call => call[1]?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]?.[1].body)).toEqual({ network: "TRC20", currentCheckoutId: "checkout", hasNotPaidYet: true });
  expect(screen.getByText("TRON · TRC20")).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button", { name: isAr ? "تغيير الشبكة" : "Change network" })).toBeNull();
});

it("reveals the receipt only after the seller workspace refresh has settled", async () => {
  let finishRefresh!: () => void;
  const onSettled = vi.fn(() => new Promise<void>(resolve => { finishRefresh = resolve; }));
  const scroll = vi.fn();
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scroll });
  try {
    fetchMock.mockResolvedValue(response(waiting));
    render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
    await screen.findByTestId("commission-payment-progress");
    fetchMock.mockResolvedValue(response(automaticallyPaid));
    fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
    const success = await screen.findByTestId("commission-payment-success");
    await waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
    expect(document.activeElement).not.toBe(success);
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => { finishRefresh(); });
    await waitFor(() => expect(document.activeElement).toBe(success));
    expect(scroll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ block: "start" }));
  } finally {
    if (descriptor) Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

it("does not steal keyboard focus if the seller interacts while the workspace is refreshing", async () => {
  let finishRefresh!: () => void;
  const onSettled = vi.fn(() => new Promise<void>(resolve => { finishRefresh = resolve; }));
  const scroll = vi.fn();
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: scroll });
  try {
    fetchMock.mockResolvedValue(response(waiting));
    render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
    await screen.findByTestId("commission-payment-progress");
    fetchMock.mockResolvedValue(response(automaticallyPaid));
    const refresh = screen.getByRole("button", { name: "Refresh payment status" });
    fireEvent.click(refresh);
    const success = await screen.findByTestId("commission-payment-success");
    await waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
    refresh.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    await act(async () => { finishRefresh(); });
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
    expect(document.activeElement).toBe(refresh);
    expect(document.activeElement).not.toBe(success);
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    if (descriptor) Object.defineProperty(Element.prototype, "scrollIntoView", descriptor);
    else Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

it("rechecks the authenticated balance after a payment event without submitting another payment", async () => {
  const onSettled = vi.fn();
  fetchMock.mockResolvedValue(response(waiting));
  render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
  await screen.findByTestId("commission-payment-progress");
  fireEvent(window, new Event("alpha-commission-changed"));
  await flush();
  expect(onSettled).not.toHaveBeenCalled();
  expect(screen.getByTestId("commission-payment-progress")).toBeTruthy();
  fetchMock.mockResolvedValue(response(automaticallyPaid));
  fireEvent(window, new Event("alpha-commission-changed"));
  await screen.findByTestId("commission-payment-success");
  expect(screen.queryByText(wallet)).toBeNull();
  await waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
});

it("shows an empty balance without inventing a verified payment when no checkout was issued", async () => {
  const onSettled = vi.fn();
  fetchMock.mockResolvedValue(response({ ...ready, legacyPaymentInstructionsRetired: true, pendingCount: 0, totalDueUsdt: 0 }));
  render(<CommissionCheckoutPanel isAr={false} embedded onSettled={onSettled} />);
  await screen.findByText("No commission due");
  expect(screen.queryByTestId("commission-payment-success")).toBeNull();
  expect(screen.queryByTestId("commission-balance-summary")).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(onSettled).not.toHaveBeenCalled();
});

it.each([false, true])("restores only a seller's supported draft network and then reopens the issued checkout without a second POST (Arabic=%s)", async isAr => {
  const session = vi.spyOn(sessionProvider, "useOptionalCanonicalSession");
  const signIn = (id: string) => session.mockReturnValue({ user: { id } } as ReturnType<typeof sessionProvider.useOptionalCanonicalSession>);
  const key = "alpha:commission:network:seller";
  signIn("seller");
  try {
    fetchMock.mockResolvedValue(response({ ...ready, allowedNewNetworks: ["TRC20", "BEP20", "ERC20"] }));
    const first = render(<CommissionCheckoutPanel isAr={isAr} embedded />);
    fireEvent.click(await screen.findByRole("button", { name: "ERC20" }));
    fireEvent.click(screen.getByRole("checkbox"));
    expect(window.localStorage.getItem(key)).toBe("ERC20");
    first.unmount();
    signIn("another");
    const other = render(<CommissionCheckoutPanel isAr={isAr} />);
    expect((await screen.findByRole("button", { name: "TRC20" })).getAttribute("aria-pressed")).toBe("true");
    other.unmount();
    signIn("seller");
    const reopened = render(<CommissionCheckoutPanel isAr={isAr} />);
    expect((await screen.findByRole("button", { name: "ERC20" })).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "BEP20" }));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    fetchMock.mockResolvedValueOnce(response({ status: "waiting" }, 201))
      .mockResolvedValue(response({ ...waiting, canChangeNetwork: true }));
    fireEvent.click(screen.getByRole("button", { name: isAr ? "عرض تعليمات الدفع" : "Get payment instructions" }));
    await screen.findByText(wallet);
    expect(window.localStorage.getItem(key)).toBeNull();
    reopened.unmount();
    render(<CommissionCheckoutPanel isAr={isAr} embedded />);
    await screen.findByText(wallet);
    expect(screen.getByTestId("commission-exact-receive-amount").textContent).toBe("39.000000 USDT");
    expect(screen.getByRole("button", { name: isAr ? "تغيير الشبكة" : "Change network" })).toBeTruthy();
    expect(fetchMock.mock.calls.filter(call => call[1]?.method === "POST")).toHaveLength(1);
  } finally { window.localStorage.removeItem(key); }
});

it("on browser back, drops stale instructions and reloads the confirmed payment without posting", async () => {
  fetchMock.mockResolvedValue(response(waiting));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByText(wallet);
  fetchMock.mockResolvedValue(response(automaticallyPaid));
  act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  expect(screen.queryByText(wallet)).toBeNull();
  await screen.findByTestId("commission-payment-success");
  expect(fetchMock.mock.calls.filter(call => call[1]?.method === "POST")).toHaveLength(0);
});

it("never restores another seller's instructions or offers a switch during verification", async () => {
  vi.spyOn(sessionProvider, "useOptionalCanonicalSession").mockReturnValue({ user: { id: "seller" } } as ReturnType<typeof sessionProvider.useOptionalCanonicalSession>);
  fetchMock.mockResolvedValue(response({ ...waiting, checkout: { ...waiting.checkout, sellerId: "another" } }));
  render(<CommissionCheckoutPanel isAr={false} />);
  await screen.findByRole("alert");
  expect(screen.queryByText(wallet)).toBeNull();
  fetchMock.mockResolvedValue(response({ ...waiting, canChangeNetwork: true, verificationCode: "receipt_pending" }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await screen.findByTestId("commission-payment-progress");
  expect(screen.queryByRole("button", { name: "Change network" })).toBeNull();
});

it("invalidates consent when the selected network becomes unavailable during a refresh", async () => {
  fetchMock.mockResolvedValue(response({ ...ready, allowedNewNetworks: ["BEP20", "ERC20"] }));
  render(<CommissionCheckoutPanel isAr={false} />);
  fireEvent.click(await screen.findByRole("checkbox"));
  expect((screen.getByRole("button", { name: "Get payment instructions" }) as HTMLButtonElement).disabled).toBe(false);
  fetchMock.mockResolvedValue(response({ ...ready, allowedNewNetworks: ["ERC20"] }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh payment status" }));
  await waitFor(() => expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("ERC20"));
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole("button", { name: "Get payment instructions" }) as HTMLButtonElement).disabled).toBe(true);
  expect(fetchMock.mock.calls.filter(call => call[1]?.method === "POST")).toHaveLength(0);
});
