// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import middleware from "@/middleware";
import { LOCALE_CHOICE_COOKIE } from "@/i18n/locale-preference";
import { AUTH_COOKIE_NAME } from "@/lib/auth-constants";

const origin = "https://www.alphatraders.co.il";

function request(path: string, cookie = "", method = "GET") {
  return new NextRequest(`${origin}${path}`, {
    method,
    headers: { "accept-language": "ar,ar-IL;q=0.9,en;q=0.5", cookie },
  });
}

describe("English default and explicit language choices", () => {
  it("returns a bodyless, uncacheable maintenance response to HEAD", async () => {
    const response = await middleware(request("/maintenance", "", "HEAD"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
  });

  it.each([["en", "ltr"], ["ar", "rtl"], ["he", "rtl"]])("serves standalone %s maintenance without redirects or account data", async (lang, dir) => {
    const response = await middleware(request(`/maintenance?lang=${lang}&redirectTo=private-path`, `${AUTH_COOKIE_NAME}=private-cookie`));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.has("location")).toBe(false);
    const body = await response.text();
    expect(body).toContain(`<html lang="${lang}" dir="${dir}">`);
    expect(body).toContain("ALPHA TRADERS");
    expect(body).toContain("do not create a replacement trade or resend payment");
    expect(body).toContain("لا تُنشئ صفقة بديلة");
    expect(body).toContain("אל תפתחו עסקה חלופית");
    expect(body).not.toMatch(/private-path|private-cookie|<form|https?:/);
  });

  it.each(["", `${LOCALE_CHOICE_COOKIE}=ar`, `${LOCALE_CHOICE_COOKIE}=en`])("keeps the bilingual offline recovery route outside locale redirects (%s)", async (cookie) => {
    const response = await middleware(request("/offline", cookie));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-request-x-next-intl-locale")).toBeNull();
  });

  it.each(["", "NEXT_LOCALE=ar", `${LOCALE_CHOICE_COOKIE}=invalid`])("opens English without an explicit language choice (%s)", async (cookie) => {
    const response = (await middleware(request("/", cookie)));
    expect(response.headers.get("location")).toBe(`${origin}/en`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it.each(["GET", "HEAD"])("permanently redirects a clean anonymous %s to the canonical home", async method => {
    const response = await middleware(request("/", "", method));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`${origin}/en`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it.each([
    ["/", `${AUTH_COOKIE_NAME}=test-session`, "GET", "/en"],
    ["/", `${LOCALE_CHOICE_COOKIE}=ar`, "HEAD", "/ar"],
    ["/", `${LOCALE_CHOICE_COOKIE}=invalid`, "GET", "/en"],
    ["/", "", "POST", "/en"],
    ["/?utm_source=community", "", "GET", "/en?utm_source=community"],
    ["/start", "", "GET", "/en/start"],
    ["/login", "", "GET", "/en/login"],
  ])("keeps the redirect temporary for %s with cookie %s and method %s", async (path, cookie, method, destination) => {
    const response = await middleware(request(path, cookie, method));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(origin + destination);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it.each([["ar", false], ["en", false], ["ar", true], ["en", true]])("keeps an explicit %s choice with signed-in=%s", async (locale, signedIn) => {
    const cookie = `${signedIn ? `${AUTH_COOKIE_NAME}=test-session; ` : ""}${LOCALE_CHOICE_COOKIE}=${locale}; NEXT_LOCALE=ar`;
    const home = await middleware(request("/", cookie));
    expect(home.status).toBe(307);
    expect(home.headers.get("location")).toBe(`${origin}/${locale}`);
    expect((await middleware(request("/login?redirectTo=%2Fdashboard%2Fseller", cookie))).headers.get("location"))
      .toBe(`${origin}/${locale}/login?redirectTo=%2Fdashboard%2Fseller`);
  });

  it.each(["ar", "en"])("keeps explicit /%s links in their requested language", async (locale) => {
    const response = (await middleware(request(`/${locale}`, `${LOCALE_CHOICE_COOKIE}=${locale === "en" ? "ar" : "en"}`)));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-next-intl-locale")).toBe(locale);
    expect(response.cookies.get(LOCALE_CHOICE_COOKIE)).toBeUndefined();
  });

  it("preserves canonicalization of uppercase locale links", async () => {
    expect((await middleware(request("/AR/login"))).headers.get("location")).toBe(`${origin}/ar/login`);
  });

  it("localizes deep links and preserves their destination through sign-in", async () => {
    const entry = (await middleware(request("/trade-room/trade-123?tab=messages")));
    expect(entry.headers.get("location")).toBe(`${origin}/en/trade-room/trade-123?tab=messages`);
    const protectedPage = (await middleware(new NextRequest(entry.headers.get("location")!)));
    const signIn = new URL(protectedPage.headers.get("location")!);
    expect(signIn.pathname).toBe("/en/login");
    expect(signIn.searchParams.get("redirectTo")).toBe("/en/trade-room/trade-123?tab=messages");
  });
});

describe("Hebrew guide routing", () => {
  it.each(["start", "learn-trading-free", "trading-journal", "buy-usdt-israel", "sell-usdt-israel", "crypto-for-beginners"])("preserves %s without changing the app language", async slug => {
    const path = `/he/${slug}`;
    const response = await middleware(request(path, `${LOCALE_CHOICE_COOKIE}=ar`));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-request-x-alpha-page-path")).toBe(path);
    expect(response.cookies.get(LOCALE_CHOICE_COOKIE)).toBeUndefined();
  });

  it("keeps all other Hebrew paths outside the guide exception", async () => {
    expect((await middleware(request("/he/dashboard"))).headers.get("location")).toBe(`${origin}/en/he/dashboard`);
  });
});
