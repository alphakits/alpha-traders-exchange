import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { getTradeRoomButtonSuffix } from "../src/lib/whatsapp-trade-room-button";
import type { WhatsAppEventType } from "../src/lib/whatsapp-platform";
import type { AlphaExchangeDb, PurchaseRequest } from "../src/types/alpha-exchange";

const headers = { "x-alpha-test-support": "enabled" };
const prefix = "e2e-participant-entry-";
async function readFixture(api: APIRequestContext) {
  const response = await api.get("/api/testing/alpha-exchange-state", { headers });
  expect(response.ok()).toBe(true);
  return await response.json() as AlphaExchangeDb;
}
async function writeFixture(api: APIRequestContext, db: AlphaExchangeDb) {
  expect((await api.put("/api/testing/alpha-exchange-state", { headers, data: db })).ok()).toBe(true);
}

function participantTrade(id: string, displayNumber: number, buyerId: string, status: PurchaseRequest["status"]): PurchaseRequest {
  const now = new Date().toISOString();
  return {
    id, tradeId: `${id}-trade`, displayNumber, buyerId, sellerId: "e2e-global-seller",
    listingId: "e2e-global-seller-listing", buyerName: "Private participant", usdtAmount: "250", fiatAmount: "900",
    currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", status, timeline: [],
    createdAt: now, updatedAt: now,
    acceptedAt: status === "pending" || status === "declined" ? undefined : now,
    completedAt: status === "completed" ? now : undefined,
    closedAt: status === "cancelled" ? now : undefined,
  } as PurchaseRequest;
}

async function openWhatsAppLink(page: Page, locale: "en" | "ar", requestId: string, event: WhatsAppEventType) {
  const suffix = getTradeRoomButtonSuffix({ requestId, reason: event }, event, locale);
  expect(suffix).toBeTruthy();
  const button = new URL(`https://www.alphatraders.co.il/${locale}/login?redirectTo=${suffix}`);
  // Exercise the button's exact path and encoding against the loopback platform.
  await page.goto(button.pathname + button.search);
}

test.afterEach(async ({ request }) => {
  const db = await readFixture(request);
  db.purchaseRequests = db.purchaseRequests.filter(trade => !trade.id.startsWith(prefix));
  await writeFixture(request, db);
});

for (const role of ["GUEST", "STUDENT"] as const) {
  for (const locale of ["en", "ar"] as const) {
    test(`${locale} ${role} participant opens the room on the first click on phone and desktop`, async ({ page, baseURL }) => {
      test.setTimeout(90_000);
      expect(new URL(baseURL!).hostname).toBe("localhost");
      const email = process.env[`E2E_${role}_EMAIL`];
      expect(email).toMatch(/@example\.test$/);
      const db = await readFixture(page.request);
      const participant = db.users.find(user => user.email === email)!;
      expect(participant.role).toBe(role.toLowerCase());
      const requestId = `${prefix}${role.toLowerCase()}`;
      const ownTrade = participantTrade(requestId, 9917, participant.id, "accepted");
      db.purchaseRequests = db.purchaseRequests.filter(trade => !trade.id.startsWith(prefix));
      db.purchaseRequests.push(ownTrade, { ...ownTrade, id: `${prefix}unrelated`, tradeId: `${prefix}unrelated-trade`, displayNumber: 9918, buyerId: "e2e-global-admin" });
      await writeFixture(page.request, db);
      const login = await page.request.post("/api/auth/login", {
        headers: { "x-forwarded-for": "198.51.100.97" },
        data: { email, password: process.env[`E2E_${role}_PASSWORD`], rememberMe: false },
      });
      expect(login.ok()).toBe(true);
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`/${locale}/profile`);
        const banner = page.getByTestId("trade-header-notice");
        await expect(banner).toContainText("9917");
        await banner.getByRole("link").click();
        await expect(page).toHaveURL(new RegExp(`/${locale}/trade-room/${requestId}$`));
        await expect(page.getByTestId("trade-room-summary")).toContainText("009917");
        await expect(banner).toHaveCount(0);
        const room = await page.request.get(`/api/alpha-exchange/trade-room/${requestId}`);
        expect(room.status()).toBe(200);
        expect((await room.json()).request.id).toBe(requestId);
      }
      await page.goto(`/${locale}/trade-room`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/trade-room/${requestId}$`));
      await expect(page.getByTestId("trade-room-summary")).toContainText("009917");
      await page.goto(`/${locale}/login?redirectTo=${encodeURIComponent(`/${locale}/trade-room/${requestId}`)}`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/trade-room/${requestId}$`));
      await page.goto(`/${locale}/trade-room/${prefix}unrelated`);
      await expect(page).toHaveURL(new RegExp(`/${locale}/profile$`));
      expect((await page.request.get(`/api/alpha-exchange/trade-room/${prefix}unrelated`)).status()).toBe(403);
    });
  }
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale} WhatsApp buttons restore the exact participant room and deny another participant's room`, async ({ page, baseURL }) => {
    test.setTimeout(90_000);
    expect(new URL(baseURL!).hostname).toBe("localhost");
    const email = process.env.E2E_GUEST_EMAIL!;
    expect(email).toMatch(/@example\.test$/);
    const db = await readFixture(page.request);
    const buyer = db.users.find(user => user.email === email)!;
    const active = participantTrade(`${prefix}chat`, 9920, buyer.id, "accepted");
    const unrelated = participantTrade(`${prefix}other`, 9921, "e2e-global-admin", "accepted");
    const history = ([
      ["declined", "request_declined"], ["cancelled", "trade_cancelled"], ["completed", "trade_completed"],
    ] as const).map(([status, event], i) => ({ trade: participantTrade(`${prefix}${status}`, 9922 + i, buyer.id, status), event }));
    // The listing lifecycle fixture can rotate the seller ID behind the same login.
    const seller = db.users.find(user => user.email === process.env.E2E_SELLER_EMAIL);
    expect(seller).toBeDefined();
    const pending = { ...participantTrade(`${prefix}offer`, 9925, buyer.id, "pending"), sellerId: seller!.id };
    db.purchaseRequests.push(active, unrelated, ...history.map(({ trade }) => trade), pending);
    await writeFixture(page.request, db);

    const chat = `/${locale}/trade-room/${active.id}?action=open-trade#chat`;
    expect((await page.request.get(`/api/alpha-exchange/trade-room/${active.id}`)).status()).toBe(401);
    await openWhatsAppLink(page, locale, active.id, "trade_room_message");
    const form = page.locator('form[data-hydrated="true"]');
    await expect(form).toBeVisible();
    const login = new URL(page.url());
    expect(login.pathname).toBe(`/${locale}/login`);
    expect(login.searchParams.get("redirectTo")).toBe(chat);
    await form.locator('input[name="email"]').fill(email);
    await form.locator('input[name="password"]').fill(process.env.E2E_GUEST_PASSWORD!);
    await form.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(new URL(chat, baseURL).href);
    await expect(page.getByTestId("trade-room-summary")).toContainText("009920");
    await expect(page.locator("#chat")).toBeFocused();

    await openWhatsAppLink(page, locale, active.id, "trade_room_message");
    await expect(page).toHaveURL(new URL(chat, baseURL).href);
    await expect(page.locator("#chat")).toBeFocused();
    for (const { trade, event } of history) {
      const target = `/${locale}/trade-room/${trade.id}`;
      await openWhatsAppLink(page, locale, trade.id, event);
      await expect(page).toHaveURL(new URL(target, baseURL).href);
      await expect(page.getByTestId("trade-room-summary")).toContainText(String(trade.displayNumber).padStart(6, "0"));
      const response = await page.request.get(`/api/alpha-exchange/trade-room/${trade.id}`);
      expect(response.status()).toBe(200);
      expect((await response.json()).request).toMatchObject({ id: trade.id, status: trade.status });
      await expect(page.getByTestId("trade-chat-composer")).toHaveCount(0);
    }

    await openWhatsAppLink(page, locale, unrelated.id, "trade_room_message");
    await expect(page).toHaveURL(url => url.pathname === `/${locale}/profile`);
    await expect(page.getByTestId("trade-room-summary")).toHaveCount(0);
    const denied = await page.request.get(`/api/alpha-exchange/trade-room/${unrelated.id}`);
    expect(denied.status()).toBe(403);
    expect(await denied.json()).toEqual({ error: expect.any(String), code: "TRADE_FORBIDDEN" });

    const sellerLogin = await page.request.post("/api/auth/login", {
      data: { email: process.env.E2E_SELLER_EMAIL, password: process.env.E2E_SELLER_PASSWORD, rememberMe: false },
    });
    expect(sellerLogin.ok()).toBe(true);
    expect((await sellerLogin.json()).user.id).toBe(pending.sellerId);
    const offer = `/${locale}/trade-room/${pending.id}`;
    await openWhatsAppLink(page, locale, pending.id, "new_request");
    await expect(page).toHaveURL(new URL(offer, baseURL).href);
    await expect(page.getByTestId("trade-room-summary")).toContainText("009925");
    const response = await page.request.get(`/api/alpha-exchange/trade-room/${pending.id}`);
    expect(response.status()).toBe(200);
    expect((await response.json()).request).toMatchObject({ id: pending.id, status: "pending" });
    await expect(page.getByTestId("trade-chat-composer")).toHaveCount(0);
  });
}
