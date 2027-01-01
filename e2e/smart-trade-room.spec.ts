import { test, expect, type Page } from "@playwright/test";
import { randomBytes, scryptSync } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createE2eSellerApprovalVerification } from "./support/seller-verification";
import { clickConfirmedTradeAction } from "./support/action-dialog";
import type { PurchaseRequestStatus } from "../src/types/alpha-exchange";

const password = "Synthetic-TradeRoom-Only-2026!";
const headers = { "x-alpha-test-support": "enabled" };
const tradeId = "smart-room-fixture";
const evidenceDir = process.env.SMART_TRADE_EVIDENCE_DIR;
const phase = process.env.SMART_TRADE_BASELINE === "1" ? "before" : "after";
type Method = "Bank Transfer" | "Cardless ATM Withdrawal" | "Face-to-Face (Meet in Person)";
type Role = "buyer" | "seller" | "owner";
type Locale = "en" | "ar" | "he";

function roomUrl(locale: Locale) {
  return `/${locale === "he" ? "en" : locale}/trade-room/${tradeId}${locale === "he" ? "?roomLanguage=he" : ""}`;
}

async function loginAs(page: Page, role: Role) {
  await page.goto("about:blank");
  const login = await page.request.post("/api/auth/login", {
    headers: { "x-forwarded-for": `2001:db8:${randomBytes(12).toString("hex").match(/.{4}/g)!.join(":")}` },
    data: { email: `smart-${role}@example.test`, password, rememberMe: false },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
}

async function currentStatus(page: Page) {
  const response = await page.request.get(`/api/alpha-exchange/trade-room/${tradeId}`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).request.status;
}

async function submitSyntheticBankReceipt(page: Page) {
  const primary = page.getByTestId("trade-primary-action").getByRole("button").first();
  await clickConfirmedTradeAction(page, primary, [/Revealing bank details/i]);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
  await page.getByLabel("Choose payment receipt", { exact: true }).setInputFiles({
    name: "synthetic-live-receipt.png", mimeType: "image/png", buffer: png,
  });
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.poll(() => currentStatus(page)).toBe("payment_sent");
}

async function expectBeforePrimaryAction(page: Page, selector: string) {
  expect(await page.locator(selector).evaluate(element => {
    const primary = document.querySelector('[data-testid="trade-primary-action"]');
    return Boolean(primary && (element.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), "The information needed for this action must precede its confirmation button").toBe(true);
}

async function updateFixture(page: Page, update: (db: Record<string, unknown>) => void) {
  expect(await (await page.request.get("/__usdt-offline-health")).json()).toMatchObject({ isolated: true, externalNetworkBlocked: true });
  const response = await page.request.get("/api/testing/alpha-exchange-state", { headers });
  const db = await response.json();
  update(db);
  expect((await page.request.put("/api/testing/alpha-exchange-state", { headers, data: db })).ok()).toBeTruthy();
}

async function seed(page: Page, method: Method, status: PurchaseRequestStatus, role: Role) {
  const health = await page.request.get("/__usdt-offline-health");
  expect(await health.json()).toMatchObject({ isolated: true, externalNetworkBlocked: true });
  const response = await page.request.get("/api/testing/alpha-exchange-state", { headers });
  expect(response.ok()).toBeTruthy();
  const db = await response.json();
  const now = new Date().toISOString();
  const salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  const bank = {
    id: "smart-room-bank", sellerId: "smart-seller", accountHolderName: "Synthetic Seller",
    bankName: "Bank Leumi", branchNumber: "123", accountNumber: "00012345", accountLast4: "2345",
    isDefault: true, createdAt: now, updatedAt: now,
  };
  db.users = (["buyer", "seller", "owner"] as const).map(kind => ({
    id: `smart-${kind}`, fullName: `Synthetic ${kind}`, email: `smart-${kind}@example.test`, passwordHash,
    role: kind === "seller" ? "approved_seller" : kind,
    roles: kind === "seller" ? ["approved_seller"] : kind === "owner" ? ["owner", "admin"] : ["buyer"],
    sellerStatus: kind === "seller" ? "approved_seller" : "buyer",
    ...(kind === "seller" ? { sellerApprovalVerification: createE2eSellerApprovalVerification(now), sellerBankAccounts: [bank] } : {}),
    emailVerified: true, emailVerifiedAt: now, verifiedPhone: `+97250000000${kind === "seller" ? "1" : kind === "buyer" ? "2" : "3"}`,
    phoneVerifiedAt: now, whatsappNumber: `+97250000000${kind === "seller" ? "1" : kind === "buyer" ? "2" : "3"}`,
    onlineStatus: "online", availabilityStatus: "available",
    buyerVerificationStatus: "verified", buyerFirstName: "Synthetic", buyerLastName: kind, buyerDisplayName: `Synthetic ${kind}`,
    onboardingSelection: "buyer", onboardingCompletedAt: now, isProfileHidden: false,
    preferredNetworks: ["TRC20"], preferredPaymentMethods: [method], languages: ["English"],
    profilePhotoUrl: "", bio: "", country: "Israel", createdAt: now, updatedAt: now,
    notificationPreferences: { inApp: true, email: false, sms: false },
  }));
  db.marketplaceListings = [{
    id: "smart-listing", sellerId: "smart-seller", sellerDisplayName: "Synthetic Seller",
    originalAmount: "1500", availableAmount: "1500", price: "3.30", currency: "ILS", network: "TRC20",
    paymentMethod: method, paymentMethods: [method], minimumTrade: "200", maximumTrade: "1500",
    status: status === "pending" ? "active" : "in_trade", approvalStatus: "approved",
    sellerBankAccountId: bank.id, bankAccountId: bank.id, bankName: bank.bankName,
    activeTradeRequestId: status === "pending" ? undefined : tradeId,
    createdAt: now, updatedAt: now, expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    sellerDescription: "Synthetic offline listing", photos: [], responseTime: "5 min",
  }];
  const cash = method === "Cardless ATM Withdrawal";
  db.purchaseRequests = [{
    id: tradeId, tradeId: "trade-smart-fixture", displayNumber: 90001, listingId: "smart-listing",
    buyerId: "smart-buyer", sellerId: "smart-seller", buyerName: "Synthetic Buyer",
    usdtAmount: cash ? "300.030003" : "300", fiatAmount: cash ? "1000.00" : "999.90",
    pricePerUsdt: "3.30", listingPriceAtRequest: "3.30", priceMode: "listing_price",
    currency: "ILS", network: "TRC20", paymentMethod: method,
    feePolicyVersion: "buyer_seller_1pct_v1", commissionCalculationVersion: "usdt_6dp_v2",
    sellerBankAccountId: bank.id, sellerBankAccountSnapshot: bank, bankName: bank.bankName,
    buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
    buyerSafetyAcknowledged: true, sellerSafetyAcknowledged: true,
    status, timeline: [], messages: [], createdAt: now, updatedAt: now,
    ...(status !== "pending" ? { tradeCreatedAt: now } : {}),
  }];
  for (const key of ["authSessions", "disputes", "commissionRecords", "tradeMessages", "tradeEvidenceFiles", "notifications", "auditLogs", "activityLog", "sellerReviews"]) db[key] = [];
  const saved = await page.request.put("/api/testing/alpha-exchange-state", { headers, data: db });
  expect(saved.ok()).toBeTruthy();
  const login = await page.request.post("/api/auth/login", {
    headers: { "x-forwarded-for": `2001:db8:${randomBytes(12).toString("hex").match(/.{4}/g)!.join(":")}` },
    data: { email: `smart-${role}@example.test`, password, rememberMe: false },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
}

test.beforeEach(async ({ context }) => {
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? route.continue() : route.abort("blockedbyclient");
  });
});

const screenshots: ReadonlyArray<{ role: Role; method: Method; status: PurchaseRequestStatus; locale: Locale; width: number; height: number }> = [
  { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "en", width: 390, height: 844 },
  { role: "seller", method: "Cardless ATM Withdrawal", status: "pending", locale: "ar", width: 390, height: 844 },
  { role: "seller", method: "Face-to-Face (Meet in Person)", status: "funds_received", locale: "en", width: 1440, height: 1000 },
  ...(phase === "after" ? [
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "he", width: 320, height: 844 },
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "ar", width: 320, height: 844 },
    { role: "seller", method: "Cardless ATM Withdrawal", status: "pending", locale: "he", width: 390, height: 844 },
    { role: "seller", method: "Face-to-Face (Meet in Person)", status: "funds_received", locale: "he", width: 1440, height: 1000 },
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "en", width: 1366, height: 768 },
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "en", width: 1024, height: 768 },
    { role: "seller", method: "Bank Transfer", status: "funds_received", locale: "ar", width: 1366, height: 768 },
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "ar", width: 414, height: 896 },
    { role: "buyer", method: "Bank Transfer", status: "accepted", locale: "en", width: 844, height: 390 },
  ] as const : []),
];
for (const scenario of screenshots) {
  test(`${phase}: ${scenario.locale} ${scenario.role} ${scenario.method} ${scenario.width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
    await seed(page, scenario.method, scenario.status, scenario.role);
    await page.goto(roomUrl(scenario.locale));
    await expect(page.getByTestId("trade-room-summary")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const action = page.getByTestId("trade-primary-action").getByRole("button").first();
    await expect(action).toBeVisible();
    await expect(action).toBeEnabled();
    const scroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
    const bounds = await action.boundingBox();
    await action.click({ trial: true });
    await page.evaluate(position => window.scrollTo(position.x, position.y), scroll);
    const metrics = {
      phase, ...scenario,
      hitTargetVerified: true,
      primaryAction: await action.innerText(),
      primaryTop: bounds?.y, primaryBottom: bounds ? bounds.y + bounds.height : null,
      primaryInViewport: Boolean(bounds && bounds.y >= 0 && bounds.y + bounds.height <= scenario.height),
      horizontalOverflow: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      paymentInstructionsPanels: await page.getByTestId("smart-payment-instructions").count(),
      contextualHelpControls: await page.getByTestId("smart-trade-help").count(),
    };
    expect(metrics.horizontalOverflow).toBe(false);
    if (phase === "after") {
      if (scenario.height >= 768) expect(metrics.primaryInViewport, "The next action should be visible without scrolling").toBe(true);
      expect(metrics.paymentInstructionsPanels).toBe(1);
      expect(metrics.contextualHelpControls).toBe(1);
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(await action.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
      await expect(page.locator(".alpha-trade-room")).toHaveAttribute("dir", scenario.locale === "en" ? "ltr" : "rtl");
      await expect(page.getByRole("complementary", { name: "Mentorship announcement" })).toHaveCount(0);
      await expect(page.locator("footer")).toHaveCount(0);
      const chat = page.locator("#chat");
      const chatBounds = await chat.boundingBox();
      const composer = page.getByTestId("trade-chat-composer");
      if (scenario.status === "pending") {
        await expect(composer).toHaveCount(0);
      } else {
        await expect(composer).toBeVisible();
        expect(await composer.evaluate(element => Number.parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
      }
      if (scenario.width >= 1024) {
        const composerBounds = await composer.boundingBox();
        const sendBounds = await page.getByTestId("trade-chat-send").boundingBox();
        expect(chatBounds?.y, "Chat starts beside the current action").toBeLessThan(scenario.height / 2);
        expect(composerBounds && composerBounds.y + composerBounds.height, "Chat composer fits the laptop screen").toBeLessThanOrEqual(scenario.height);
        expect(sendBounds && sendBounds.y + sendBounds.height, "Send remains reachable without scrolling the page").toBeLessThanOrEqual(scenario.height);
        expect(sendBounds?.height).toBeGreaterThanOrEqual(44);
        await expect(composer).toBeInViewport({ ratio: 1 });
        if (scenario.locale === "en") {
          await chat.getByRole("button", { name: "Current step", exact: true }).click();
          await expect(page.locator("#action-required")).toBeFocused();
        }
      } else {
        const evidenceFollowsChat = await page.locator("#evidence").evaluate(element => {
          const chat = document.querySelector("#chat");
          return Boolean(chat && (chat.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
        });
        expect(evidenceFollowsChat, "Chat comes before secondary evidence on small screens").toBe(true);
      }
    }
    const name = `${phase}-${scenario.locale}-${scenario.role}-${scenario.width}`;
    const screenshot = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("measured-layout", { body: JSON.stringify(metrics, null, 2), contentType: "application/json" });
    if (evidenceDir) {
      await mkdir(evidenceDir, { recursive: true });
      await page.screenshot({ path: path.join(evidenceDir, `${name}.png`), fullPage: true });
      await page.screenshot({ path: path.join(evidenceDir, `${name}-viewport.png`) });
      await writeFile(path.join(evidenceDir, `${name}.json`), JSON.stringify(metrics, null, 2));
    }
  });
}

test.describe("touchscreen room navigation", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  test("both trade partners are visible in the phone header before opening details", async ({ page }) => {
    await seed(page, "Bank Transfer", "accepted", "buyer");
    const financialMutations: string[] = [];
    page.on("request", request => {
      if (["POST", "PATCH", "DELETE"].includes(request.method()) && request.url().includes("/api/alpha-exchange/purchase-requests/")) {
        financialMutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
    });
    await page.goto(roomUrl("en"));
    const response = await page.request.get(`/api/alpha-exchange/trade-room/${tradeId}`);
    const room = await response.json();
    const summary = page.getByTestId("trade-room-summary");
    await expect(summary.getByTestId("trade-room-participants")).toBeVisible();
    await expect(summary.getByTestId("trade-participant-seller")).toContainText(room.counterpart.sellerName);
    await expect(summary.getByTestId("trade-participant-buyer")).toContainText(room.counterpart.buyerName);
    await expect(summary.getByTestId("trade-participant-buyer")).toHaveAttribute("data-own", "true");
    await expect(summary.getByTestId("trade-participant-seller")).not.toContainText("Your account");
    await expect(summary.getByTestId("trade-details")).not.toHaveAttribute("open", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(summary.getByTestId("trade-room-participants")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    const navigation = page.getByTestId("trade-room-mobile-navigation");
    await expect(navigation).toBeInViewport();
    for (const label of ["Current step", "Chat"]) {
      const bounds = await navigation.getByRole("button", { name: label, exact: true }).boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
    }
    await navigation.getByRole("button", { name: "Chat", exact: true }).click();
    await expect(page.locator("#chat")).toBeFocused();
    await navigation.getByRole("button", { name: "Current step", exact: true }).click();
    await expect(page.locator("#action-required")).toBeFocused();
    const primary = page.getByTestId("trade-primary-action").getByRole("button").first();
    await expect(primary).toBeInViewport();
    expect(await primary.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return Boolean(hit && element.contains(hit));
    }), "The fixed phone navigation must not cover the next action").toBe(true);
    expect(financialMutations).toEqual([]);
  });

  test("chat draft survives current-step navigation and phone rotation", async ({ page }) => {
    await seed(page, "Bank Transfer", "accepted", "buyer");
    await page.goto(roomUrl("en"));
    const chatShortcut = page.getByTestId("trade-room-summary").getByRole("button", { name: "Chat", exact: true });
    await chatShortcut.click();
    await expect(page.locator("#chat")).toBeFocused();
    const composer = page.getByTestId("trade-chat-composer");
    await composer.fill("This is an unsent demo message.");
    const step = page.getByTestId("trade-room-mobile-navigation").getByRole("button", { name: "Current step", exact: true });
    await expect(step).toHaveAttribute("aria-controls", "action-required");
    await expect(step).toBeInViewport({ ratio: 1 });
    await step.tap();
    await expect(page.locator("#action-required")).toBeFocused();
    await chatShortcut.click();
    await expect(composer).toHaveValue("This is an unsent demo message.");
    await page.setViewportSize({ width: 844, height: 390 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await composer.scrollIntoViewIfNeeded();
    await expect(composer).toBeInViewport();
    await expect(composer).toHaveValue("This is an unsent demo message.");
    await expect(page.locator("#chat")).toHaveCount(1);
    await expect(page.getByTestId("trade-chat-send")).toBeEnabled();
  });
});

test.describe("smart experience workflows", () => {
  test.skip(phase === "before", "Before captures use the original interface only.");

  for (const editing of [false, true]) {
    test(editing
      ? "live buyer receipt updates the seller step without stealing an unsent chat draft"
      : "live buyer receipt guides seller to review, then reveals wallet beside the next action", async ({ page, browser, baseURL }) => {
      await seed(page, "Bank Transfer", "accepted", "buyer");
      await page.goto(roomUrl("en"));
      const sellerContext = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await sellerContext.route("**/*", route => {
        const url = new URL(route.request().url());
        return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? route.continue() : route.abort("blockedbyclient");
      });
      try {
        const seller = await sellerContext.newPage();
        await loginAs(seller, "seller");
        await seller.goto(`${roomUrl("en")}#chat`);
        await expect(seller.getByTestId("trade-room-summary")).toContainText("Connected");
        await expect(seller.locator("#chat")).toBeFocused();
        const composer = seller.getByTestId("trade-chat-composer");
        if (editing) await composer.fill("I am checking the bank now. This message is not sent yet.");
        await expect(seller.getByTestId("trade-current-wallet")).toHaveCount(0);

        await submitSyntheticBankReceipt(page);
        const activeReceipt = seller.getByTestId("trade-current-receipt");
        const canonicalResponse = await seller.request.get(`/api/alpha-exchange/trade-room/${tradeId}`);
        expect(canonicalResponse.ok()).toBeTruthy();
        const canonicalRoom = await canonicalResponse.json();
        expect(canonicalRoom.request.buyerEvidence?.id).toBeTruthy();
        await expect(activeReceipt).toContainText(canonicalRoom.request.buyerEvidence.fileName);
        await expect(activeReceipt).not.toContainText("synthetic-live-receipt.png");
        await expectBeforePrimaryAction(seller, '[data-testid="trade-current-receipt"]');
        await expect(seller.getByTestId("trade-current-wallet")).toHaveCount(0);
        await expect(seller.getByRole("button", { name: "Confirm Money Received", exact: true })).toBeEnabled();
        expect(await currentStatus(seller)).toBe("payment_sent");
        if (editing) {
          await expect(composer).toBeFocused();
          await expect(composer).toHaveValue("I am checking the bank now. This message is not sent yet.");
        } else {
          await expect(seller.locator("#action-required")).toBeFocused();
          await expect(activeReceipt).toBeInViewport();
          await clickConfirmedTradeAction(seller, seller.getByRole("button", { name: "Confirm Money Received", exact: true }));
          await expect.poll(() => currentStatus(seller)).toBe("funds_received");
          const wallet = seller.getByTestId("trade-current-wallet");
          await expect(wallet).toContainText("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
          await expect(wallet).toContainText("TRC20");
          await expect(wallet).toBeInViewport();
          await expectBeforePrimaryAction(seller, '[data-testid="trade-current-wallet"]');
          await expect(seller.getByTestId("trade-primary-action").getByRole("button").first()).toBeEnabled();
          await expect(seller.getByTestId("trade-current-receipt")).toHaveCount(0);
        }
      } finally {
        await sellerContext.close();
      }
    });
  }

  test("Hebrew bank workflow: private copy, paid consent, seller receipt, completion and exact receipt", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (value: string) => { Reflect.set(window, "__smartFixtureCopied", value); },
      } });
    });
    // Observe actual server-received bytes, including native WebKit beacons
    // whose protocol-level request.postDataJSON() is null despite valid delivery.
    const resetAnalytics = await page.request.post("/__usdt-offline-analytics", { headers });
    expect(resetAnalytics.ok()).toBeTruthy();
    expect(await resetAnalytics.json()).toMatchObject({ kind: "alpha-usdt-offline-analytics-v1", enabled: true });
    const receivedAnalytics = async () => {
      const response = await page.request.get("/__usdt-offline-analytics", { headers });
      expect(response.ok()).toBeTruthy();
      const capture = await response.json();
      expect(capture).toMatchObject({ kind: "alpha-usdt-offline-analytics-v1", enabled: true, dropped: 0, problems: 0 });
      return capture.records as Array<{ body: string; bodyBytes: number; capturedBytes: number; truncated: boolean;
        ended: boolean; aborted: boolean; finished: boolean; status: number | null }>;
    };
    await seed(page, "Bank Transfer", "accepted", "buyer");
    await page.goto(roomUrl("he"));
    await clickConfirmedTradeAction(page, page.getByTestId("trade-primary-action").getByRole("button").first(), [/נועלת/]);
    await page.getByRole("button", { name: "העתקה: מספר חשבון", exact: true }).click();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "__smartFixtureCopied"))).toBe("00012345");
    await page.getByTestId("trade-details").locator("summary").first().click();
    await expect(page.getByRole("button", { name: "ביטול העסקה", exact: true })).toBeDisabled();
    await page.getByTestId("trade-details").locator("summary").first().click();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
    const [picker] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "העלאת אסמכתה וסימון התשלום כנשלח", exact: true }).click(),
    ]);
    expect(await picker.element().getAttribute("aria-label")).toBe("בחירת אסמכתת תשלום");
    await picker.setFiles({ name: "synthetic-receipt.png", mimeType: "image/png", buffer: png });
    const consent = page.getByRole("dialog");
    await expect(consent.getByRole("heading")).toContainText(/שילמתי בפועל .*ILS 999\.90/);
    expect(await currentStatus(page)).toBe("accepted");
    await consent.getByRole("button", { name: "אישור", exact: true }).click();
    await expect.poll(() => currentStatus(page)).toBe("payment_sent");
    await expect(page.locator("#status-banner").getByRole("status")).toContainText("המוכר");
    await expect(page.locator("#status-banner")).toContainText("אל תשלמו שוב");
    await expect(page.getByTestId("trade-primary-action")).toHaveCount(0);

    await loginAs(page, "seller");
    await page.goto(roomUrl("he"));
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "אישור קבלת התשלום", exact: true }), [/אין לאשר תשלום חסר/]);
    await expect.poll(() => currentStatus(page)).toBe("funds_received");
    await page.getByTestId("trade-primary-action").getByRole("button").first().click();
    await expect.poll(() => currentStatus(page)).toBe("usdt_release_pending");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "סימון USDT כנשלח", exact: true }), [/אינו מבצע העברה/]);
    await expect.poll(() => currentStatus(page)).toBe("usdt_sent");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "סימון העסקה כהושלמה", exact: true }), [/ההשלמה סופית/]);
    await expect.poll(() => currentStatus(page)).toBe("review_open");
    await expect(page.locator("#trade-receipt")).toContainText("999.90");
    await page.getByText("שיחה שמורה", { exact: true }).click();
    await expect(page.locator("#completed-trade-history")).toContainText("סך התשלום ל־Alpha");
    const receipt = await page.request.get(`/api/alpha-exchange/purchase-requests/${tradeId}/receipt?format=html&locale=he`);
    expect(await receipt.text()).toContain('lang="he" dir="rtl"');
    await expect.poll(async () => (await receivedAnalytics()).some(record => record.ended && record.finished
      && JSON.parse(record.body)?.event === "trade_completed")).toBe(true);
    const received = await receivedAnalytics();
    const events: Record<string, unknown>[] = received.map(record => {
      expect(record).toMatchObject({ truncated: false, ended: true, aborted: false, finished: true, status: 200 });
      expect(record.bodyBytes).toBeGreaterThan(0);
      expect(record.capturedBytes).toBe(record.bodyBytes);
      expect(Buffer.byteLength(record.body)).toBe(record.bodyBytes);
      expect(record.body).not.toMatch(/smart-room-fixture|00012345|999\.90|synthetic-receipt|TQn9Y2/);
      const event = JSON.parse(record.body);
      expect(event).toEqual({ version: 1, event: expect.any(String),
        role: expect.stringMatching(/^(buyer|seller|observer)$/), status: expect.any(String),
        method: "bank", locale: "he", viewport: "compact", elapsed: expect.any(String),
        ...(Object.hasOwn(event, "action") ? { action: expect.any(String) } : {}) });
      return event;
    });
    expect(events.some(event => event.event === "trade_completed")).toBe(true);
    expect(events.some(event => event.event === "payment_confirmation_attempted")).toBe(true);
    expect(events.some(event => event.event === "seller_confirmation_attempted")).toBe(true);
    expect(events.some(event => event.event === "trade_abandoned" && event.action === "departure")).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(/smart-room-fixture|00012345|999\.90|synthetic-receipt|TQn9Y2/);
    if (evidenceDir) await writeFile(path.join(evidenceDir, "after-he-bank-analytics.json"), JSON.stringify(events, null, 2));
    expect((await page.request.delete("/__usdt-offline-analytics", { headers })).ok()).toBeTruthy();
  });

  test("Cardless ATM: validation, protected code, actual-cash attestation and sequential completion", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, "Cardless ATM Withdrawal", "accepted", "buyer");
    await page.goto(roomUrl("he"));
    await expectBeforePrimaryAction(page, "#cardless-withdrawal-details");
    const submit = page.getByRole("button", { name: "שליחה ואישור של פרטי המשיכה", exact: true });
    await submit.click();
    await expect(page.getByTestId("trade-action-feedback").getByRole("alert")).toContainText("מלאו תחילה");
    await page.getByLabel("1. קוד משיכה", { exact: true }).fill("482913");
    await page.getByLabel("2. מספר תעודת זהות", { exact: true }).fill("012345678");
    await clickConfirmedTradeAction(page, submit, [/ביטול רגיל ננעל/]);
    await expect.poll(() => currentStatus(page)).toBe("payment_sent");
    await expect(page.getByTestId("protected-withdrawal-details").first()).not.toContainText("482913");
    await page.reload();
    expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("482913");
    await loginAs(page, "seller");
    await page.goto(roomUrl("he"));
    const currentWithdrawal = page.getByTestId("trade-current-withdrawal");
    await expect(currentWithdrawal).toBeVisible();
    await expectBeforePrimaryAction(page, '[data-testid="trade-current-withdrawal"]');
    await expect(page.getByTestId("trade-current-wallet")).toHaveCount(0);
    const protectedDetails = currentWithdrawal.getByTestId("protected-withdrawal-details");
    await expect(protectedDetails).not.toContainText("482913");
    await protectedDetails.getByRole("button").click();
    await expect(protectedDetails).toContainText("482913");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "אספתי את המזומן מהכספומט", exact: true }), [/קיבלתי את מלוא/]);
    await expect.poll(() => currentStatus(page)).toBe("funds_received");
    await expect(currentWithdrawal).toHaveCount(0);
    await expect(page.getByTestId("trade-current-wallet")).toBeVisible();
    await expectBeforePrimaryAction(page, '[data-testid="trade-current-wallet"]');
    await expect(page.locator(".alpha-trade-room")).not.toContainText("482913");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "אישור שליחת USDT", exact: true }), [/מלוא USDT/]);
    await expect.poll(() => currentStatus(page)).toBe("usdt_sent");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "סימון העסקה כהושלמה", exact: true }));
    await expect.poll(() => currentStatus(page)).toBe("review_open");
  });

  test("Face-to-Face: intended location/Waze flow and seller-only fast completion", async ({ page }) => {
    await seed(page, "Face-to-Face (Meet in Person)", "accepted", "seller");
    await page.goto(roomUrl("he"));
    await page.getByRole("button", { name: "שיתוף מיקום המפגש", exact: true }).click();
    await page.getByText("חלופה: הזנת קואורדינטות למפגש", { exact: true }).click();
    await page.getByLabel("קו רוחב", { exact: true }).fill("32.123456");
    await page.getByLabel("קו אורך", { exact: true }).fill("35.123456");
    await page.getByRole("button", { name: "תצוגה מקדימה של נקודת המפגש", exact: true }).click();
    await expect(page.getByText("תצוגה מקדימה בלבד — טרם נשלח", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "אישור ושליחת המיקום", exact: true }).click();
    const waze = page.getByTestId("trade-chat-messages").getByRole("link", { name: "פתיחה ב־Waze", exact: true });
    await expect(page.locator('[data-trade-message-id^="optimistic-msg-"]')).toHaveCount(0);
    await expect(waze).toHaveAttribute("href", /https:\/\/(?:www\.)?waze\.com\/.*32\.123456.*35\.123456/);
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "קיבלתי את המזומן", exact: true }), [/קיבלתי את מלוא/]);
    await expect.poll(() => currentStatus(page)).toBe("funds_received");
    await expect(page.getByTestId("trade-current-wallet")).toContainText("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
    await clickConfirmedTradeAction(page, page.getByRole("button", { name: "סימון העסקה כהושלמה", exact: true }));
    await expect.poll(() => currentStatus(page)).toBe("review_open");
  });

  test("Hebrew counter-offer recalculates explicitly and requires buyer acceptance", async ({ page }) => {
    await seed(page, "Bank Transfer", "pending", "seller");
    await updateFixture(page, db => {
      const trades = db.purchaseRequests as Array<Record<string, unknown>>;
      Object.assign(trades[0], { priceMode: "buyer_offer", pricePerUsdt: "3.20", fiatAmount: "969.60" });
    });
    await page.goto(roomUrl("he"));
    await page.getByRole("button", { name: "הגשת הצעה נגדית", exact: true }).click();
    await page.getByLabel("מחיר ההצעה הנגדית בש״ח לכל USDT", { exact: true }).fill("3.25");
    await expect(page.getByTestId("trade-adjustment-preview")).toContainText("984.75");
    await page.getByRole("button", { name: "שליחת הצעה נגדית", exact: true }).click();
    await expect(page.getByTestId("inclusive-payment-total")).toContainText("ממתין לאישור הקונה");
    await loginAs(page, "buyer");
    await page.goto(roomUrl("he"));
    await page.getByRole("button", { name: "אישור התנאים האלה", exact: true }).click();
    await expect.poll(() => currentStatus(page)).toBe("accepted");
    await expect(page.getByTestId("inclusive-payment-total")).toContainText("984.75");
  });

  test("offline, refresh, RTL keyboard guide and privacy opt-out do not replay actions", async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await context.addInitScript(() => Object.defineProperty(navigator, "globalPrivacyControl", { configurable: true, value: true }));
    const mutations: string[] = [], telemetry: string[] = [];
    page.on("request", request => {
      if (request.method() === "PATCH" && request.url().includes("/purchase-requests/")) mutations.push(request.url());
      if (request.url().endsWith("/api/analytics/trade-room")) telemetry.push(request.url());
    });
    await seed(page, "Cardless ATM Withdrawal", "pending", "seller");
    await page.goto(roomUrl("he"));
    const accept = page.getByRole("button", { name: "אישור העסקה", exact: true });
    await expect(accept).toBeEnabled();
    await context.setOffline(true);
    await expect(accept).toBeDisabled();
    await expect(page.locator("#status-banner")).toContainText("אין חיבור לרשת");
    await context.setOffline(false);
    await expect(accept).toBeEnabled();
    await page.getByTestId("trade-help-details").locator("summary").first().click();
    await page.getByRole("button", { name: "עסקה ראשונה כאן? התחילו את המדריך הקצר" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "1. בדקו את הסכום המוסכם" })).toBeFocused();
    await page.getByRole("button", { name: "סיום", exact: true }).click();
    await accept.click();
    await expect(page.getByRole("dialog")).toContainText("לאחר האישור, המתינו");
    await expect(page.getByRole("dialog")).toContainText("הם יופיעו מיד");
    await expect(page.getByRole("dialog")).toContainText("אשרו קבלה רק לאחר משיכת מלוא המזומן");
    await expect(page.getByRole("dialog")).not.toContainText("After accepting");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(accept).toBeFocused();
    await page.reload();
    await expect(page.locator(".alpha-trade-room")).toHaveAttribute("lang", "he");
    await page.getByTestId("trade-help-details").locator("summary").first().click();
    await expect(page.getByRole("button", { name: "הצגת המדריך הקצר שוב" })).toBeVisible();
    expect(mutations).toEqual([]);
    expect(telemetry).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });

  test("open dispute disables progression and retains helpful support without payment instructions", async ({ page }) => {
    await seed(page, "Bank Transfer", "payment_sent", "seller");
    await updateFixture(page, db => {
      db.disputes = [{ id: "synthetic-dispute", purchaseRequestId: tradeId, tradeId, buyerId: "smart-buyer",
        sellerId: "smart-seller", openedByUserId: "smart-buyer", reason: "Synthetic disputed payment",
        status: "open", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }];
    });
    await page.goto(roomUrl("en"));
    await expect(page.getByRole("button", { name: "Confirm Money Received", exact: true })).toBeDisabled();
    await page.getByTestId("trade-help-details").locator("summary").first().click();
    await page.getByTestId("smart-payment-instructions").locator("summary").click();
    await expect(page.getByTestId("smart-payment-instructions")).toContainText("Do not send further payment");
    await expect(page.getByRole("textbox", { name: "Trade message", exact: true })).toBeEnabled();
  });

  test("disputed bank evidence stays recorded without advancing payment or releasing USDT", async ({ page }) => {
    await seed(page, "Bank Transfer", "usdt_release_pending", "buyer");
    const dispute = await page.request.post("/api/alpha-exchange/disputes", {
      data: { purchaseRequestId: tradeId, reason: "Synthetic offline disputed delivery" },
    });
    expect(dispute.ok(), await dispute.text()).toBeTruthy();
    await loginAs(page, "seller");
    const blocked = await page.request.patch(`/api/alpha-exchange/purchase-requests/${tradeId}`, {
      data: { status: "usdt_sent" },
    });
    expect(blocked.status()).toBe(409);
    const contentBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const data = { side: "seller", fileName: "synthetic-dispute.png", mimeType: "image/png", sizeBytes: Buffer.from(contentBase64, "base64").length, contentBase64 };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const upload = await page.request.post(`/api/alpha-exchange/purchase-requests/${tradeId}/evidence`, { data });
      expect(upload.ok(), await upload.text()).toBeTruthy();
      expect(await upload.json()).toMatchObject({
        request: { status: "usdt_release_pending" },
        metrics: { autoAdvancedToPaymentSent: false, autoAdvancedToUsdtSent: false },
      });
    }
    const canonical = await page.request.get(`/api/alpha-exchange/trade-room/${tradeId}`);
    expect(await canonical.json()).toMatchObject({ request: { status: "usdt_release_pending" }, hasOpenDispute: true });
    await page.goto(roomUrl("en"));
    await expect(page.getByTestId("trade-primary-action").getByRole("button").first()).toBeDisabled();
    await page.reload();
    await expect.poll(() => currentStatus(page)).toBe("usdt_release_pending");
    await expect(page.getByRole("textbox", { name: "Trade message", exact: true })).toBeEnabled();
  });

  test("nonparticipant owner uses Hebrew management controls rather than buyer payment controls", async ({ page }) => {
    await seed(page, "Bank Transfer", "accepted", "owner");
    await page.goto(roomUrl("he"));
    await expect(page.getByRole("heading", { name: "תצוגת צוות הפלטפורמה", exact: true })).toBeVisible();
    await expect(page.getByTestId("trade-primary-action")).toHaveCount(0);
    await page.getByRole("link", { name: "פתיחת כלי הניהול המורשים", exact: true }).click();
    await expect(page.getByRole("heading", { name: "פעולות הבעלים", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "סימון כהושלם", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "סיבה", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "אישור הפעולה", exact: true })).toBeDisabled();
  });
});

test("owner corrects a completed sale and both participants see the audited result", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, "Face-to-Face (Meet in Person)", "usdt_sent", "seller");
  await updateFixture(page, snapshot => {
    const db = snapshot as unknown as import("../src/types/alpha-exchange").AlphaExchangeDb;
    const offer = db.marketplaceListings.find(listing => listing.id === "smart-listing")!;
    Object.assign(offer, { originalAmount: "25000", availableAmount: "25000", maximumTrade: "25000", price: "3.49" });
    Object.assign(db.purchaseRequests.find(request => request.id === tradeId)!, {
      usdtAmount: "10000", fiatAmount: "35249.00", pricePerUsdt: "3.49", listingPriceAtRequest: "3.49", fundsReceivedAt: new Date().toISOString(), usdtSentAt: new Date().toISOString(),
    });
  });
  const completed = await page.request.patch(`/api/alpha-exchange/purchase-requests/${tradeId}`, {
    data: { action: "complete_face_to_face", safetyAcknowledged: true },
  });
  expect(completed.ok(), await completed.text()).toBe(true);
  await loginAs(page, "owner");
  await page.goto(`${roomUrl("en")}?view=history`);
  await page.getByRole("button", { name: "Correct completed trade" }).click();
  await page.getByRole("textbox", { name: "USDT sold" }).fill("5390");
  const ownerReason = "Synthetic owner audit detail for confirmed partial sale";
  await page.getByRole("textbox", { name: "Reason for the audit log" }).fill(ownerReason);
  const endpoint = `/api/alpha-exchange/admin/trades/${tradeId}/correction`;
  const previewEvent = page.waitForResponse(r => r.url().endsWith(endpoint));
  await page.getByRole("button", { name: "Preview correction" }).click();
  const response = await previewEvent;
  expect(response.ok(), await response.text()).toBe(true);
  await expect(page.getByRole("row", { name: /Listing balance/ })).toContainText("19,610.00 USDT");
  const savedEvent = page.waitForResponse(r => r.url().endsWith(endpoint));
  await page.getByRole("button", { name: "Confirm correction" }).click();
  const saved = await savedEvent;
  expect(saved.ok(), await saved.text()).toBe(true);
  const result = await saved.json();
  expect(result.preview.after).toMatchObject({ usdtAmount: "5390", fiatAmount: "18999.21", commissionUsdt: "107.8" });
  await expect(page.getByText("Correction saved in the audit history.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.reload();
  await page.getByText("View correction details", { exact: true }).click();
  await expect(page.locator("#history-audit")).toContainText(ownerReason);

  for (const role of ["buyer", "seller"] as const) {
    await loginAs(page, role);
    await page.goto(roomUrl(role === "buyer" ? "ar" : "en"));
    await expect(page.locator("#trade-receipt")).toBeVisible();
    await expect(page.locator("#trade-receipt")).toContainText("5,390");
    await expect(page.locator("#trade-receipt")).toContainText("18,999.21");
    await expect(page.getByRole("button", { name: /Correct completed trade|تصحيح الصفقة المكتملة/ })).toHaveCount(0);
    const canonical = await page.request.get(`/api/alpha-exchange/trade-room/${tradeId}`);
    const data = await canonical.json();
    expect(data.request.completionReceipt).toMatchObject({ usdtAmount: "5390", sellerFeeUsdt: "53.9", buyerFeeUsdt: "53.9", totalPlatformFeeUsdt: "107.8" });
    expect(JSON.stringify(data)).not.toContain(ownerReason);
    const denied = await page.request.post(endpoint, { headers: { origin: new URL(page.url()).origin }, data: saved.request().postDataJSON() });
    expect(denied.status()).toBe(403);
  }
  const fixture = await (await page.request.get("/api/testing/alpha-exchange-state", { headers })).json();
  const audits = (fixture.auditLogs as Array<{ newValue?: { kind?: string }; reason?: string }>).filter(a => a.newValue?.kind === "completed_trade_correction_v1");
  expect(audits).toHaveLength(1);
  expect(audits[0].reason).toBe(ownerReason);
});
