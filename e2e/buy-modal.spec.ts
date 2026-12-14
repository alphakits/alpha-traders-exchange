import { test, expect, request, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { cleanupBuyerFixture, resolveBuyerFixture, type BuyerFixture } from "./support/buyer-fixture";
import { E2E_BASE_URL } from "./support/base-url";
import { createE2eSellerApprovalVerification } from "./support/seller-verification";

const TEST_SUPPORT_HEADERS = { "x-alpha-test-support": "enabled" };

let buyerFixture: BuyerFixture | undefined;
let originalBuyerRecord: Record<string, unknown> | null = null;
const sellerId = `seller-e2e-${randomUUID()}`;
const listingId = `listing-e2e-${randomUUID()}`;
const sellerBankAccountId = `bank-${sellerId}`;
const sellerPrivateEmail = "e2e-modal-seller-private@example.test";

async function readRuntimeDb(request: APIRequestContext) {
  const response = await request.get("/api/testing/alpha-exchange-state", { headers: TEST_SUPPORT_HEADERS });
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as Record<string, unknown>;
}

async function writeRuntimeDb(request: APIRequestContext, db: Record<string, unknown>) {
  const response = await request.put("/api/testing/alpha-exchange-state", { headers: TEST_SUPPORT_HEADERS, data: db });
  expect(response.ok()).toBeTruthy();
}

async function seedSellerAndListing(request: APIRequestContext) {
  await cleanupModalFixtureState(request);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  const db = await readRuntimeDb(request);
  const users = Array.isArray(db.users) ? db.users : [];
  db.users = [
    ...users,
    {
      id: sellerId,
      fullName: "E2E Modal Seller",
      email: sellerPrivateEmail,
      passwordHash: "unused",
      role: "approved_seller",
      roles: ["approved_seller"],
      sellerStatus: "approved_seller",
      sellerApprovalVerification: createE2eSellerApprovalVerification(now),
      whatsappNumber: "+972500000055",
      preferredNetworks: ["TRC20"],
      preferredPaymentMethods: ["Bank Transfer"],
      profilePhotoUrl: "",
      languages: ["English"],
      bio: "E2E seller",
      country: "Israel",
      createdAt: now,
      updatedAt: now,
      emailVerified: true,
      emailVerifiedAt: now,
      verifiedPhone: "+972500000055",
      phoneVerifiedAt: now,
      onlineStatus: "online",
      availabilityStatus: "available",
      isProfileHidden: false,
      sellerBankAccounts: [{
        id: sellerBankAccountId,
        sellerId,
        accountHolderName: "E2E Modal Seller",
        bankName: "Bank Hapoalim",
        branchNumber: "123",
        accountNumber: "9000000055",
        accountLast4: "0055",
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      }],
    },
  ];
  const listings = Array.isArray(db.marketplaceListings) ? db.marketplaceListings : [];
  db.marketplaceListings = [
    ...listings,
    {
      id: listingId,
      sellerId,
      sellerDisplayName: "E2E Modal Seller",
      photos: [],
      originalAmount: "1000",
      availableAmount: "1000",
      price: "3.60",
      currency: "ILS",
      network: "TRC20",
      paymentMethod: "Bank Transfer",
      paymentMethods: ["Bank Transfer"],
      bankAccountId: sellerBankAccountId,
      bankName: "Bank Hapoalim",
      minimumTrade: "200",
      maximumTrade: "1000",
      expiresAt,
      sellerDescription: "E2E listing for direct Buy modal test.",
      responseTime: "5 min",
      status: "active",
      approvalStatus: "approved",
      createdAt: now,
      updatedAt: now,
    },
  ];
  await writeRuntimeDb(request, db);
}

async function makeBuyerEmailVerifiedWithoutPhone(request: APIRequestContext) {
  const db = await readRuntimeDb(request);
  const users = Array.isArray(db.users) ? db.users : [];
  const buyerIndex = users.findIndex((entry) => {
    if (!entry || typeof entry !== "object") return false;
    return String((entry as Record<string, unknown>).email ?? "").toLowerCase() === buyerFixture?.email.toLowerCase();
  });
  if (buyerIndex === -1) throw new Error("Buyer fixture missing from the seeded runtime.");
  const buyer = users[buyerIndex] as Record<string, unknown>;
  if (!originalBuyerRecord) originalBuyerRecord = { ...buyer };
  const {
    verifiedPhone: _verifiedPhone,
    phoneVerifiedAt: _phoneVerifiedAt,
    ...emailOnlyBuyer
  } = buyer;
  users[buyerIndex] = {
    ...emailOnlyBuyer,
    // Match the persisted registration shape for a user who chooses not to
    // provide a phone number: the field is an empty string, not absent.
    whatsappNumber: "",
    emailVerified: true,
    emailVerifiedAt: String(buyer.emailVerifiedAt ?? new Date().toISOString()),
    buyerVerificationStatus: "not_started",
  };
  db.users = users;
  await writeRuntimeDb(request, db);
}

async function restoreBuyerPhoneFixture(request: APIRequestContext) {
  if (!buyerFixture || !originalBuyerRecord) return;
  const db = await readRuntimeDb(request);
  const users = Array.isArray(db.users) ? db.users : [];
  db.users = users.map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const record = entry as Record<string, unknown>;
    return String(record.email ?? "").toLowerCase() === buyerFixture!.email.toLowerCase()
      ? originalBuyerRecord
      : entry;
  });
  await writeRuntimeDb(request, db);
}

function containsModalFixtureReference(value: unknown, identifiers: Set<string>): boolean {
  if (typeof value === "string") return identifiers.has(value);
  if (Array.isArray(value)) return value.some((entry) => containsModalFixtureReference(entry, identifiers));
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>)
      .some((entry) => containsModalFixtureReference(entry, identifiers));
  }
  return false;
}

async function cleanupModalFixtureState(request: APIRequestContext) {
  const db = await readRuntimeDb(request);
  const identifiers = new Set([sellerId, listingId]);
  for (const [key, value] of Object.entries(db)) {
    if (!Array.isArray(value)) continue;
    db[key] = value.filter((entry) => !containsModalFixtureReference(entry, identifiers));
  }
  await writeRuntimeDb(request, db);
}

async function login(page: Page, email: string, password: string) {
  const response = await page.request.post("/api/auth/login", { headers: { "x-forwarded-for": "198.51.100.11" }, data: { email, password, rememberMe: true } });
  expect(response.ok()).toBeTruthy();
}

test.beforeAll(async () => {
  buyerFixture = await resolveBuyerFixture(
    (process.env.E2E_BUYER_EMAIL ?? "").toLowerCase(),
    process.env.E2E_BUYER_PASSWORD ?? "",
  );
});

test.afterAll(async () => {
  const context = await request.newContext({ baseURL: E2E_BASE_URL });
  await cleanupModalFixtureState(context);
  await restoreBuyerPhoneFixture(context);
  await context.dispose();
  await cleanupBuyerFixture(buyerFixture);
});

test.describe("Direct Buy USDT modal", () => {
  test.beforeEach(async ({ page }) => {
    await seedSellerAndListing(page.request);
    await restoreBuyerPhoneFixture(page.request);
    await login(page, buyerFixture!.email, buyerFixture!.password);
  });

  for (const viewer of ["buyer", "owner"] as const) {
    test(`keeps seller private histories out of the buying flow for ${viewer} on mobile`, async ({ page }) => {
      const db = await readRuntimeDb(page.request);
      const now = new Date().toISOString();
      const privateCommissionId = `private-commission-${sellerId}`;
      db.commissionRecords = [
        ...(Array.isArray(db.commissionRecords) ? db.commissionRecords : []),
        { id: privateCommissionId, sellerId, source: "admin_manual", rate: 0, grossAmount: 0,
          commissionAmount: 20, paymentStatus: "paid", paymentVerificationStatus: "verified",
          dueAt: now, createdAt: now, updatedAt: now },
      ];
      await writeRuntimeDb(page.request, db);
      if (viewer === "owner") await login(page, process.env.E2E_OWNER_EMAIL!, process.env.E2E_OWNER_PASSWORD!);
      const publicResponse = await page.request.get(`/api/alpha-exchange/sellers/${sellerId}/profile?includePrivateData=true&viewerRole=owner`);
      expect(publicResponse.status()).toBe(200);
      const publicPayload = await publicResponse.json();
      expect(publicPayload.profile.ownerTools).toBeUndefined();
      expect(publicPayload.profile.commissionPaid).toBeUndefined();
      expect(publicPayload.profile.recentActivity).toEqual([]);
      expect(JSON.stringify(publicPayload)).not.toContain(privateCommissionId);
      const privateResponse = await page.request.get(`/api/alpha-exchange/admin/sellers/${sellerId}/profile`);
      expect(privateResponse.status()).toBe(viewer === "owner" ? 200 : 403);
      if (viewer === "owner") {
        const privatePayload = await privateResponse.json();
        expect(privatePayload.profile.ownerTools.commissionHistory).toContainEqual(expect.objectContaining({ id: privateCommissionId }));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/en/usdt-exchange");
      await page.getByRole("button", { name: /Buy USDT from/i }).first().click();
      const dialog = page.getByRole("dialog", { name: "Buy USDT", exact: true });
      await expect(dialog.getByLabel(/USDT Amount/i)).toBeVisible();
      await expect(dialog.getByText(/Commission History|Recent Commission|Trade History|Recent Trades|Recent Audit|Owner Tools/)).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: /Suspend Seller|Feature Seller|Hide Seller/ })).toHaveCount(0);
    });
  }

  test("opens a purchase-first modal with the form immediately visible (desktop)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/usdt-exchange");

    const buyButton = page.getByRole("button", { name: /Buy USDT/i }).first();
    await buyButton.scrollIntoViewIfNeeded();
    await buyButton.click();

    // The modal is a direct purchase modal, not the seller profile.
    await expect(page.getByRole("heading", { name: /^Buy USDT$/ })).toBeVisible();
    // The amount field is available immediately — no profile-first scrolling.
    await expect(page.getByLabel(/USDT Amount/i)).toBeVisible();
    const purchase = page.getByRole("dialog", { name: "Buy USDT", exact: true });
    await expect(purchase.getByLabel(/WhatsApp/i)).toHaveCount(0);
    await expect(purchase.getByLabel(/Buyer notes/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Start Trade/i })).toBeVisible();
  });

  test("renders without horizontal overflow at 320px and keeps the form reachable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/en/usdt-exchange");

    const buyButton = page.getByRole("button", { name: /Buy USDT/i }).first();
    await buyButton.scrollIntoViewIfNeeded();
    await buyButton.click();

    await expect(page.getByRole("heading", { name: /^Buy USDT$/ })).toBeVisible();
    await expect(page.getByLabel(/USDT Amount/i)).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Buy USDT", exact: true }).getByLabel(/WhatsApp/i)).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  for (const [storedMinimum, effectiveMinimum, invalid] of [
    ["100", "200", "199.999999"],
    ["500", "500", "200"],
  ] as const) {
    test(`applies the ${effectiveMinimum} USDT floor on cards, direct buys and offers (stored minimum ${storedMinimum})`, async ({ page }) => {
      const initial = await readRuntimeDb(page.request);
      const listings = initial.marketplaceListings as Array<Record<string, unknown>>;
      const listing = listings.find(item => item.id === listingId)!;
      listing.minimumTrade = storedMinimum;
      const dustId = `${listingId}-below-floor`;
      listings.push({ ...listing, id: dustId, minimumTrade: "100", availableAmount: "199.999999" });
      await writeRuntimeDb(page.request, initial);

      const response = await page.request.get("/api/alpha-exchange/listings");
      expect(response.status()).toBe(200);
      const feed = (await response.json()).listings as Array<{ id: string; minimumTrade: string }>;
      expect(feed.find(item => item.id === listingId)?.minimumTrade).toBe(effectiveMinimum);
      expect(feed.some(item => item.id === dustId)).toBe(false);
      await page.goto("/en/usdt-exchange");
      const card = page.locator(`[id="listing-${listingId}"]`);
      await expect(card.locator(".listing-trade-limits > bdi")).toHaveText(`${effectiveMinimum} – 1,000 USDT`);
      await expect(page.locator(`[id="listing-${dustId}"]`)).toHaveCount(0);
      await card.getByRole("button", { name: /Buy USDT from/i }).click();
      const dialog = page.getByRole("dialog", { name: "Buy USDT", exact: true });
      const amount = dialog.locator("#buyer-usdt-amount");
      await expect(amount).toHaveValue(effectiveMinimum);
      const wallet = "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE";
      await dialog.locator("#buyer-receiving-wallet").fill(wallet);
      const submit = dialog.getByRole("button", { name: "Start Trade", exact: true });
      await expect(submit).toBeEnabled();
      await amount.fill(invalid);
      await expect(amount).toHaveAttribute("aria-invalid", "true");
      await expect(submit).toBeDisabled();
      await expect(dialog.locator("#buyer-amount-help [role=status]")).toHaveText(`The minimum trade is ${effectiveMinimum} USDT.`);
      await dialog.getByRole("button", { name: /^Use (200|500) USDT$/ }).click();
      await expect(amount).toHaveValue(effectiveMinimum);
      await expect(amount).toBeFocused();
      await expect(submit).toBeEnabled();
      await amount.fill(invalid);
      await dialog.getByRole("button", { name: "Back to listings", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(card).toBeVisible();

      const base = { listingId, buyerReceivingWalletAddress: wallet, receivingNetwork: "TRC20",
        paymentMethod: "Bank Transfer", feePolicyVersion: "buyer_seller_1pct_v1" };
      for (const terms of [{ priceMode: "listing_price" }, { priceMode: "buyer_offer", offeredPrice: "3.50" }]) {
        const denied = await page.request.post("/api/alpha-exchange/purchase-requests", {
          data: { ...base, ...terms, usdtAmount: invalid },
        });
        expect(denied.status()).toBe(400);
        expect(await denied.json()).toMatchObject({
          code: "PURCHASE_REQUEST_VALIDATION_FAILED", message: expect.stringContaining(`${effectiveMinimum} USDT`),
        });
      }
      const rejected = await readRuntimeDb(page.request);
      expect((rejected.purchaseRequests as Array<Record<string, unknown>>).filter(item => item.listingId === listingId)).toEqual([]);
      const accepted = await page.request.post("/api/alpha-exchange/purchase-requests", {
        data: { ...base, priceMode: "listing_price", usdtAmount: effectiveMinimum },
      });
      expect(accepted.ok(), await accepted.text()).toBe(true);
      expect((await accepted.json()).purchase).toMatchObject({ listingId, status: "pending", usdtAmount: effectiveMinimum });
    });
  }

  for (const [price, discount, total] of [["3.25", "0.35", "656.50"], ["3.95", "-0.35", "797.90"]]) {
  test(`submits the boundary price offer ${price} on desktop and freezes negotiated totals`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/en/usdt-exchange");

    const publicListings = await (await page.request.get("/api/alpha-exchange/listings")).json() as { listings: Array<{ id: string; sellerDisplayName: string }> };
    const listing = publicListings.listings.find(item => item.id === listingId);
    expect(listing).toBeDefined();
    const offerButton = page.getByRole("button", { name: "Make a price offer to " + listing!.sellerDisplayName, exact: true });
    await offerButton.scrollIntoViewIfNeeded();
    await offerButton.click();

    await expect(page.getByRole("heading", { name: /^Make a Price Offer$/ })).toBeVisible();
    const priceInput = page.getByLabel(/Your Price per USDT/i);
    await expect(priceInput).toHaveAttribute("min", "3.25");
    await expect(priceInput).toHaveAttribute("max", "3.95");
    await expect(priceInput).toHaveAttribute("step", "0.01");
    await priceInput.fill(price);
    await page.screenshot({ path: info.outputPath(`offer-boundary-${price}-desktop.png`) });
    await page.getByLabel(/Receiving Wallet Address/i).fill("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");

    await Promise.all([
      page.waitForURL(new RegExp(`/en/trade-room/`)),
      page.getByRole("button", { name: /^Submit Price Offer$/i }).click(),
    ]);

    const db = await readRuntimeDb(page.request);
    const requests = Array.isArray(db.purchaseRequests) ? db.purchaseRequests : [];
    const submitted = requests.find((entry) => entry && typeof entry === "object" && (entry as Record<string, unknown>).listingId === listingId) as Record<string, unknown> | undefined;
    expect(submitted).toMatchObject({
      usdtAmount: "200",
      listingPriceAtRequest: "3.60",
      pricePerUsdt: price,
      priceMode: "buyer_offer",
      priceOfferDiscount: discount,
      fiatAmount: total,
      feePolicyVersion: "buyer_seller_1pct_v1",
      status: "pending",
    });
  });

  }

  test("keeps the Arabic price-offer dialog valid and overflow-free at 320px", async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/ar/usdt-exchange");

    const offerButton = page.getByRole("button", { name: /تقديم عرض سعر/ }).first();
    await offerButton.scrollIntoViewIfNeeded();
    await offerButton.click();

    await expect(page.getByRole("heading", { name: /^قدّم عرض سعر$/ })).toBeVisible();
    const priceInput = page.getByLabel(/سعرك لكل USDT/);
    await priceInput.fill("3.24");
    await expect(priceInput).toHaveAttribute("aria-invalid", "true");
    await priceInput.fill("3.96");
    await expect(priceInput).toHaveAttribute("aria-invalid", "true");
    await priceInput.fill("3.95");
    await page.screenshot({ path: info.outputPath("offer-boundary-ar-mobile.png") });
    await expect(priceInput).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: /^إرسال عرض السعر$/ })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  for (const locale of ["en", "ar"] as const) {
    test(`calculates USDT from the ATM hundred-step code including the fee in ${locale}`, async ({ page }, info) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const initial = await readRuntimeDb(page.request);
      const listing = (initial.marketplaceListings as Array<Record<string, unknown>>).find(item => item.id === listingId)!;
      Object.assign(listing, { originalAmount: "420", availableAmount: "420", minimumTrade: "400", maximumTrade: "420", price: "3.10",
        paymentMethod: "Cardless ATM Withdrawal", paymentMethods: ["Cardless ATM Withdrawal"] });
      await writeRuntimeDb(page.request, initial);
      await page.goto(`/${locale}/usdt-exchange`);
      const publicListings = await (await page.request.get("/api/alpha-exchange/listings")).json() as { listings: Array<{ id: string; sellerDisplayName: string }> };
      const displayName = publicListings.listings.find(item => item.id === listingId)!.sellerDisplayName;
      const buy = page.getByRole("button", { name: locale === "en" ? `Buy USDT from ${displayName}` : `شراء USDT من ${displayName}`, exact: true });
      await buy.click();
      const dialog = page.getByRole("dialog");
      const cash = dialog.locator("#cardless-cash-input");
      const amount = dialog.locator("#buyer-usdt-amount");
      const submit = dialog.getByRole("button", { name: locale === "en" ? "Start Trade" : "بدء الصفقة", exact: true });
      await expect(amount).toHaveValue("400");
      await dialog.locator("#buyer-receiving-wallet").fill("TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE");
      await dialog.locator("#cardless-bank").selectOption("Bank Hapoalim");
      await dialog.locator("#cardless-withdrawal-code").fill("482913");
      await dialog.locator("#cardless-verification-kind").selectOption("date_of_birth");
      await dialog.locator("#cardless-verification-value").fill("25/08/1995");
      await cash.fill("1200");
      await expect(submit).toBeDisabled();
      const below = await page.request.post("/api/alpha-exchange/purchase-requests", { data: {
        listingId, usdtAmount: await amount.inputValue(), buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", receivingNetwork: "TRC20",
        paymentMethod: "Cardless ATM Withdrawal", bankName: "Bank Hapoalim", feePolicyVersion: "buyer_seller_1pct_v1",
        cardlessWithdrawalCode: "482913", cardlessVerificationKind: "date_of_birth", cardlessVerificationValue: "25/08/1995", cardlessIlsAmount: "1200",
      } });
      expect(below.status()).toBe(400);
      expect(await below.json()).toMatchObject({ code: "PURCHASE_REQUEST_VALIDATION_FAILED" });
      const rejected = await readRuntimeDb(page.request);
      expect((rejected.purchaseRequests as Array<Record<string, unknown>>).some(item => item.listingId === listingId)).toBe(false);
      await cash.fill("1300");
      await expect(submit).toBeEnabled();
      await expect(amount).toHaveValue("415.202811");
      const denied = await page.request.post("/api/alpha-exchange/purchase-requests", { data: {
        listingId, usdtAmount: "420", buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", receivingNetwork: "TRC20",
        paymentMethod: "Cardless ATM Withdrawal", bankName: "Bank Hapoalim", feePolicyVersion: "buyer_seller_1pct_v1",
        cardlessWithdrawalCode: "482913", cardlessVerificationKind: "date_of_birth", cardlessVerificationValue: "25/08/1995", cardlessIlsAmount: "1300",
      } });
      expect(denied.status()).toBe(400);
      expect(await denied.json()).toMatchObject({ code: "CARDLESS_PAYMENT_AMOUNT_MISMATCH", details: { requiredTotal: "1315.02" } });
      await cash.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`atm-code-calculation-${locale}.png`) });
      await cash.fill("1315");
      await expect(submit).toBeDisabled();
      await cash.fill("1400");
      await expect(submit).toBeDisabled();
      await cash.fill(locale === "ar" ? "١٣٠٠" : "1300");
      await expect(cash).toHaveValue("1,300");
      await expect(amount).toHaveValue("415.202811");
      await expect(submit).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      await Promise.all([page.waitForURL(new RegExp(`/${locale}/trade-room/`)), submit.click()]);
      const saved = await readRuntimeDb(page.request);
      expect((saved.purchaseRequests as Array<Record<string, unknown>>).find(item => item.listingId === listingId)).toMatchObject({
        usdtAmount: "415.202811", fiatAmount: "1300.00", pricePerUsdt: "3.10", feePolicyVersion: "buyer_seller_1pct_v1", status: "pending",
      });
    });
  }

  test("blocks a buyer with missing private contact before creating a trade", async ({ page }) => {
    await makeBuyerEmailVerifiedWithoutPhone(page.request);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/en/usdt-exchange");
    const listingsResponse = await page.request.get("/api/alpha-exchange/listings");
    expect(listingsResponse.ok()).toBeTruthy();
    const listingsPayload = JSON.stringify(await listingsResponse.json());
    expect(listingsPayload).not.toContain("+972500000055");
    expect(listingsPayload).not.toContain(sellerPrivateEmail);

    const contact = page.getByRole("dialog", { name: "A number to reach you when needed" });
    await expect(contact).toBeVisible();
    await expect(contact.getByLabel("Phone or WhatsApp number (required)")).toHaveAttribute("required", "");
    const denied = await page.request.post("/api/alpha-exchange/purchase-requests", {
      data: { listingId, usdtAmount: "200", buyerReceivingWalletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", paymentMethod: "Bank Transfer", feePolicyVersion: "buyer_seller_1pct_v1" },
    });
    expect(denied.status()).toBe(400);
    expect(await denied.json()).toMatchObject({ code: "PRIVATE_CONTACT_REQUIRED" });
    const db = await readRuntimeDb(page.request);
    expect((db.purchaseRequests as Array<Record<string, unknown>>).filter(item => item.listingId === listingId)).toEqual([]);
  });
});
