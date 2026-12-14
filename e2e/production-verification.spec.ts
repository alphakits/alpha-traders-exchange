import { test, expect, request as pwRequest, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID, scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import { E2E_BASE_URL } from "./support/base-url";
import { createE2eSellerApprovalVerification } from "./support/seller-verification";
import type { MarketSnapshot } from "../src/types/market";
import type { MarketChartSnapshot } from "../src/types/market-chart";
import { isFxPairUsable } from "../packages/contracts/src/usd-ils-reference";

const scrypt = promisify(scryptCb);
const H = { "x-alpha-test-support": "enabled" };
const MOBILE_WIDTHS = [320, 360, 390, 430];

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

// A whole-file diagnostic retry must not reuse the preceding worker's login
// budget. Give this serial scenario its own ordinary, verified buyer, just as
// its sellers and admin already have isolated identities.
const buyerPassword = `Pv!${randomBytes(18).toString("base64url")}`;
const sellerPassword = `Pv!${randomBytes(18).toString("base64url")}`;
const formsPassword = `Pv!${randomBytes(18).toString("base64url")}`;
const adminPassword = `Pv!${randomBytes(18).toString("base64url")}`;
const ids = {
  buyer: `pv-buyer-${randomUUID()}`,
  sellerOnline: `pv-online-${randomUUID()}`,
  sellerForms: `pv-forms-${randomUUID()}`,
  sellerRecent: `pv-recent-${randomUUID()}`,
  sellerOffline: `pv-offline-${randomUUID()}`,
  sellerUnverified: `pv-unverif-${randomUUID()}`,
  admin: `pv-admin-${randomUUID()}`,
  lUrgent: `pv-l-urgent-${randomUUID()}`,
  lNeutral: `pv-l-neutral-${randomUUID()}`,
  lHidden: `pv-l-hidden-${randomUUID()}`,
  lRecent: `pv-l-recent-${randomUUID()}`,
  lOffline: `pv-l-offline-${randomUUID()}`,
  lUnverif: `pv-l-unverif-${randomUUID()}`,
  prActive: `pv-pr-active-${randomUUID()}`,
  prDone: `pv-pr-done-${randomUUID()}`,
};
const buyer = { email: `${ids.buyer}@example.test`, password: buyerPassword };
const sellerEmail = `${ids.sellerOnline}@example.test`;
const formsEmail = `${ids.sellerForms}@example.test`;
const adminEmail = `${ids.admin}@example.test`;
const allSeededIds = Object.values(ids);
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

function mkUser(id: string, name: string, o: Record<string, unknown>) {
  const now = new Date().toISOString();
  return {
    id, fullName: name, email: `${id}@example.test`, passwordHash: "x",
    whatsappNumber: "+972500000000", role: "approved_seller", roles: ["approved_seller"],
    sellerStatus: "approved_seller", availabilityStatus: "available", onlineStatus: "offline",
    sellerApprovalVerification: createE2eSellerApprovalVerification(now),
    preferredNetworks: ["TRC20"], preferredPaymentMethods: ["Bank Transfer"], profilePhotoUrl: "",
    languages: ["English"], bio: "PV seller", country: "Israel", createdAt: now, updatedAt: now,
    emailVerified: true, emailVerifiedAt: now, verifiedPhone: "+972500000000", phoneVerifiedAt: now,
    isProfileHidden: false, sellerPrestigeRank: "bronze",
    sellerBankAccounts: [{
      id: `bank-${id}`,
      sellerId: id,
      accountHolderName: name,
      bankName: "Bank Hapoalim",
      branchNumber: "123",
      accountNumber: "9000000000",
      accountLast4: "0000",
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    }],
    ...o,
  };
}
function mkListing(id: string, sellerId: string, name: string, amount: string, expiresInMs: number) {
  const now = new Date().toISOString();
  return {
    id, sellerId, sellerDisplayName: name, photos: [], originalAmount: amount, availableAmount: amount,
    price: "3.60", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer", paymentMethods: ["Bank Transfer"],
    bankAccountId: `bank-${sellerId}`,
    bankName: "Bank Hapoalim", minimumTrade: "100", maximumTrade: amount, expiresAt: iso(expiresInMs),
    sellerDescription: "PV listing.", responseTime: "5 min", status: "active", approvalStatus: "approved",
    createdAt: now, updatedAt: now,
  };
}
function mkTrade(id: string, sellerId: string, listingId: string, status: string, completed: boolean) {
  return {
    id, sellerId, buyerId: "pv-hidden-buyer", listingId, buyerName: "Hidden Buyer", buyerWhatsapp: "x", buyerNotes: "",
    usdtAmount: "300", fiatAmount: "1080", currency: "ILS", network: "TRC20", paymentMethod: "Bank Transfer",
    timeline: [], status, ...(completed ? { completedAt: iso(-10 * 60 * 1000) } : {}),
    createdAt: iso(-30 * 60 * 1000), updatedAt: iso(-10 * 60 * 1000),
  };
}

async function provision(request: APIRequestContext) {
  const buyerHash = await hashPassword(buyerPassword);
  const sellerHash = await hashPassword(sellerPassword);
  const formsHash = await hashPassword(formsPassword);
  const adminHash = await hashPassword(adminPassword);
  const db = (await (await request.get("/api/testing/alpha-exchange-state", { headers: H })).json()) as Record<string, unknown>;
  db.users = [
    ...(Array.isArray(db.users) ? db.users : []),
    {
      id: ids.buyer, fullName: "PV Buyer", email: buyer.email, passwordHash: buyerHash,
      role: "buyer", roles: ["buyer"], sellerStatus: "buyer",
      emailVerified: true, emailVerifiedAt: iso(0),
      whatsappNumber: "+972500000097", verifiedPhone: "+972500000097", phoneVerifiedAt: iso(0),
      buyerVerificationStatus: "verified", buyerFirstName: "PV", buyerLastName: "Buyer", buyerDisplayName: "PV Buyer",
      onboardingSelection: "buyer", onboardingCompletedAt: iso(0),
      preferredNetworks: [], languages: ["English"], profilePhotoUrl: "", bio: "",
      onlineStatus: "online", availabilityStatus: "available", isFoundingSeller: false,
      createdAt: iso(0), updatedAt: iso(0),
    },
    mkUser(ids.sellerOnline, "PV Online", { onlineStatus: "online", lastActiveAt: iso(-30 * 1000), emailVerified: true, passwordHash: sellerHash }),
    mkUser(ids.sellerForms, "PV Forms", { onlineStatus: "online", lastActiveAt: iso(-30 * 1000), emailVerified: true, passwordHash: formsHash }),
    mkUser(ids.sellerRecent, "PV Recent", { onlineStatus: "offline", lastActiveAt: iso(-25 * 60 * 1000), emailVerified: true, passwordHash: sellerHash }),
    mkUser(ids.sellerOffline, "PV Offline", { onlineStatus: "offline", lastActiveAt: iso(-3 * 24 * 60 * 60 * 1000), emailVerified: true }),
    mkUser(ids.sellerUnverified, "PV Unverified", { onlineStatus: "online", lastActiveAt: iso(-30 * 1000), emailVerified: false }),
    mkUser(ids.admin, "PV Admin", { role: "admin", roles: ["admin"], sellerStatus: "buyer", lastActiveAt: iso(-60 * 1000), passwordHash: adminHash }),
  ];
  db.marketplaceListings = [
    ...(Array.isArray(db.marketplaceListings) ? db.marketplaceListings : []),
    mkListing(ids.lUrgent, ids.sellerOnline, "PV Online", "1000", 2 * 60 * 60 * 1000),
    mkListing(ids.lNeutral, ids.sellerOnline, "PV Online", "2000", 8 * 60 * 60 * 1000),
    mkListing(ids.lHidden, ids.sellerOnline, "PV Online", "3000", 48 * 60 * 60 * 1000),
    mkListing(ids.lRecent, ids.sellerRecent, "PV Recent", "500", 48 * 60 * 60 * 1000),
    mkListing(ids.lOffline, ids.sellerOffline, "PV Offline", "500", 48 * 60 * 60 * 1000),
    mkListing(ids.lUnverif, ids.sellerUnverified, "PV Unverified", "500", 48 * 60 * 60 * 1000),
  ];
  db.purchaseRequests = [
    ...(Array.isArray(db.purchaseRequests) ? db.purchaseRequests : []),
    mkTrade(ids.prActive, ids.sellerOnline, ids.lHidden, "payment_sent", false),
    mkTrade(ids.prDone, ids.sellerOnline, ids.lHidden, "completed", true),
  ];
  const put = await request.put("/api/testing/alpha-exchange-state", { headers: H, data: db });
  expect(put.ok()).toBeTruthy();
}

async function cleanup(request: APIRequestContext) {
  const db = (await (await request.get("/api/testing/alpha-exchange-state", { headers: H })).json()) as Record<string, unknown>;
  const idset = new Set(allSeededIds);
  const refs = (v: unknown): boolean => typeof v === "string" ? idset.has(v)
    : Array.isArray(v) ? v.some(refs)
    : v && typeof v === "object" ? Object.values(v as Record<string, unknown>).some(refs) : false;
  for (const [k, v] of Object.entries(db)) if (Array.isArray(v)) db[k] = v.filter((r) => !refs(r));
  const response = await request.put("/api/testing/alpha-exchange-state", { headers: H, data: db });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function login(ctx: APIRequestContext, email: string, password: string) {
  const response = await ctx.post("/api/auth/login", { headers: { "x-forwarded-for": "198.51.100.17" }, data: { email, password, rememberMe: true } });
  expect(response.ok(), `login ${email} failed (${response.status()}): ${await response.text()}`).toBeTruthy();
}
async function gotoMarketplace(page: Page) {
  await page.goto("/en/usdt-exchange");
  await page.getByRole("button", { name: /Buy USDT from/i }).first().waitFor({ state: "visible", timeout: 30000 });
}
function cardFor(page: Page, listingId: string) {
  // Marketplace identity is public AT identity, rather than the seller's
  // private name. The persisted listing ID identifies the exact card.
  return page.locator(`#listing-${listingId}`);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const ctx = await pwRequest.newContext({ baseURL: E2E_BASE_URL });
  try { await provision(ctx); } finally { await ctx.dispose(); }
});

test.afterAll(async () => {
  const ctx = await pwRequest.newContext({ baseURL: E2E_BASE_URL });
  try { await cleanup(ctx); } finally { await ctx.dispose(); }
});

// ── MOBILE ──────────────────────────────────────────────────────────────────
test.describe("Mobile", () => {
  for (const width of MOBILE_WIDTHS) {
    test(`no horizontal scroll + centered modal + reachable action @ ${width}px`, async ({ page }) => {
      await login(page.request, buyer!.email, buyer!.password);
      await page.setViewportSize({ width, height: 780 });
      await gotoMarketplace(page);
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(pageOverflow, `marketplace overflow @ ${width}`).toBeLessThanOrEqual(1);

      await page.getByRole("button", { name: /Buy USDT from/i }).first().click();
      await expect(page.getByRole("heading", { name: /^Buy USDT$/ })).toBeVisible();
      const modalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(modalOverflow, `modal overflow @ ${width}`).toBeLessThanOrEqual(1);

      const box = await page.getByRole("dialog").first().boundingBox();
      if (box) expect(Math.abs((box.x + box.width / 2) - width / 2), `modal centered @ ${width}`).toBeLessThanOrEqual(2);

      await expect(page.getByRole("button", { name: /Start Trade/i })).toBeInViewport();
      await page.keyboard.press("Escape");
    });
  }

  test("primary tap targets are >=44px", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await page.setViewportSize({ width: 390, height: 780 });
    await gotoMarketplace(page);
    const box = await page.getByRole("button", { name: /Buy USDT from/i }).first().boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  });
});

// ── MARKETPLACE PULSE ────────────────────────────────────────────────────────
test.describe("Marketplace Pulse", () => {
  const summaryMetricValue = (page: Page, label: string) =>
    page.locator("p", { hasText: label }).first().locator("xpath=following-sibling::p[1]");

  test("tiles match real reference quotes and five-minute candles with accurate feed status", async ({ page }) => {
    const seller = await pwRequest.newContext({ baseURL: E2E_BASE_URL });
    try {
      await login(seller, sellerEmail, sellerPassword);
      expect((await seller.post("/api/alpha-exchange/presence", { data: { clientId: randomUUID(), sequence: 1, active: true, activity: true } })).ok()).toBe(true);
    } finally {
      await seller.dispose();
    }
    await login(page.request, buyer!.email, buyer!.password);
    const api = await (await page.request.get("/api/alpha-exchange/marketplace-pulse")).json() as {
      sellersOnline: number; buyersOnline: number; activeTrades: number; activeListings: number;
      totalUsdtAvailable: number; completedTrades: number; lastCompletedTrade: { network: string } | null; recentActivity: unknown[];
    };
    expect(api.activeListings).toBeGreaterThanOrEqual(6);
    // An authenticated heartbeat above establishes fresh presence without
    // depending on the order of earlier cases in this sequential suite.
    expect(api.sellersOnline).toBeGreaterThanOrEqual(1);
    expect(api.activeTrades).toBeGreaterThanOrEqual(1);
    expect(api.completedTrades).toBeGreaterThanOrEqual(1);
    expect(api.lastCompletedTrade).not.toBeNull();
    expect(api.recentActivity.length).toBeGreaterThan(0);

    // Bind this rendering check to one real backend snapshot. Live refreshes
    // may legitimately change a price while the sequential tile assertions run.
    const marketResponse = await page.request.get("/api/market/center");
    expect(marketResponse.ok()).toBe(true);
    const marketPayload = await marketResponse.json() as { snapshot: MarketSnapshot };
    await page.route("**/api/market/center", route => route.fulfill({ json: marketPayload }));
    // Freeze real history responses for exact price assertions. Stream updates
    // and rollover are covered separately; a new tick must not race this check.
    await page.addInitScript(() => Object.defineProperty(window, "WebSocket", { value: undefined, configurable: true }));
    const charts = await Promise.all((["BTCUSDT", "ETHUSDT"] as const).map(async symbol => {
      const response = await page.request.get(`/api/market/chart?symbol=${symbol}`);
      expect(response.ok()).toBe(true);
      const payload = await response.json() as { chart: MarketChartSnapshot };
      expect(payload.chart.interval).toBe("5m");
      expect(payload.chart.candles.length).toBeGreaterThan(2);
      await page.route(`**/api/market/chart?symbol=${symbol}`, route => route.fulfill({ json: payload }));
      return payload.chart;
    }));
    await gotoMarketplace(page);
    const { snapshot } = marketPayload;
    expect(["live", "degraded"]).toContain(snapshot.status);
    const overview = page.locator("#market-overview");
    await expect(overview.locator("summary, details, button, a, iframe")).toHaveCount(0);
    const reference = overview.locator('[data-market-chart="USDTILS"]');
    await reference.scrollIntoViewIfNeeded();
    const fxPair = snapshot.pairs.usdtIls;
    await expect(reference.getByText(fxPair.price > 0 ? `₪${fxPair.price.toFixed(5)}` : "—", { exact: true })).toBeVisible();
    const referenceFresh = isFxPairUsable(fxPair) && !snapshot.unavailablePairs.includes("usdtIls");
    const referenceStatus = referenceFresh
      ? (fxPair.quoteStatus === "closed" ? "Market closed · last close" : "History since this page opened")
      : "Reference update delayed";
    await expect(reference.getByText(referenceStatus, { exact: true })).toBeVisible();
    for (const chart of charts) {
      const tile = overview.locator(`[data-market-chart="${chart.symbol}"]`);
      await tile.scrollIntoViewIfNeeded();
      const last = chart.candles[chart.candles.length - 1];
      const expectedPrice = `$${last.close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      await expect(tile.getByText(expectedPrice, { exact: true })).toBeVisible();
      await expect(tile.getByRole("img")).toHaveAttribute("data-candle-count", String(chart.candles.length));
      await expect(tile.getByRole("status")).toHaveText(chart.stale ? "Delayed update" : "Auto-refresh");
    }
  });

  test("pulse reflects real backend changes (delta)", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    const before = await (await page.request.get("/api/alpha-exchange/marketplace-pulse")).json() as { activeListings: number; totalUsdtAvailable: number };
    const extraId = `pv-delta-${randomUUID()}`;
    allSeededIds.push(extraId);
    const db = (await (await page.request.get("/api/testing/alpha-exchange-state", { headers: H })).json()) as Record<string, unknown>;
    (db.marketplaceListings as unknown[]).push(mkListing(extraId, ids.sellerOnline, "PV Online", "1234", 48 * 60 * 60 * 1000));
    await page.request.put("/api/testing/alpha-exchange-state", { headers: H, data: db });
    const after = await (await page.request.get("/api/alpha-exchange/marketplace-pulse")).json() as { activeListings: number; totalUsdtAvailable: number };
    expect(after.activeListings).toBe(before.activeListings + 1);
    expect(after.totalUsdtAvailable).toBe(before.totalUsdtAvailable + 1234);
  });
});

// ── SELLER CARDS ─────────────────────────────────────────────────────────────
test.describe("Seller cards", () => {
  test("presence: online green / recent / offline grey", async ({ page }) => {
    const online = await pwRequest.newContext({ baseURL: E2E_BASE_URL });
    const recent = await pwRequest.newContext({ baseURL: E2E_BASE_URL });
    try {
      // Only authenticated heartbeat rows may make someone green. Profile
      // onlineStatus/lastActiveAt fields are not presence evidence.
      await login(online, sellerEmail, sellerPassword);
      await login(recent, `${ids.sellerRecent}@example.test`, sellerPassword);
      const clientId = randomUUID();
      const active = { clientId, sequence: 1, active: true, activity: true };
      expect((await online.post("/api/alpha-exchange/presence", { data: active })).ok()).toBeTruthy();
      expect((await recent.post("/api/alpha-exchange/presence", { data: active })).ok()).toBeTruthy();
      expect((await recent.post("/api/alpha-exchange/presence", {
        data: { clientId, sequence: 2, active: false, activity: false },
      })).ok()).toBeTruthy();
      await login(page.request, buyer!.email, buyer!.password);
      const presence = await (await page.request.get("/api/alpha-exchange/presence?ids="
        + [ids.sellerOnline, ids.sellerRecent, ids.sellerOffline].join(","))).json();
      expect(presence.users[ids.sellerOnline].onlineStatus).toBe("online");
      expect(presence.users[ids.sellerRecent]).toMatchObject({ onlineStatus: "offline", lastActiveAt: expect.any(String) });
      expect(presence.users[ids.sellerOffline]).toMatchObject({ onlineStatus: "offline", lastActiveAt: null });
      await gotoMarketplace(page);
      await expect(cardFor(page, ids.lUrgent).locator(".seller-presence--online")).toBeVisible();
      await expect(cardFor(page, ids.lRecent).locator(".seller-presence--recent")).toBeVisible();
      await expect(cardFor(page, ids.lRecent).locator(".seller-presence--recent")).toContainText(/Active (just now|\d+ min ago)/);
      await expect(cardFor(page, ids.lOffline).locator(".seller-presence--idle")).toBeVisible();
    } finally {
      await online.post("/api/auth/logout");
      await recent.post("/api/auth/logout");
      await online.dispose();
      await recent.dispose();
    }
  });

  test("countdown: urgent <4h, neutral 4-12h, hidden >12h", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await gotoMarketplace(page);
    await expect(page.locator(".seller-listing-countdown--urgent").first()).toBeVisible();
    await expect(page.locator(".seller-listing-countdown--neutral").first()).toBeVisible();
    await expect(cardFor(page, ids.lOffline).locator(".seller-listing-countdown")).toHaveCount(0);
  });

  test("compact cards disclose the email badge only for verified sellers", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page.request, buyer!.email, buyer!.password);
    await gotoMarketplace(page);
    const verified = cardFor(page, ids.lUrgent);
    const unverified = cardFor(page, ids.lUnverif);
    // Phone listings are paginated; reveal both fixture cards via the public control.
    const more = page.getByRole("button", { name: "Load More Listings", exact: true });
    while ((await verified.count() === 0 || await unverified.count() === 0) && await more.isVisible()) {
      const cards = page.locator("#buyer-marketplace-listings .seller-listing-shell");
      const before = await cards.count();
      await more.click();
      await expect.poll(() => cards.count()).toBeGreaterThan(before);
    }
    await verified.getByText("Trade details", { exact: true }).click();
    await expect(verified.getByText("Verified Email")).toBeVisible();
    await unverified.getByText("Trade details", { exact: true }).click();
    await expect(unverified.getByText("Verified Email")).toHaveCount(0);
  });

  test("wide marketplace shows the desktop badges or Safari disclosure", async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await login(page.request, buyer!.email, buyer!.password);
    await gotoMarketplace(page);
    const card = cardFor(page, ids.lUrgent);
    const details = card.locator("details.compact-listing__disclosure");
    if (browserName === "webkit") {
      await expect(details).toBeVisible();
      await details.locator("summary").click();
    } else {
      await expect(details).toHaveCount(0);
      await expect(card.locator(".compact-listing__header .compact-listing__badges")).toBeVisible();
    }
    await expect(card.getByText(/Approved Seller/i).first()).toBeVisible();
  });
});

// ── FORMS ────────────────────────────────────────────────────────────────────
test.describe("Forms required treatment", () => {
  test("Buy USDT: aria-invalid toggles red->green; required asterisks present", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await gotoMarketplace(page);
    // This validation exercises editable USDT on the owned bank-transfer listing.
    const card = cardFor(page, ids.lUrgent);
    const more = page.getByRole("button", { name: "Load More Listings", exact: true });
    while (await card.count() === 0 && await more.isVisible()) {
      const cards = page.locator("#buyer-marketplace-listings .seller-listing-shell");
      const before = await cards.count();
      await more.click();
      await expect.poll(() => cards.count()).toBeGreaterThan(before);
    }
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: /Buy USDT from/i }).click();
    const amount = page.getByLabel(/USDT Amount/i);
    await expect(amount).toBeEditable();
    await amount.fill("1");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    const dialogText = await page.getByRole("dialog").first().innerText();
    const limitsMatch = dialogText.match(/Trade limits:\s*([\d,]+)\s*[–-]\s*([\d,]+)/i);
    const validAmount = limitsMatch?.[1]?.replace(/,/g, "") ?? "100";
    await amount.fill(validAmount);
    await expect(amount).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Receiving Wallet Address")).toBeVisible();
  });

  test("Create Listing: required border red when empty, green when valid, asterisk present", async ({ page }) => {
    await login(page.request, formsEmail, formsPassword);
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto("/en/usdt-exchange");
    const main = page.getByRole("main");
    const amount = main.locator("#create-available");
    await expect(amount).toBeVisible({ timeout: 30000 });
    await amount.scrollIntoViewIfNeeded();
    await expect(amount).toHaveClass(/F04438/);
    await amount.fill("5000");
    await expect(amount).toHaveClass(/emerald/);
    await expect(main.locator('label[for="create-available"]')).toContainText("*");
  });
});

// ── HEADER ───────────────────────────────────────────────────────────────────
test.describe("Header", () => {
  test("sticky on scroll (desktop)", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoMarketplace(page);
    const header = page.locator("header").first();
    expect(await header.evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
    await page.mouse.wheel(0, 1400);
    await page.waitForTimeout(200);
    expect(await header.evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
  });

  test("mobile drawer opens", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await page.setViewportSize({ width: 360, height: 780 });
    await gotoMarketplace(page);
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Menu", exact: true }).getByRole("link", { name: "Community", exact: true })).toBeVisible();
  });
});

// ── JOURNEYS ─────────────────────────────────────────────────────────────────
test.describe("Journeys", () => {
  test("guest redirected to login for marketplace", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/en/usdt-exchange");
    await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
  });

  test("buyer opens Buy modal in one tap", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await gotoMarketplace(page);
    await page.getByRole("button", { name: /Buy USDT from/i }).first().click();
    await expect(page.getByRole("heading", { name: /^Buy USDT$/ })).toBeVisible();
  });

  test("seller sees workspace with Create Listing", async ({ page }) => {
    await login(page.request, formsEmail, formsPassword);
    await page.goto("/en/usdt-exchange");
    await expect(page.getByRole("heading", { name: /Create Listing/i }).first()).toBeVisible({ timeout: 30000 });
  });

  test("owner reaches Listing Reliability panel", async ({ page }) => {
    await login(page.request, process.env.E2E_OWNER_EMAIL!, process.env.E2E_OWNER_PASSWORD!);
    await page.goto("/en/admin/alpha-exchange");
    await page.getByRole("button", { name: /Listing Reliability/ }).click();
    await expect(page.getByText("Sellers tracked")).toBeVisible({ timeout: 15000 });
  });
});

// ── PERFORMANCE ──────────────────────────────────────────────────────────────
test.describe("Performance", () => {
  test("measure render / buy modal / seller profile timings", async ({ page }) => {
    await login(page.request, buyer!.email, buyer!.password);
    await page.setViewportSize({ width: 390, height: 780 });

    const t0 = Date.now();
    await gotoMarketplace(page);
    const renderMs = Date.now() - t0;

    const t1 = Date.now();
    await page.getByRole("button", { name: /Buy USDT from/i }).first().click();
    await page.getByRole("heading", { name: /^Buy USDT$/ }).waitFor({ state: "visible" });
    const buyModalMs = Date.now() - t1;
    await page.keyboard.press("Escape");

    const t2 = Date.now();
    await page.getByRole("link", { name: /Seller Profile/i }).first().click();
    await page.waitForLoadState("domcontentloaded");
    const sellerProfileMs = Date.now() - t2;

    console.log(`PERF marketplaceRenderMs=${renderMs} buyModalMs=${buyModalMs} sellerProfileMs=${sellerProfileMs}`);
    expect(buyModalMs).toBeLessThan(6000);
  });
});
