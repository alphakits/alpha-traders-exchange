import { test, expect } from "@playwright/test";
import { APPROVED_TRON_CHECKOUT_RECIPIENTS } from "../src/lib/commission-config";

const receivingAddress = APPROVED_TRON_CHECKOUT_RECIPIENTS[0]!;

test.use({ contextOptions: { reducedMotion: "reduce" } });
test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  // Assert the application's exact clipboard payload, without claiming access
  // to the host or a physical device clipboard.
  await context.addInitScript(() => {
    const writes: string[] = [];
    Object.defineProperty(window, "__commissionClipboard", { configurable: true, value: writes });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => { writes.push(value); },
    } });
  });
});

// Interface regression fixtures: real loopback login and rendered page, with
// synthetic checkout responses. This does not claim blockchain settlement.
for (const locale of ["en", "ar"] as const) {
  for (const device of ["phone", "desktop"] as const) {
    test(`six-decimal commission instructions on ${device} in ${locale}`, async ({ page }, testInfo) => {
      test.setTimeout(60_000);
      await page.setViewportSize(device === "phone" ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
      const login = await page.request.post("/api/auth/login", { data: {
        email: process.env.E2E_SELLER_EMAIL, password: process.env.E2E_SELLER_PASSWORD, rememberMe: true,
      } });
      expect(login.ok()).toBeTruthy();
      let due = 0.002;
      let expectedMicros = 2_000;
      let issued = false;
      let carried = false;
      const writes: unknown[] = [];
      await page.route("**/api/alpha-exchange/commissions/checkout", async route => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          expect(body).toEqual({ network: "TRC20", desiredAmount: String(due), hasNotPaidYet: true });
          writes.push(body);
          issued = true;
        }
        if (carried) {
          await route.fulfill({ json: { status: "paid", pendingCount: 0, totalDueUsdt: 0, carriedShortfallUsdt: 2, walletAddress: null, checkout: null } });
          return;
        }
        await route.fulfill({ json: {
          status: issued ? "waiting" : "ready", pendingCount: 1, totalDueUsdt: due,
          walletAddress: issued ? receivingAddress : null,
          checkout: issued ? { id: `precision-${due}`, sellerId: "e2e-global-seller", network: "TRC20",
            dueMicros: Math.round(due * 1e6), expectedMicros,
            onchainRoute: { version: 2, network: "TRC20", recipient: receivingAddress } } : null,
        } });
      });
      const surface = page.getByRole("region", { name: locale === "en" ? "Commission payment" : "دفع العمولة", exact: true });
      for (const fixture of [
        { due: 0.002, expectedMicros: 2_000, summary: "0.00 USDT", instruction: "≈ 0.00 USDT", exact: "0.002000" },
        // A reserved reference may differ from the requested amount by one micro.
        { due: 8.304056, expectedMicros: 8_304_057, summary: "8.30 USDT", instruction: "≈ 8.30 USDT", exact: "8.304057" },
        { due: 40, expectedMicros: 40_000_000, summary: "40.00 USDT", instruction: "40.00 USDT", exact: "40.000000" },
      ]) {
        due = fixture.due;
        expectedMicros = fixture.expectedMicros;
        issued = false;
        const writesBefore = writes.length;
        await page.goto(`/${locale}/seller/commission-checkout`);
        await expect(page.getByLabel(locale === "en" ? "Amount to receive (USDT)" : "مبلغ الاستلام (USDT)", { exact: true })).toHaveValue(String(due));
        await expect(surface.locator("strong.currency-money")).toHaveText(fixture.summary);
        await page.getByRole("checkbox", { name: locale === "en" ? "I have not sent this payment yet." : "لم أرسل هذه الدفعة بعد.", exact: true }).check();
        await page.getByRole("button", { name: locale === "en" ? "Get payment instructions" : "عرض تعليمات الدفع", exact: true }).click();
        const exact = surface.getByTestId("commission-exact-receive-amount");
        await expect(exact).toHaveText(`${fixture.exact} USDT`);
        await expect(exact).toBeVisible();
        await expect(exact).toHaveAttribute("dir", "ltr");
        await expect(surface.locator("p.currency-money")).toHaveText(fixture.instruction);
        await expect(surface.getByRole("heading", { name: locale === "en" ? "Platform must receive" : "يجب أن تستلم المنصة", exact: true })).toBeVisible();
        await expect(surface.getByText(receivingAddress, { exact: true })).toBeVisible();
        await expect(surface.getByTestId("commission-payment-progress").getByRole("heading", {
          name: locale === "en" ? "Ready for payment" : "جاهز لاستلام الدفعة", exact: true,
        })).toBeVisible();
        await surface.getByRole("button", { name: locale === "en" ? "Copy receive amount" : "نسخ مبلغ الاستلام", exact: true }).click();
        expect(await page.evaluate(() => (window as unknown as Window & { __commissionClipboard: string[] }).__commissionClipboard)).toEqual([fixture.exact]);
        await page.reload();
        await expect(exact).toHaveText(`${fixture.exact} USDT`);
        await expect(exact).toBeVisible();
        await expect(exact).toHaveAttribute("dir", "ltr");
        await expect(surface.getByText(receivingAddress, { exact: true })).toBeVisible();
        expect(writes).toHaveLength(writesBefore + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await exact.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 180));
        await page.screenshot({ path: testInfo.outputPath(`commission-precision-${due}-${device}-${locale}.png`), animations: "disabled" });
        if (due === 40) {
          const details = surface.locator("summary").filter({ hasText: locale === "en" ? /^Payment details$/ : /^تفاصيل الدفع$/ });
          await details.click();
          const summary = surface.locator("summary").filter({ hasText: locale === "en" ? /^Fee example$/ : /^مثال على الرسوم$/ });
          const example = summary.locator("..");
          await expect(example).not.toHaveAttribute("open", "");
          await summary.click();
          await expect(example).toHaveAttribute("open", "");
          await expect(example).toContainText(locale === "en" ? "send 41" : "أرسل 41");
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          // Capture the actual scrolled viewport; a tall clipped element can
          // place the fixed navigation in the middle of the synthetic example.
          await summary.evaluate(element => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 180));
          await page.screenshot({ path: testInfo.outputPath(`commission-fee-example-${device}-${locale}.png`), animations: "disabled" });
        }
      }
      expect(writes).toHaveLength(3);
      carried = true;
      await page.reload();
      await expect(surface.getByTestId("commission-payment-success")).toBeVisible();
      const carryRow = surface.locator("p").filter({
        hasText: locale === "en" ? /Remaining for your next commission/ : /المتبقي للعمولة التالية/,
      });
      await expect(carryRow).toBeVisible();
      await expect(carryRow.locator("bdi.currency-money")).toHaveText("2.00 USDT");
      await expect(carryRow.locator("bdi.currency-money")).toHaveAttribute("dir", "ltr");
      await expect(surface.getByRole("checkbox")).toHaveCount(0);
      await expect(surface.getByRole("link", { name: locale === "en" ? "Continue selling" : "متابعة البيع", exact: true }))
        .toHaveAttribute("href", `/${locale}/usdt-exchange#create-listing`);
      expect(writes).toHaveLength(3);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await carryRow.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`commission-carry-${device}-${locale}.png`), animations: "disabled" });
    });
  }
}
