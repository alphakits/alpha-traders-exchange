import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  locale: "ar",
  search: "",
}));

vi.mock("next-intl", () => ({
  useLocale: () => mocks.locale,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

import VerifyEmailPage from "@/app/[locale]/verify-email/page";

describe("VerifyEmailPage localization", () => {
  beforeEach(() => {
    mocks.locale = "ar";
    mocks.search = "";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends the Arabic page locale when resending verification", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ message: "English provider response" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VerifyEmailPage />);
    fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), {
      target: { value: "buyer@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "إعادة إرسال بريد التحقق" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/verify-email/resend",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Locale": "ar" },
      }),
    ));
    expect(await screen.findByText(/إذا كان الحساب موجودًا وغير موثق/)).toBeTruthy();
  });

  it.each([
    ["ar", "intent=learn", true],
    ["en", "intent=learn", true],
    ["ar", "intent=other", false],
    ["en", "intent=learn&intent=other", false],
  ] as const)("returns to the Academy only for a single fixed %s intent %s", async (locale, query, learn) => {
    mocks.locale = locale;
    mocks.search = query + "&redirectTo=https://outside.test";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(<VerifyEmailPage />);
    const email = "learner@example.test";
    const target = learn ? `/login?redirectTo=%2F${locale}%2Facademy` : "/login";
    expect(screen.getByRole("link").getAttribute("href")).toBe(target);
    fireEvent.change(screen.getByLabelText(locale === "ar" ? "البريد الإلكتروني" : "Email"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "إعادة إرسال بريد التحقق" : "Resend verification email" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toStrictEqual(learn ? { email, intent: "learn" } : { email });
  });

  it("sends the Arabic page locale when verifying an email link", async () => {
    mocks.search = "token=verification-token";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, message: "English provider response" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VerifyEmailPage />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/verify-email",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Locale": "ar" },
      }),
    ));
    expect(await screen.findByText("تم التحقق من البريد الإلكتروني بنجاح.")).toBeTruthy();
  });

  it.each(["ar", "en"])("recovers an expired link in %s without replaying the token", async locale => {
    mocks.locale = locale;
    mocks.search = "token_hash=expired-test-token&intent=mentorship";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: { internal: true } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: "Accepted" }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<VerifyEmailPage />);
    const email = await screen.findByRole("textbox");
    fireEvent.change(email, { target: { value: "New@Example.test" } });
    fireEvent.submit(email.closest("form")!);
    await screen.findByText(/newest link|أحدث رابط/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/verify-email/resend");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toStrictEqual({ email: "new@example.test", intent: "mentorship" });
    expect(screen.getByRole("link").getAttribute("href")).toBe(`/login?redirectTo=%2F${locale}%2Flearn-with-mark`);
  });

  it.each(["en", "ar"])("offers a sign-in check rather than replaying an unconfirmed %s verification", async locale => {
    mocks.locale = locale;
    mocks.search = "token_hash=test-link";
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: "private detail" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<VerifyEmailPage />);
    const message = await screen.findByRole("status");
    expect(message.textContent).toContain(locale === "ar" ? "تسجيل الدخول" : "signing in");
    expect(message.textContent).not.toContain("private detail");
    rerender(<VerifyEmailPage />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not repeatedly submit an invalid verification link", async () => {
    mocks.search = "token=invalid-token";
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Invalid verification link." }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<VerifyEmailPage />);

    expect(await screen.findByText("فشل التحقق من البريد.")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
