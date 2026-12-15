// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import middleware from "@/middleware";
import { AUTH_COOKIE_NAME, AUTH_VERIFIED_COOKIE_NAME } from "@/lib/auth-constants";
import { APP_PAGE_PATH_HEADER, getSignedOutPageDestination, isProtectedPage } from "@/lib/protected-page";

const mocks = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: mocks.session }));
vi.mock("@/components/sections/usdt-exchange/usdt-exchange-page", () => ({ UsdtExchangePage: () => null }));
import ExchangeRoute from "@/app/[locale]/usdt-exchange/page";

const origin = "https://www.alphatraders.co.il";
const privatePaths = ["dashboard", "dashboard/seller", "dashboard/seller/compliance-payment", "trade-room", "trade-room/test-trade", "trades", "profile", "settings", "notifications", "onboarding", "verify-account", "academy", "academy/course", "lessons", "lessons/example", "admin", "admin/alpha-exchange", "admin/discord"];
privatePaths.push("prop-firms", "prop-firms/topstep", "prop-firms/my-funded-futures", "prop-firms/apex", "prop-firms/ftmo", "prop-firms/fundingpips", "news", "learn-with-mark");

describe("signed-out page access", () => {
  it.each(["en", "ar"])("retains only the fixed Academy intent at the %s email gate", async locale => {
    for (const route of ["academy", "academy/course", "profile", "usdt-exchange"]) {
      const response = await middleware(new NextRequest(`${origin}/${locale}/${route}?other=discard`, {
        headers: { cookie: `${AUTH_COOKIE_NAME}=test` },
      }));
      const suffix = route.startsWith("academy") ? "?intent=learn" : "";
      expect(response.headers.get("location")).toBe(`${origin}/${locale}/verify-email${suffix}`);
    }
  });

  it.each(["en", "ar"])("sends guest exchange visitors to %s login and retains marketplace filters", async locale => {
    const path = `/${locale}/usdt-exchange?mode=buy&sort=trust-desc`;
    const response = (await middleware(new NextRequest(`${origin}${path}`)));
    const destination = new URL(response.headers.get("location")!);
    expect(destination.pathname).toBe(`/${locale}/login`);
    expect(destination.searchParams.get("redirectTo")).toBe(path);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie");
  });

  it.each(privatePaths)("preserves guest %s destinations through sign-in in both languages", async path => {
    for (const locale of ["en", "ar"]) {
      const response = (await middleware(new NextRequest(`${origin}/${locale}/${path}?tab=history`, {
        headers: { cookie: `${AUTH_VERIFIED_COOKIE_NAME}=1` },
      })));
      const destination = new URL(response.headers.get("location")!);
      expect(destination.pathname).toBe(`/${locale}/login`);
      expect(destination.searchParams.get("redirectTo")).toBe(`/${locale}/${path}?tab=history`);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toBe("Cookie");
    }
  });

  it("retains sections and filters while rejecting unrelated or unsafe destinations", () => {
    const path = "/ar/lessons?q=risk#risk-management";
    expect(getSignedOutPageDestination(path)).toBe(`/ar/login?redirectTo=${encodeURIComponent(path)}`);
    for (const unsafe of ["//example.com/academy", "https://example.com/academy", "/en/academy\\example.com", "/en/login"]) {
      expect(getSignedOutPageDestination(unsafe)).toBe("/en");
    }
    expect(getSignedOutPageDestination("/ar/news?event=te-1")).toBe("/ar/login?redirectTo=%2Far%2Fnews%3Fevent%3Dte-1");
  });

  it.each(["/en", "/ar", "/en/login", "/en/register", "/en/newsletter", "/en/privacy-policy", "/en/account-deletion", "/en/verify-email", "/en/exchange/seller/example", "/en/prop-firm-offers", "/ar/prop-firm-offers"])("keeps the intended public route %s public", path => {
    expect(isProtectedPage(path)).toBe(false);
  });

  it.each(["en", "ar"])("rejects an invalid cookie before rendering the %s exchange", async locale => {
    // Reproduces the bug: cookie existence passes middleware, but session
    // resolution returns no user (expired, revoked, or fabricated token).
    const response = (await middleware(new NextRequest(`${origin}/${locale}/usdt-exchange`, {
      headers: { cookie: `${AUTH_COOKIE_NAME}=expired-token; ${AUTH_VERIFIED_COOKIE_NAME}=1` },
    })));
    expect(response.headers.get("location")).toBeNull();
    mocks.session.mockResolvedValueOnce(null);
    await expect(ExchangeRoute({ params: Promise.resolve({ locale }) })).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;replace;/${locale}/login?redirectTo=%2F${locale}%2Fusdt-exchange;307;`,
    });
  });

  it("retains repeated query parameters through the server exchange gate", async () => {
    mocks.session.mockResolvedValueOnce(null);
    await expect(ExchangeRoute({
      params: Promise.resolve({ locale: "en" }),
      searchParams: Promise.resolve({ mode: "buy", method: ["cash", "bank"], unset: undefined }),
    })).rejects.toMatchObject({
      digest: `NEXT_REDIRECT;replace;/en/login?redirectTo=${encodeURIComponent("/en/usdt-exchange?mode=buy&method=cash&method=bank")};307;`,
    });
  });

  it("propagates unavailable session reads instead of rendering a guest workspace", async () => {
    mocks.session.mockRejectedValueOnce(new Error("Session unavailable"));
    await expect(ExchangeRoute({ params: Promise.resolve({ locale: "en" }) })).rejects.toThrow("Session unavailable");
  });

  it("overwrites a spoofed page path before the server layout verifies access", async () => {
    const response = (await middleware(new NextRequest(`${origin}/en/usdt-exchange?mode=buy`, {
      headers: {
        cookie: `${AUTH_COOKIE_NAME}=expired-token; ${AUTH_VERIFIED_COOKIE_NAME}=1`,
        [APP_PAGE_PATH_HEADER]: "/en",
      },
    })));
    expect(response.headers.get(`x-middleware-request-${APP_PAGE_PATH_HEADER}`)).toBe("/en/usdt-exchange?mode=buy");
    expect(response.headers.get("x-middleware-override-headers")?.split(",")).toContain(APP_PAGE_PATH_HEADER);
  });
});
