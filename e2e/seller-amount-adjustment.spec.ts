import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { E2E_BASE_URL } from "./support/base-url";
import { createE2eSellerApprovalVerification } from "./support/seller-verification";
import { createHardNavigationErrorAudit, unblockedAccountDestinationFeed, type DestinationFeed } from "./support/hard-navigation-errors";
import { clickConfirmedTradeAction } from "./support/action-dialog";

const headers = { "x-alpha-test-support": "enabled" };
const methods = ["Bank Transfer", "Face-to-Face (Meet in Person)", "Cardless ATM Withdrawal"];
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

async function establishAuditOrigin(page: Page) {
  const response = await page.goto(new URL("/__usdt-offline-health", E2E_BASE_URL).href);
  if (!response) throw new Error("The isolated audit origin did not return a document");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ isolated: true, externalNetworkBlocked: true });
  expect(new URL(page.url()).origin).toBe(new URL(E2E_BASE_URL).origin);
}

function tradeRoomDestinationFeeds(requestId: string, listingId: string, sellerId: string, buyerId: string, perspective: "seller" | "buyer"): DestinationFeed[] {
  const tradeFeed: DestinationFeed = {
    url: new URL(`/api/alpha-exchange/trade-room/${encodeURIComponent(requestId)}`, E2E_BASE_URL).href,
    label: "the same canonical trade and participants",
    validateBody: (body: unknown) => {
      if (!body || typeof body !== "object" || Array.isArray(body)) return false;
      const snapshot = body as Record<string, unknown>;
      const value = snapshot.request;
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const trade = value as Record<string, unknown>;
      return snapshot.error === undefined && typeof snapshot.hasOpenDispute === "boolean" && Array.isArray(snapshot.messages)
        && trade.id === requestId && trade.listingId === listingId && trade.sellerId === sellerId && trade.buyerId === buyerId
        && typeof trade.status === "string" && typeof trade.currency === "string" && typeof trade.paymentMethod === "string"
        && [trade.usdtAmount, trade.fiatAmount, trade.pricePerUsdt].every(amount =>
          typeof amount === "string" && /^\d+(?:\.\d+)?$/.test(amount) && Number.isFinite(Number(amount)) && Number(amount) > 0);
    },
  };
  const counterpartyId = perspective === "seller" ? buyerId : sellerId;
  return [tradeFeed, unblockedAccountDestinationFeed(new URL(`/api/alpha-exchange/user-blocks/${encodeURIComponent(counterpartyId)}`, E2E_BASE_URL).href)];
}

async function openTradeDetails(page: Page) {
  const details = page.getByTestId("trade-details");
  await expect(details).toBeVisible();
  if (await details.getAttribute("open") === null) await details.locator(":scope > summary").click();
  await expect(details).toHaveJSProperty("open", true);
}

async function readDb(api: APIRequestContext) {
  const response = await api.get("/api/testing/alpha-exchange-state", { headers });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

async function fixture(api: APIRequestContext, method: string) {
  const db = await readDb(api);
  const now = new Date().toISOString();
  const id = `amount-qa-${randomUUID()}`;
  const sellerId = `${id}-seller`, buyerId = `${id}-buyer`, listingId = `${id}-listing`;
  const password = randomBytes(18).toString("base64url");
  const salt = randomBytes(16).toString("hex");
  const passwordHash = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  const users = [sellerId, buyerId].map((userId, index) => ({
    id: userId, fullName: index ? "Demo Buyer" : "Demo Seller", email: `${userId}@example.test`, passwordHash,
    role: index ? "buyer" : "approved_seller", roles: [index ? "buyer" : "approved_seller"], sellerStatus: index ? "buyer" : "approved_seller",
    sellerApprovalVerification: index ? undefined : createE2eSellerApprovalVerification(now),
    availabilityStatus: "available", onlineStatus: "online", preferredNetworks: ["TRC20"], preferredPaymentMethods: methods,
    whatsappNumber: index ? "+972500000101" : "+972500000100", verifiedPhone: index ? "+972500000101" : "+972500000100", phoneVerifiedAt: now,
    emailVerified: true, emailVerifiedAt: now, buyerVerificationStatus: "verified", buyerFirstName: "Demo", buyerLastName: "Buyer",
    buyerDisplayName: "Demo Buyer", onboardingSelection: index ? "buyer" : "seller", onboardingCompletedAt: now,
    country: "Israel", languages: ["English"], preferredLocale: "en", createdAt: now, updatedAt: now,
    notificationPreferences: { inApp: true, email: false, sms: false },
  }));
  db.users.push(...users);
  db.marketplaceListings.push({ id: listingId, sellerId, sellerDisplayName: "Demo Seller", originalAmount: "1500", availableAmount: "1500", price: "3.20", currency: "ILS", network: "TRC20", paymentMethods: [method], paymentMethod: method, minimumTrade: "200", maximumTrade: "1500", status: "active", approvalStatus: "approved", createdAt: now, updatedAt: now });
  db.purchaseRequests.push({ id, tradeId: `${id}-trade`, listingId, sellerId, buyerId, buyerName: "Demo Buyer", usdtAmount: method === methods[2] ? "618.811881" : "600", fiatAmount: method === methods[2] ? "2000.00" : "1939.20", pricePerUsdt: "3.20", listingPriceAtRequest: "3.20", feePolicyVersion: "buyer_seller_1pct_v1", currency: "ILS", network: "TRC20", paymentMethod: method, sellerBankAccountId: method === methods[0] ? "demo-bank-account" : undefined, sellerBankAccountSnapshot: method === methods[0] ? { accountHolderName: "Demo Seller", bankName: "Bank Leumi", branchNumber: "123", accountNumber: "12345678", accountLast4: "5678" } : undefined, bankName: method === methods[2] ? "Bank Leumi" : undefined, buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", status: "pending", sellerSafetyAcknowledged: true, priceMode: "listing_price", createdAt: now, updatedAt: now, timeline: [], messages: [] });
  const saved = await api.put("/api/testing/alpha-exchange-state", { headers, data: db });
  expect(saved.ok()).toBeTruthy();
  return { id, sellerId, buyerId, listingId, password };
}

async function login(api: APIRequestContext, id: string, password: string) {
  const response = await api.post("/api/auth/login", { headers: { "x-forwarded-for": "198.51.100.30" }, data: { email: `${id}@example.test`, password, rememberMe: true } });
  expect(response.ok(), await response.text()).toBeTruthy();
}

for (const method of methods) {
  test(`seller adjustment through approval and settlement: ${method}`, { tag: "@offline-trade" }, async ({ browser, request, browserName }, info) => {
    test.setTimeout(150_000);
    const f = await fixture(request, method);
    const sellerFeeds = tradeRoomDestinationFeeds(f.id, f.listingId, f.sellerId, f.buyerId, "seller");
    const buyerFeeds = tradeRoomDestinationFeeds(f.id, f.listingId, f.sellerId, f.buyerId, "buyer");
    const seller = await browser.newContext({ baseURL: E2E_BASE_URL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const buyer = await browser.newContext({ baseURL: E2E_BASE_URL, viewport: { width: 390, height: 844 } });
    const errorAudit = createHardNavigationErrorAudit(browserName);
    try {
      await login(seller.request, f.sellerId, f.password);
      await login(buyer.request, f.buyerId, f.password);
      const sellerPage = await seller.newPage(), buyerPage = await buyer.newPage();
      seller.setDefaultTimeout(15_000); buyer.setDefaultTimeout(15_000);
      seller.setDefaultNavigationTimeout(20_000); buyer.setDefaultNavigationTimeout(20_000);
      for (const page of [sellerPage, buyerPage]) {
        errorAudit.observe(page);
        await page.addInitScript(() => { window.confirm = () => false; });
        await establishAuditOrigin(page);
      }
      const path = `/en/trade-room/${f.id}`;
      await errorAudit.navigate(sellerPage, () => sellerPage.goto(path), sellerFeeds);
      const adjust = sellerPage.getByRole("button", { name: "Adjust Amount", exact: true });
      await expect(adjust).toBeEnabled();
      await expect(adjust).toBeInViewport();
      await expect(adjust).toHaveAttribute("aria-expanded", "false");
      await expect(sellerPage.locator("#trade-amount-editor")).toHaveCount(0);
      // The primary acceptance action is displayed first; optional corrections remain in the same current-step card.
      expect(await sellerPage.getByTestId("trade-amount-action").evaluate(el => {
        const step = document.getElementById("action-required");
        const status = document.getElementById("status-banner");
        const primary = document.querySelector('[data-testid="trade-primary-action"]');
        return {
          inCurrentStep: Boolean(step?.contains(el)),
          statusBeforePrimary: Boolean(status && primary && (status.compareDocumentPosition(primary) & Node.DOCUMENT_POSITION_FOLLOWING)),
          primaryBeforeAmount: Boolean(primary && (primary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)),
        };
      })).toEqual({ inCurrentStep: true, statusBeforePrimary: true, primaryBeforeAmount: true });
      if (method === methods[1]) {
        for (const [locale, width] of [["en", 390], ["ar", 390], ["en", 1440]] as const) {
          // Resize the destination document; resizing the old locale just before
          // unloading it can start native link prefetches during its teardown.
          await errorAudit.navigate(sellerPage, () => sellerPage.goto(`/${locale}/trade-room/${f.id}`), sellerFeeds);
          await sellerPage.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await expect(sellerPage.getByRole("button", { name: locale === "ar" ? "تعديل المبلغ" : "Adjust Amount", exact: true })).toBeInViewport();
          expect(await sellerPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
          await sellerPage.screenshot({ path: info.outputPath(`adjust-location-${locale}-${width}.png`) });
        }
        await sellerPage.setViewportSize({ width: 390, height: 844 });
        await errorAudit.navigate(sellerPage, () => sellerPage.goto(path), sellerFeeds);
      }
      await errorAudit.navigate(buyerPage, () => buyerPage.goto(path), buyerFeeds);
      // Check the initial layout before clicking an action farther down the page.
      // Seller acceptance alone must not close the amount correction window.
      await clickConfirmedTradeAction(sellerPage, sellerPage.getByRole("button", { name: "Accept Trade", exact: true }), method === methods[1] ? [undefined, /safe public place/i] : [undefined]);
      await expect.poll(async () => {
        const accepted = await readDb(request);
        return accepted.purchaseRequests.find((r: { id: string }) => r.id === f.id)?.status;
      }).toBe("accepted");
      await openTradeDetails(sellerPage);
      await expect(adjust).toBeEnabled();
      // Both participants keep the room open; proposals and accepted totals must sync without a reload.
      // First increase, then reduce: both directions share the two-turn limit.
      // Keyboard focus and bottom-aligned scrolling must leave the entire action tappable.
      await adjust.evaluate(el => el.scrollIntoView({ block: "end", behavior: "instant" }));
      await expect.poll(() => adjust.evaluate(el => {
        const nav = document.querySelector('[data-testid="trade-room-mobile-navigation"]');
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return Boolean(nav && rect.bottom <= nav.getBoundingClientRect().top && el.contains(target));
      })).toBe(true);
      await adjust.click();
      await sellerPage.getByLabel(method === methods[2] ? "New withdrawal amount (ILS)" : "Correct USDT amount", {exact:true}).fill(method === methods[2] ? "3000" : "1500");
      await sellerPage.getByRole("button", {name:"Propose corrected amount", exact:true}).click();
      await expect(sellerPage.getByRole("button", {name:"Withdraw proposal", exact:true})).toBeVisible();
      await expect(buyerPage.getByRole("button", {name:"Accept these terms", exact:true})).toBeVisible({ timeout: 20_000 });
      await buyerPage.getByRole("button", {name:"Accept these terms", exact:true}).click();
      await expect(adjust).toBeEnabled();
      await expect(sellerPage.getByTestId("trade-adjustment-count")).toContainText("1 / 2");
      await adjust.click();
      await expect(adjust).toHaveAttribute("aria-expanded", "true");
      await expect(sellerPage.locator("#trade-amount-editor")).toBeVisible();
      await sellerPage.getByLabel(method === methods[2] ? "New withdrawal amount (ILS)" : "Correct USDT amount", { exact: true }).fill(method === methods[2] ? "700" : "200");
      const newAmount = method === methods[2] ? "216.584158" : "200";
      await expect(sellerPage.getByTestId("trade-adjustment-preview")).toContainText(method === methods[2] ? `${newAmount} USDT` : `${newAmount}.00 USDT`);
      if (method === methods[1]) await sellerPage.screenshot({ path: info.outputPath("adjust-600-to-200.png") });
      await sellerPage.getByRole("button", { name: "Propose corrected amount", exact: true }).click();
      await expect(sellerPage.getByRole("button", { name: "Withdraw proposal", exact: true })).toBeVisible();
      await expect(buyerPage.getByRole("button", { name: "Accept these terms", exact: true })).toBeVisible({ timeout: 20_000 });
      await buyerPage.getByRole("button", { name: "Accept these terms", exact: true }).click();
      await expect(sellerPage.getByTestId("trade-room-summary")).toContainText(newAmount, { timeout: 20_000 });
      await expect(buyerPage.getByTestId("trade-room-summary")).toContainText(newAmount);
      const newTotal = method === methods[2] ? "700.00" : "646.40";
      await expect(sellerPage.getByTestId("trade-room-summary")).toContainText(newTotal);
      await expect(buyerPage.getByTestId("trade-room-summary")).toContainText(newTotal);
      // Focused rooms omit the public market footer and active-trade header.
      // Prove this document with its canonical room and counterparty feeds,
      // then retain the exact authenticated seller-header state check.
      const approvedSellerFeed: DestinationFeed = {
        url: new URL("/api/alpha-exchange/seller/active-trades", E2E_BASE_URL).href,
        label: "same seller and approved corrected trade",
        validateBody: (body: unknown) => {
          const snapshot = body as { actorId?: unknown; trades?: unknown[]; error?: unknown } | null;
          if (snapshot?.actorId !== f.sellerId || snapshot.error !== undefined
            || !Array.isArray(snapshot.trades) || snapshot.trades.length !== 1) return false;
          const trade = snapshot.trades[0] as Record<string, unknown> | null;
          return trade !== null && typeof trade === "object" && !Array.isArray(trade)
            && trade.id === f.id && trade.status === "accepted" && trade.perspective === "seller"
            && trade.usdtAmount === newAmount && trade.fiatAmount === newTotal
            && trade.currency === "ILS" && trade.paymentMethod === method;
        },
      };
      await errorAudit.navigate(sellerPage, () => sellerPage.reload(), sellerFeeds);
      await openTradeDetails(sellerPage);
      const approvedSellerState = await seller.request.get(approvedSellerFeed.url);
      expect(approvedSellerState.status()).toBe(200);
      expect(approvedSellerFeed.validateBody(await approvedSellerState.json())).toBe(true);
      await expect(sellerPage.getByTestId("trade-room-summary")).toContainText(newAmount);
      await expect(adjust).toBeDisabled();
      await expect(sellerPage.getByTestId("trade-adjustment-count")).toContainText("2/2");
      const limitState = await readDb(request);
      const limited = limitState.purchaseRequests.find((r:{id:string}) => r.id === f.id);
      expect(limited.amountAdjustmentCount).toBe(2);
      for (const action of ["propose_amount", "propose_ils_amount", "counter_offer", "recalculate_cardless_amount"]) {
        const denied = await seller.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, {data:{action,value:"900",ilsAmount:"900",amountAdjustmentCount:0,expectedUpdatedAt:limited.updatedAt}});
        expect(denied.ok()).toBe(false);
      }
      await expect(sellerPage.getByRole("button", { name: "Adjust Amount", exact: true })).toBeDisabled();
      // This is the two-proposal cap, not the irreversible payment boundary.
      await expect(sellerPage.getByTestId("trade-amount-locked")).toHaveCount(0);
      await errorAudit.navigate(buyerPage, () => buyerPage.reload(), buyerFeeds);
      const before = await readDb(request);
      const locked = before.purchaseRequests.find((r: {id: string}) => r.id === f.id);
      for (const action of ["propose_amount", "propose_ils_amount", "recalculate_cardless_amount"]) {
        const denied = await seller.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, {data:{action,value:"900",ilsAmount:"900",expectedUpdatedAt:locked.updatedAt}});
        expect(denied.ok()).toBe(false);
      }
      const duplicateApproval = await buyer.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, {data:{action:"accept_amount",proposalId:locked.termsProposal.id}});
      expect(duplicateApproval.ok()).toBe(true);
      expect(before.marketplaceListings.find((l: {id: string}) => l.id === f.listingId).availableAmount).toBe("1500");
      expect(before.commissionRecords.filter((c: {purchaseRequestId: string}) => c.purchaseRequestId === f.id)).toHaveLength(0);
      if (method === methods[0]) {
        await clickConfirmedTradeAction(buyerPage, buyerPage.getByRole("button", { name: "Show payment details", exact: true }));
        await buyerPage.getByLabel("Choose payment receipt", { exact: true }).setInputFiles({ name: "payment.png", mimeType: "image/png", buffer: png });
        await buyerPage.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
      } else if (method === methods[2]) {
        await buyerPage.locator("#cardless-withdrawal-code").fill("923814");
        await buyerPage.locator("#cardless-verification-value").fill("123456789");
        await buyerPage.getByLabel("3. Cash amount of this withdrawal code (ILS)", { exact: true }).fill("700");
        await clickConfirmedTradeAction(buyerPage, buyerPage.getByRole("button", { name: "Send & Confirm Withdrawal Details", exact: true }));
      } else await clickConfirmedTradeAction(buyerPage, buyerPage.getByRole("button", { name: "I Handed Over the Cash", exact: true }));
      await expect(sellerPage.getByRole("button", { name: "Adjust Amount", exact: true })).toBeDisabled();
      await expect(sellerPage.getByTestId("trade-amount-locked")).toBeVisible();
      const staleApproval = await buyer.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, {data:{action:"accept_amount",proposalId:locked.termsProposal.id}});
      expect(staleApproval.ok()).toBe(false);
      if (method === methods[1]) {
        // Either participant may confirm face-to-face cash receipt. The buyer's
        // confirmation already advances both rooms; it must not need repeating.
        await expect(buyerPage.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
        await expect(sellerPage.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "60");
        await expect(sellerPage.getByRole("button", { name: "I Received the Cash", exact: true })).toHaveCount(0);
        const cashState = await readDb(request);
        expect(cashState.purchaseRequests.find((r: { id: string }) => r.id === f.id)).toMatchObject({
          status: "funds_received", usdtAmount: newAmount, fiatAmount: newTotal,
        });
      } else {
        await clickConfirmedTradeAction(sellerPage, sellerPage.getByRole("button", { name: method === methods[0] ? "Confirm Money Received" : "I Collected the ATM Cash", exact: true }));
      }
      await expect.poll(async () => {
        const collected = await readDb(request);
        return collected.purchaseRequests.find((r: { id: string }) => r.id === f.id)?.status;
      }).toBe("funds_received");
      for (const page of [buyerPage, sellerPage]) {
        await openTradeDetails(page);
        const cancel = page.getByRole("button", { name: "Cancel Trade", exact: true });
        await expect(cancel).toBeVisible();
        await expect(cancel).toBeDisabled();
        await expect(page.getByTestId("trade-cancel-action")).toContainText("Cancellation is locked");
        const denied = await page.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, { data: { status: "cancelled" } });
        expect(denied.ok()).toBe(false);
      }
      await expect(adjust).toBeDisabled();
      if (method === methods[0]) {
        await sellerPage.getByRole("button", { name: "Start the sending step", exact: true }).click();
        await sellerPage.getByLabel("Choose USDT release proof", { exact: true }).setInputFiles({ name: "release.png", mimeType: "image/png", buffer: png });
        await clickConfirmedTradeAction(sellerPage, sellerPage.getByRole("button", { name: "Upload Seller Evidence", exact: true }));
      } else if (method === methods[2]) await clickConfirmedTradeAction(sellerPage, sellerPage.getByRole("button", { name: "Confirm USDT Sent", exact: true }));
      await clickConfirmedTradeAction(sellerPage, sellerPage.getByRole("button", { name: "Mark Trade as Completed", exact: true }));
      await expect(sellerPage.getByRole("heading", { name: "Trade Completed Successfully", exact: true })).toBeVisible({ timeout: 20_000 });
      const repeat = await seller.request.patch(`/api/alpha-exchange/purchase-requests/${f.id}`, { data: { action: "complete_trade", usdtSentConfirmed: true } });
      expect(repeat.ok(), await repeat.text()).toBeTruthy();
      const after = await readDb(request);
      expect(after.marketplaceListings.find((l: {id: string}) => l.id === f.listingId).availableAmount).toBe(method === methods[2] ? "1283.415842" : "1300");
      expect(after.commissionRecords.filter((c: {purchaseRequestId: string}) => c.purchaseRequestId === f.id)).toEqual([expect.objectContaining({ commissionAmount: method === methods[2] ? 4.34 : 4, sellerFeeAmount: method === methods[2] ? 2.17 : 2, buyerFeeCollectedAmount: method === methods[2] ? 2.17 : 2, grossAmount: method === methods[2] ? 700 : 646.4 })]);
      expect(errorAudit.errors).toEqual([]);
    } finally {
      try { await info.attach("browser-error-audit", { body: JSON.stringify(errorAudit.report(), null, 2), contentType: "application/json" }); }
      finally { await buyer.close(); await seller.close(); }
    }
  });
}
