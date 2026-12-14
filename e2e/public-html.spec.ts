import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

// A loading.tsx at [locale] can stream the real content into a hidden element.
// HTTP 200 and a heading in the page source alone will miss this regression.
for (const locale of ["en", "ar", "he"]) {
  for (const slug of ["start", "trading-journal", "learn-trading-free", "buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners"]) {
    const path = `/${locale}/${slug}`;
    test(`${path} is readable before hydration`, async ({ page }) => {
      const response = await page.goto(path, { waitUntil: "domcontentloaded" });
      expect(response?.status()).toBe(200);
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(page.locator("main h1")).toBeVisible();
      await expect(page.locator("main h2").first()).toBeVisible();
      if (slug === "buy-usdt-israel" || slug === "sell-usdt-israel") {
        const calculator = page.getByRole("region").filter({ has: page.locator('input[inputmode="decimal"]') });
        await expect(calculator.locator('input[inputmode="decimal"]:disabled')).toHaveCount(5);
        await expect(calculator.getByText(/JavaScript/)).toBeVisible();
        await expect(calculator.getByRole("status")).toContainText("₪2.00");
      }
    });
  }
}
