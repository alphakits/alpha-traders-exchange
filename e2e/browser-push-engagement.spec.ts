import { devices, expect, test, type Page } from "@playwright/test";
import { createECDH } from "node:crypto";

// UI-only push evidence: login, profile rendering, service-worker registration,
// and the configuration GET use the local production app. Browser push capability,
// permission and notification persistence/reminder endpoints are mocked. This suite
// never contacts a push provider or proves delivery on an actual device.
type Role = "BUYER" | "SELLER";
type Config = {
  userId: string;
  preferences: { inApp: boolean; email: boolean; browserPush: boolean };
  emailVerified: boolean;
  browserPush: { available: boolean; publicKey: string | null };
};

test.setTimeout(60_000);

async function login(page: Page, role: Role) {
  const email = process.env[`E2E_${role}_EMAIL`];
  const password = process.env[`E2E_${role}_PASSWORD`];
  expect(email).toMatch(/@example\.test$/);
  expect(password).toBeTruthy();
  const response = await page.request.post("/api/auth/login", {
    headers: { "x-forwarded-for": "198.51.100.119" },
    data: { email, password, rememberMe: false },
  });
  expect(response.ok()).toBe(true);
  const configResponse = await page.request.get("/api/alpha-exchange/notification-engagement");
  expect(configResponse.ok()).toBe(true);
  expect(configResponse.headers()["cache-control"]).toContain("no-store");
  const config = await configResponse.json() as Config;
  expect(config.userId).toBeTruthy();
  expect(typeof config.browserPush.available).toBe("boolean");
  expect(config.browserPush.publicKey).toEqual(config.browserPush.available ? expect.any(String) : null);
  if (process.env.E2E_EXPECT_CONFIGURED_PUSH === "1") expect(config.browserPush.available).toBe(true);
  expect(Object.keys(config.browserPush).sort()).toEqual(["available", "publicKey"]);
  expect(JSON.stringify(config)).not.toMatch(/privateKey|WEB_PUSH_VAPID_PRIVATE_KEY|sessionToken|passwordHash/);
  return config;
}

async function mockPushUi(page: Page, config: Config, mode: "prompt" | "blocked" | "unsupported") {
  const registrationRequests: Record<string, unknown>[] = [];
  // Keep this UI suite runnable under the normal CI config, which intentionally
  // has no live provider credentials. The actual GET above remains unmocked.
  const browserPush = { available: true, publicKey: config.browserPush.publicKey
    ?? createECDH("prime256v1").generateKeys().toString("base64url") };
  let enabled = false;
  const session = { expired: false, unauthorizedResponses: 0 };
  // Once the real worker claims a WebKit page, its fetches can bypass Playwright
  // routing. Mock only these provider endpoints at the browser fetch boundary.
  await page.exposeFunction("__pushUiEndpoint", (path: string, method: string, body: Record<string, unknown> | null) => {
    if (path === "/api/alpha-exchange/notification-engagement") {
      if (method === "GET" && session.expired) {
        session.unauthorizedResponses++;
        return { status: 401, body: { error: "Unauthorized" } };
      }
      return { status: 200, body: method === "GET"
        ? { ...config, browserPush, preferences: { ...config.preferences, email: true, browserPush: enabled } }
        : body?.action === "snooze" ? { snoozed: true } : { show: false } };
    }
    expect(path).toBe("/api/alpha-exchange/browser-push");
    expect(method).toBe("POST");
    if (!body) throw new Error("Missing browser-push registration payload.");
    expect(body.expectedUserId).toBe(config.userId);
    registrationRequests.push(body);
    if (body.action === "subscribe") enabled = true;
    return { status: 200, body: { registered: true } };
  });
  await page.addInitScript(({ mode, publicKey }) => {
    const testWindow = window as Window & {
      __pushUiCalls?: number;
      __pushUiPermissionCalls?: number;
      __pushUiEndpoint?(path: string, method: string, body: unknown): Promise<{ status: number; body: unknown }>;
    };
    const fetchResource = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.origin !== location.origin) return fetchResource(input, init);
      if (url.pathname === "/api/alpha-exchange/notification-push-test") throw new TypeError("Push delivery is isolated in this fixture.");
      if (url.pathname !== "/api/alpha-exchange/notification-engagement" && url.pathname !== "/api/alpha-exchange/browser-push") return fetchResource(input, init);
      const request = new Request(input, init);
      request.signal.throwIfAborted();
      const body = request.method === "GET" ? null : await request.json();
      if (!testWindow.__pushUiEndpoint) throw new Error("Missing browser-push test binding.");
      const response = await testWindow.__pushUiEndpoint(url.pathname, request.method, body);
      request.signal.throwIfAborted();
      return Response.json(response.body, { status: response.status });
    };
    testWindow.__pushUiCalls = 0;
    testWindow.__pushUiPermissionCalls = 0;
    if (mode === "unsupported") {
      delete (window as unknown as Record<string, unknown>).PushManager;
      return;
    }
    // Headless Chromium may report denied despite grantPermissions, and the
    // Linux WebKit port has no PushManager. Model those provider-facing APIs
    // explicitly; retain real service-worker registration/activation below.
    let permission: NotificationPermission = mode === "blocked" ? "denied" : "default";
    class UiNotification {
      static get permission() { return permission; }
      static async requestPermission(): Promise<NotificationPermission> {
        testWindow.__pushUiPermissionCalls! += 1;
        if (permission !== "denied") permission = "granted";
        return permission;
      }
    }
    Object.defineProperty(window, "Notification", { configurable: true, value: UiNotification });
    let subscription: PushSubscription | null = null;
    class UiPushManager implements PushManager {
      async getSubscription() { return subscription; }
      async permissionState(): Promise<PermissionState> {
        return permission === "default" ? "prompt" : permission;
      }
      async subscribe(options: PushSubscriptionOptionsInit = {}) {
        testWindow.__pushUiCalls! += 1;
        const requestedKey = options.applicationServerKey;
        const applicationServerKey = requestedKey instanceof ArrayBuffer ? requestedKey
          : ArrayBuffer.isView(requestedKey)
            ? new Uint8Array(requestedKey.buffer, requestedKey.byteOffset, requestedKey.byteLength).slice().buffer
            : null;
        subscription = {
          endpoint: "https://fcm.googleapis.com/fcm/send/local-ui-only",
          expirationTime: null,
          options: { userVisibleOnly: true, applicationServerKey },
          getKey: () => null,
          toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/local-ui-only",
            keys: { p256dh: publicKey!, auth: "AQEBAQEBAQEBAQEBAQEBAQ" } }),
          unsubscribe: async () => { subscription = null; return true; },
        };
        return subscription;
      }
    }
    Object.defineProperty(window, "PushManager", { configurable: true, value: UiPushManager });
    const pushManager = new UiPushManager();
    Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", {
      configurable: true, get: () => pushManager,
    });
  }, { mode, publicKey: browserPush.publicKey });
  return { registrationRequests, session };
}

async function openSetup(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/profile`);
  await page.getByRole("tab", { name: locale === "ar" ? "التنبيهات" : "Alerts", exact: true }).click();
  await page.getByRole("button", { name: locale === "ar" ? "إعداد إشعارات هذا الجهاز" : "Set up device alerts", exact: true }).click();
  const setup = page.locator("#notification-setup");
  await expect(setup).toBeVisible();
  await expect(setup).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  return setup;
}

for (const scenario of [
  { role: "BUYER" as const, locale: "en" as const, width: 1280 },
  { role: "SELLER" as const, locale: "ar" as const, width: 390 },
]) {
  test(`UI only: ${scenario.role.toLowerCase()} manually connects device alerts in ${scenario.locale} at ${scenario.width}px`, async ({ page, baseURL }, testInfo) => {
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(new URL(baseURL!).hostname);
    await page.setViewportSize({ width: scenario.width, height: 900 });
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    const config = await login(page, scenario.role);
    const { registrationRequests: requests } = await mockPushUi(page, config, "prompt");
    const setup = await openSetup(page, scenario.locale);
    expect(await page.evaluate(() => (window as Window & { __pushUiCalls?: number }).__pushUiCalls)).toBe(0);
    expect(await page.evaluate(() => (window as Window & { __pushUiPermissionCalls?: number }).__pushUiPermissionCalls)).toBe(0);
    await setup.getByRole("button", { name: scenario.locale === "ar" ? "تفعيل" : "Enable", exact: true }).click();
    await expect.poll(() => requests.filter(request => request.action === "subscribe").length).toBe(1);
    // The completed reminder closes after its preference refresh. Open settings
    // again to verify the persisted device state instead of racing that close.
    await expect(setup).toBeHidden();
    await page.getByRole("button", { name: scenario.locale === "ar" ? "إعداد إشعارات هذا الجهاز" : "Set up device alerts", exact: true }).click();
    await expect(setup.getByRole("heading")).toHaveText(scenario.locale === "ar" ? "إشعاراتك مفعّلة" : "Your alerts are switched on");
    expect(requests.filter(request => request.action === "subscribe")).toHaveLength(1);
    expect(requests[0]).toMatchObject({ locale: scenario.locale, expectedUserId: config.userId });
    expect(await page.evaluate(() => (window as Window & { __pushUiCalls?: number }).__pushUiCalls)).toBe(1);
    expect(await page.evaluate(() => (window as Window & { __pushUiPermissionCalls?: number }).__pushUiPermissionCalls)).toBe(1);
    const worker = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration("/"))?.active?.scriptURL);
    expect(worker).toContain("/alpha-push-sw.js");
    expect(pageErrors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await setup.screenshot({ path: testInfo.outputPath(`push-setup-${scenario.locale}.png`) });
  });
}

test("UI only: blocked browser notifications show recovery instructions without registering", async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const config = await login(page, "BUYER");
  const { registrationRequests: requests } = await mockPushUi(page, config, "blocked");
  const setup = await openSetup(page, "en");
  await setup.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(setup.getByRole("status")).toContainText("Open site settings beside the address bar");
  await expect(setup.getByRole("button", { name: "Check again", exact: true })).toBeVisible();
  expect(requests).toHaveLength(0);
  expect(await page.evaluate(() => (window as Window & { __pushUiPermissionCalls?: number }).__pushUiPermissionCalls)).toBe(0);
  expect(pageErrors).toEqual([]);
  await setup.screenshot({ path: testInfo.outputPath("push-blocked-recovery.png") });
});

test("UI only: unsupported browser explains device availability and fits a narrow Arabic screen", async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 320, height: 900 });
  const config = await login(page, "SELLER");
  const { registrationRequests: requests } = await mockPushUi(page, config, "unsupported");
  const setup = await openSetup(page, "ar");
  await expect(setup).toContainText("غير متاح");
  await expect(setup.getByRole("button", { name: "تفعيل", exact: true })).toHaveCount(0);
  expect(requests).toHaveLength(0);
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await setup.screenshot({ path: testInfo.outputPath("push-unsupported-ar-mobile.png") });
});

test("actual local configuration endpoint rejects signed-out access", async ({ page }) => {
  const response = await page.request.get("/api/alpha-exchange/notification-engagement");
  expect(response.status()).toBe(401);
  expect(JSON.stringify(await response.json())).not.toMatch(/publicKey|privateKey/);
});

test.describe("iPhone Home Screen push setup", () => {
  const { userAgent, viewport, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 13"];
  test.use({ userAgent, viewport, deviceScaleFactor, isMobile, hasTouch });

  test.beforeEach(async ({ page, baseURL }) => {
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(new URL(baseURL!).hostname);
    await page.context().route(/^https?:\/\//, route => new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.fallback() : route.abort("blockedbyclient"));
    // The Playwright engine remains real. Only the iOS installation signal
    // and provider-facing push APIs are simulated in the loopback fixture.
    await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { configurable: true, value: true }));
    await page.route("**/api/alpha-exchange/notification-push-test", route => route.abort());
  });

  test("blocked permission explains iPhone settings and Check again recovers Enable", async ({ page }) => {
    const config = await login(page, "BUYER");
    const { registrationRequests: registrations } = await mockPushUi(page, config, "blocked");
    const setup = await openSetup(page, "en");
    await setup.getByRole("button", { name: "Settings", exact: true }).click();
    const instructions = setup.getByRole("status");
    await expect(instructions).toContainText(/Home Screen/i);
    await expect(instructions).toContainText(/Settings/i);
    await expect(instructions).toContainText(/Notifications/i);
    await expect(instructions).not.toContainText(/address bar/i);

    // Model returning from iOS Settings after allowing notifications.
    await page.evaluate(() => { Object.defineProperty(Notification, "permission", { configurable: true, value: "granted" }); });
    await setup.getByRole("button", { name: "Check again", exact: true }).click();
    await expect(setup.getByRole("button", { name: "Enable", exact: true })).toBeVisible();
    await expect(setup.getByRole("button", { name: "Settings", exact: true })).toHaveCount(0);
    expect(registrations).toHaveLength(0);
    await setup.getByRole("button", { name: "Enable", exact: true }).click();
    await expect(setup).toBeHidden();
    await page.getByRole("button", { name: "Set up device alerts", exact: true }).click();
    await expect(setup.getByRole("button", { name: "Send test alert", exact: true })).toBeVisible();
    expect(registrations.filter(request => request.action === "subscribe")).toHaveLength(1);
    expect(await page.evaluate(() => (window as Window & { __pushUiPermissionCalls?: number }).__pushUiPermissionCalls)).toBe(0);
  });

  test("expired session clears ready state and offers sign-in back to Arabic Alerts", async ({ page, baseURL }) => {
    const config = await login(page, "SELLER");
    const { registrationRequests: registrations, session } = await mockPushUi(page, config, "prompt");
    const setup = await openSetup(page, "ar");
    await setup.getByRole("button", { name: "تفعيل", exact: true }).click();
    await expect(setup).toBeHidden();
    await page.getByRole("button", { name: "إعداد إشعارات هذا الجهاز", exact: true }).click();
    const sendTest = setup.getByRole("button", { name: "إرسال تنبيه تجريبي", exact: true });
    await expect(sendTest).toBeVisible();
    const beforeExpiry = registrations.length;

    session.expired = true;
    await setup.getByRole("button", { name: "إعادة الفحص", exact: true }).click();
    await expect.poll(() => session.unauthorizedResponses).toBeGreaterThan(0);
    await expect(sendTest).toHaveCount(0);
    await expect(setup.getByRole("heading", { name: "إشعاراتك مفعّلة" })).toHaveCount(0);
    const signIn = setup.getByRole("link", { name: /تسجيل الدخول/ });
    await expect(signIn).toBeVisible();
    const destination = new URL((await signIn.getAttribute("href"))!, baseURL);
    expect(destination.pathname).toBe("/ar/login");
    expect(destination.searchParams.get("redirectTo")).toBe("/ar/profile#notification-preferences");
    expect(registrations).toHaveLength(beforeExpiry);
  });
});
