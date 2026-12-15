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
      if (locale !== "he") {
        const other = locale === "ar" ? "en" : "ar";
        await expect(page.locator(`a[href="/${other}/${slug}"][hreflang="${other}"]`).first()).toBeVisible();
      }
      if (slug === "learn-trading-free") {
        const main = page.locator("main");
        const outline = main.locator("#curriculum");
        await main.locator('a[href="#curriculum"]').click();
        await expect(outline).toBeInViewport();
        await expect(outline.locator("ol li")).toHaveCount(5);
        await expect(outline).toContainText(locale === "ar" ? "استراتيجية Alpha Traders الكاملة" : "Alpha Traders Complete Strategy");
        await expect(outline.locator('a[href*="/lessons/"]')).toHaveCount(0);
        await main.locator('a[href="#practice"]').click();
        const sample = main.locator("#practice");
        await expect(sample).toBeInViewport();
        await expect(sample.locator("figure dd")).toHaveText(["106", "104", "100", "98"]);
        await sample.locator("summary").focus();
        await page.keyboard.press("Enter");
        await expect(sample.locator("details[open]")).toBeVisible();
      }
      if (slug === "buy-usdt-israel" || slug === "sell-usdt-israel") {
        const calculator = page.getByRole("region").filter({ has: page.locator('input[inputmode="decimal"]') });
        await expect(calculator.locator('input[inputmode="decimal"]:disabled')).toHaveCount(5);
        await expect(calculator.getByText(/JavaScript/)).toBeVisible();
        await expect(calculator.getByRole("status")).toContainText("₪2.00");
        await expect(calculator.locator("button[aria-pressed]:disabled")).toHaveCount(2);
        await expect(calculator.locator("h3")).toContainText("USDT");
        await expect(calculator).toContainText(slug === "buy-usdt-israel" ? "274.444444 USDT" : "279.558012 USDT");
      }
    });
  }
}

for (const locale of ["en", "ar"]) {
  test(`/${locale} offers free guides on the first mobile screen without JavaScript`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/" + locale);
    const other = locale === "en" ? "ar" : "en";
    await expect(page.locator(`a[href="/${other}"][hreflang="${other}"]`).first()).toBeVisible();
    const hero = page.locator("main .alpha-home-hero");
    await expect(hero.locator("h1")).toBeVisible();
    await expect(hero.locator(`a[href="/${locale}/learn-trading-free"]`)).toContainText("Alpha Traders Academy");
    await page.evaluate(() => document.fonts.ready);
    for (const slug of ["start", "learn-trading-free", "trading-journal", "buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners", "he/start"]) {
      const path = slug === "he/start" ? "/he/start" : `/${locale}/${slug}`;
      const anchor = hero.locator(`a[href="${path}"]`);
      await expect(anchor).toBeInViewport({ ratio: 1 });
      expect((await anchor.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
  });
}

for (const [source, target] of [
  ["/he", "/he/start"],
  ["/he/usdt-ils", "/he/buy-usdt-israel"],
  ["/he/p2p-usdt-israel", "/he/buy-usdt-israel"],
]) {
  test(`${source} points directly to its public Hebrew destination`, async ({ request }) => {
    const response = await request.get(source + "?utm_source=friend", { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    const url = new URL(response.headers().location, response.url());
    expect(url.origin).toBe(new URL(response.url()).origin);
    expect(url.pathname + url.search).toBe(target + "?utm_source=friend");
  });
}

for (const locale of ["en", "ar"]) {
  test(`/${locale} includes canonical and preview metadata in the first HTML head`, async ({ request }) => {
    for (const agent of ["Googlebot", "bingbot", "WhatsApp/2.0"]) {
      const response = await request.get(`/${locale}?utm_source=friend`, { headers: { "User-Agent": agent } });
      expect(response.status()).toBe(200);
      const html = await response.text();
      const head = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1];
      expect(head).toBeTruthy();
      const canonical = head?.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
      expect(canonical).toBeTruthy();
      const url = new URL(canonical!);
      expect(url.pathname + url.search).toBe("/" + locale);
      expect(head).toContain(`property="og:url" content="${canonical}"`);
      expect(head).toContain(`/images/social/v1/${locale}/start.jpg`);
      expect(head).toContain(locale === "en" ? "Israel" : "إسرائيل");
      expect(head).toContain('name="description"');
    }
  });
}
