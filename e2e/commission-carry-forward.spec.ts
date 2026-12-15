import { test, expect, type Locator } from "@playwright/test";
import { CANONICAL_TRC20_COMMISSION_WALLET } from "../src/lib/commission-config";

test.use({ contextOptions: { reducedMotion: "reduce" } });
test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
});

// Render the actual application with synthetic receiving-provider state. This
// verifies the explanation and controls, not a real-money blockchain transfer.
for (const locale of ["en", "ar"] as const) {
  for (const device of ["phone", "desktop"] as const) {
    test(`commission fee and carried balance on ${device} in ${locale}`, async ({ page }, testInfo) => {
      test.setTimeout(60_000);
      const capture = async (target: Locator, filename: string) => {
        await target.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
        await expect(target).toBeInViewport();
        await page.screenshot({ path: testInfo.outputPath(filename), animations: "disabled" });
      };
      await page.setViewportSize(device === "phone" ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
      const login = await page.request.post("/api/auth/login", { data: {
        email: process.env.E2E_SELLER_EMAIL, password: process.env.E2E_SELLER_PASSWORD, rememberMe: true,
      } });
      expect(login.ok()).toBeTruthy();
      let stage: "before" | "received" | "next" = "before";
      await page.route("**/api/alpha-exchange/commissions/checkout", async route => {
        expect(route.request().method()).toBe("GET");
        await route.fulfill({ json: stage === "before" ? {
          status: "waiting", pendingCount: 1, totalDueUsdt: 100, carriedShortfallUsdt: 0,
          amountBreakdown: { commissionsUsdt: 100, previousPaymentBalanceUsdt: 0 },
          walletAddress: CANONICAL_TRC20_COMMISSION_WALLET,
          checkout: { id: "carry-example", sellerId: "e2e-global-seller", network: "TRC20", dueMicros: 100_000_000, expectedMicros: 100_000_000 },
        } : {
          status: stage === "received" ? "paid" : "ready", pendingCount: stage === "received" ? 0 : 2,
          totalDueUsdt: stage === "received" ? 0 : 102, carriedShortfallUsdt: stage === "received" ? 2 : 0,
          amountBreakdown: { commissionsUsdt: stage === "received" ? 0 : 100, previousPaymentBalanceUsdt: stage === "received" ? 0 : 2 },
          lastPayment: { dueUsdt: 100, receivedUsdt: 98, carriedUsdt: 2 }, walletAddress: null, checkout: null,
        } });
      });
      await page.goto(`/${locale}/seller/commission-checkout`);
      const surface = page.getByRole("region", { name: locale === "en" ? "Commission payment" : "دفع العمولة", exact: true });
      const receiveHeading = page.getByRole("heading", { name: locale === "en" ? "Platform must receive" : "يجب أن تستلم المنصة", exact: true });
      await expect(receiveHeading).toBeVisible();
      const instructionCard = surface.getByTestId("commission-balance-summary");
      await expect(instructionCard.getByTestId("commission-exact-receive-amount")).toHaveText("100.000000 USDT");
      const paymentDetails = surface.locator("details").filter({ has: page.getByText(locale === "en" ? "Payment details" : "تفاصيل الدفع", { exact: true }) });
      const summary = paymentDetails.locator(":scope > summary");
      await summary.click();
      const fee = paymentDetails.locator("details").filter({ hasText: locale === "en" ? "Fee example" : "مثال على الرسوم" });
      await fee.locator("summary").click();
      await expect(fee).toContainText(locale === "en" ? "send 101" : "أرسل 101");
      await expect(fee).toContainText(locale === "en" ? "charges the fee separately" : "الرسوم بشكل منفصل");
      await expect(fee).toHaveAttribute("open", "");
      await capture(instructionCard, `commission-before-${device}-${locale}.png`);
      stage = "received";
      await page.getByRole("button", { name: locale === "en" ? "Refresh payment status" : "تحديث حالة الدفع", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: locale === "en" ? "Payment verified" : "تم تأكيد الدفع" })).toBeVisible();
      await expect(page.getByText(locale === "en" ? /Remaining for your next commission/ : /المتبقي للعمولة التالية/)).toBeVisible();
      if (await paymentDetails.getAttribute("open") === null) await summary.click();
      const receiptRow = (label: string) => paymentDetails.getByText(label, { exact: true }).locator("..").getByRole("definition");
      await expect(receiptRow(locale === "en" ? "Amount due then" : "المبلغ المستحق حينها")).toHaveText("100.00 USDT");
      await expect(receiptRow(locale === "en" ? "Amount received" : "المبلغ المستلم")).toHaveText("98.00 USDT");
      await expect(receiptRow(locale === "en" ? "Remaining amount" : "المبلغ المتبقي")).toHaveText("2.00 USDT");
      await expect(surface.getByRole("checkbox")).toHaveCount(0);
      await capture(surface.getByTestId("commission-payment-success"), `commission-received-${device}-${locale}.png`);
      stage = "next";
      await page.getByRole("button", { name: locale === "en" ? "Refresh payment status" : "تحديث حالة الدفع", exact: true }).click();
      const amountInput = surface.getByLabel(locale === "en" ? "Amount to receive (USDT)" : "مبلغ الاستلام (USDT)", { exact: true });
      await expect(amountInput).toBeVisible();
      if (await paymentDetails.getAttribute("open") === null) await summary.click();
      await expect(receiptRow(locale === "en" ? "Current commissions" : "العمولات الحالية")).toHaveText("100.00 USDT");
      await expect(receiptRow(locale === "en" ? "Remaining from previous payments" : "المتبقي من دفعات سابقة")).toHaveText("2.00 USDT");
      await expect(surface.locator("strong").filter({ hasText: "102.00 USDT" })).toBeVisible();
      await expect(amountInput).toHaveValue("102");
      await expect(page.getByText(locale === "en" ? /Your commission rate has not changed/ : /نسبة عمولتك لم تتغيّر/)).toBeVisible();
      await summary.click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const network = page.getByRole("combobox", { name: locale === "en" ? "Network" : "الشبكة", exact: true });
      await expect(network).toHaveCSS("appearance", "none");
      await capture(surface.getByTestId("commission-balance-summary"), `commission-next-${device}-${locale}.png`);
      // Multiple networks use visible buttons, with a second native selector
      // revealed on keyboard focus. Exercise both controls without submitting.
      const options = surface.getByRole("group", { name: locale === "en" ? "Available networks" : "الشبكات المتاحة", exact: true });
      const tron = options.getByRole("button", { name: "TRC20", exact: true });
      const bnb = options.getByRole("button", { name: "BEP20", exact: true });
      await expect(tron).toBeVisible();
      await expect(bnb).toBeVisible();
      await tron.click();
      await expect(tron).toHaveAttribute("aria-pressed", "true");
      await expect(network).toHaveValue("TRC20");
      await bnb.click();
      await expect(tron).toHaveAttribute("aria-pressed", "false");
      await expect(bnb).toHaveAttribute("aria-pressed", "true");
      await expect(network).toHaveValue("BEP20");
      await expect(amountInput).toHaveValue("102");
      await capture(options, `commission-options-${device}-${locale}.png`);
      await bnb.press("Tab");
      await expect(network).toBeFocused();
      await expect(network).toBeVisible();
      await capture(network, `commission-network-${device}-${locale}.png`);
      await network.selectOption("TRC20");
      await expect(tron).toHaveAttribute("aria-pressed", "true");
      await expect(bnb).toHaveAttribute("aria-pressed", "false");
      await expect(amountInput).toHaveValue("102");
    });
  }
}
