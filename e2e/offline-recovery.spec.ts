import { expect, test } from "@playwright/test";
import { LOCALE_CHOICE_COOKIE } from "../src/i18n/locale-preference";

test("the standalone maintenance document waits for database readiness and only retries reads", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await context.addCookies([{ name: LOCALE_CHOICE_COOKIE, value: "ar", url: baseURL! }]);
  await page.clock.install();
  const checks: string[] = [];
  await page.route("**/api/health", async route => {
    const request = route.request();
    expect(await request.headerValue("cookie")).toBeNull();
    checks.push(request.method());
    if (checks.length === 1) return route.fulfill({ status: 503, json: { status: "degraded", checks: { database: "error" } } });
    await route.fulfill({ json: checks.length === 2 ? { status: "ok" } : { status: "ok", checks: { database: "ok" } } });
  });
  await page.route("**/he/start", route => route.fulfill({ contentType: "text/html", body: "<main>Recovered</main>" }));
  const response = await page.goto("/maintenance?lang=he");
  expect(response?.status()).toBe(503);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("השירות אינו זמין באופן זמני");
  await expect(page.getByRole("link", { name: "טעינה מחדש של הדף" })).toHaveAttribute("href", "/he/start");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const seconds of [14, 24]) {
    const read = page.waitForResponse("**/api/health");
    await page.clock.fastForward(seconds * 1000);
    await (await read).finished();
    await expect(page).toHaveURL(/maintenance\?lang=he$/);
  }
  await page.clock.fastForward(44_000);
  await expect(page).toHaveURL(/\/he\/start$/);
  expect(checks).toEqual(["GET", "GET", "GET"]);
});

test("an interrupted navigation keeps its destination and bounds reloads across replicas", async ({ page }) => {
  await page.clock.install();
  const target = "/ar/trade-room/fixture?tab=history";
  let visits = 0;
  await page.route("**/ar/trade-room/fixture?tab=history", async route => {
    expect(route.request().method()).toBe("GET");
    if (++visits < 3) {
      const maintenance = await page.request.get("/maintenance?lang=ar");
      return route.fulfill({ response: maintenance });
    }
    await route.fulfill({ contentType: "text/html", body: "<main>Recovered</main>" });
  });
  await page.route("**/api/health", route => route.fulfill({ json: { status: "ok", checks: { database: "ok" } } }));
  await page.goto(target);
  const reloaded = page.waitForEvent("load");
  await page.clock.fastForward(14_000);
  await reloaded;
  expect(visits).toBe(2);
  const probe = page.waitForResponse("**/api/health");
  await page.clock.fastForward(14_000);
  await (await probe).finished();
  expect(visits).toBe(2);
  await page.getByRole("link", { name: "إعادة تحميل الصفحة" }).click();
  await expect(page.getByRole("main")).toHaveText("Recovered");
  await expect(page).toHaveURL(target);
  expect(visits).toBe(3);
});

for (const locale of ["en", "ar"]) {
  test(`offline recovery remains reachable with an explicit ${locale} preference`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: LOCALE_CHOICE_COOKIE, value: locale, url: baseURL! }]);
    const response = await page.goto("/offline");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp("/offline$"));
    await expect(page.getByRole("heading", { name: "أنت غير متصل بالإنترنت. أعد الاتصال للمتابعة." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "You’re offline. Reconnect to continue trading." })).toBeVisible();
    await expect(page.locator("form")).toHaveCount(0);
  });
}
