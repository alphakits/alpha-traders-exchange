import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  user: { id: "seller-test", role: "approved_seller", fullName: "Test Seller", email: "seller@example.test", emailVerified: false, isPhotoVerified: false, whatsappNumber: "+972521234567" },
}));
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useOptionalCanonicalSession: () => ({ user: mocks.user, refresh: mocks.refresh }),
  useCanonicalSession: () => ({
    user: mocks.user,
    isResolving: false, error: null, refresh: mocks.refresh,
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
import { AccountVerificationGate } from "./account-verification-gate";
const props = { locale: "en" as const, initialEmail: "seller@example.test", initialName: "Test Seller", initialPhone: "+972521234567", phoneVerificationEnabled: true, phoneVerificationRequired: true };
beforeEach(() => { mocks.refresh.mockReset().mockResolvedValue(undefined); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("required buyer and seller phone screen", () => {
  it("asks an SMS-verified trader for a WhatsApp code", async () => {
    mocks.user.isPhotoVerified = true;
    try {
      render(<AccountVerificationGate {...props} whatsappVerificationRequired phoneVerificationChannels={{ sms: false, whatsapp: true }} />);
      expect(await screen.findByText(/Open WhatsApp or WhatsApp Business/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Send verification code" })).toBeTruthy();
      expect(screen.queryByText("Your phone number is verified.")).toBeNull();
      expect(screen.queryByRole("radio", { name: "SMS" })).toBeNull();
    } finally {
      mocks.user.isPhotoVerified = false;
    }
  });
  it.each(["en", "ar"] as const)("recovers an unauthorized adult confirmation without repeating it in %s", async locale => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }));
    mocks.refresh.mockResolvedValue("unavailable");
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountVerificationGate {...props} locale={locale} adultConfirmationRequired redirectTo={`/${locale}/admin/alpha-exchange`} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /18/ }));
    const save = screen.getByRole("button", { name: locale === "ar" ? "حفظ التأكيد" : "Save confirmation" }) as HTMLButtonElement;
    fireEvent.click(save);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith({ force: true }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", locale === "ar"
      ? "جلستك غير نشطة. سجّل الدخول مجددًا لحفظ تأكيد العمر."
      : "Your session is no longer active. Sign in again to save your age confirmation.");
    const signIn = screen.getByRole("link", { name: locale === "ar" ? "تسجيل الدخول مجددًا" : "Sign in again" });
    const verification = new URL(signIn.getAttribute("href")!, "https://example.test").searchParams.get("redirectTo");
    expect(new URL(verification!, "https://example.test").searchParams.get("redirectTo")).toBe(`/${locale}/admin/alpha-exchange`);
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("allows a deliberate adult-confirmation retry after the canonical session recovers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }));
    mocks.refresh.mockResolvedValue("authenticated");
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountVerificationGate {...props} adultConfirmationRequired />);
    fireEvent.click(screen.getByRole("checkbox", { name: /18/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save confirmation" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Your session has been refreshed. Please save your age confirmation again.");
    expect((screen.getByRole("button", { name: "Save confirmation" }) as HTMLButtonElement).disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: "Sign in again" })).toBeNull();
  });

  it.each(["en", "ar"] as const)("keeps adult confirmation retryable after a failed save in %s", async locale => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Unavailable" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountVerificationGate {...props} locale={locale} adultConfirmationRequired />);
    const save = screen.getByRole("button", { name: locale === "ar" ? "حفظ التأكيد" : "Save confirmation" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /18/ }));
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", locale === "ar" ? "تعذر حفظ التأكيد. حاول مرة أخرى." : "Unable to save confirmation. Please try again.");
    expect(mocks.refresh).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledWith({ force: true }));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/age-eligibility");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ confirmed: true });
  });
  it.each(["sms"])("sends only through %s and verifies without promoting a seller to buyer", async channel => {
    const message = `Verification code sent via ${channel === "sms" ? "SMS" : "WhatsApp"}.`;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, channel, message })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    render(<AccountVerificationGate {...props} />);
    expect(screen.getByText("Verify your email and phone to use the exchange.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Get help" }).getAttribute("href")).toBe("/support");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open profile" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: channel === "sms" ? "SMS" : "WhatsApp" }));
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByText(message);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/alpha-exchange/phone/send-code");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ phone: "+972521234567", channel });
    expect((screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "482901" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify phone" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledWith({ force: true }));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/alpha-exchange/phone/verify-code");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ phone: "+972521234567", code: "482901" });
  });
  it("invalidates the code form when the recipient number is edited", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, message: "Code sent." }))));
    render(<AccountVerificationGate {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByText("Code sent.");
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "482901" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+972541234567" } });
    expect((screen.getByLabelText("Verification code") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Verify phone" }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("does not report verification success when the server rejects the code", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, message: "Code sent." })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Invalid verification code." }), { status: 400 })));
    render(<AccountVerificationGate {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByText("Code sent.");
    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify phone" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Invalid verification code.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("keeps the code input unavailable until a message is successfully sent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "SMS delivery unavailable." }), { status: 503 })));
    render(<AccountVerificationGate {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "SMS delivery unavailable.");
    expect((screen.getByLabelText("Verification code") as HTMLInputElement).disabled).toBe(true);
  });
});
