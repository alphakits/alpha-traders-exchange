import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "@/components/settings/account-settings-panel";

vi.mock("@/i18n/navigation", () => ({ Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

function mockAccount(confirmOk: boolean, verify?: () => Promise<Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/auth/profile") return Response.json({ profile: { id: "phone-owner", isProfileHidden: false, showTradeStats: true, showLastActive: true, allowDirectMessages: true, allowProfileSearch: true } });
    if (url === "/api/alpha-exchange/notification-preferences") return Response.json({ preferences: { inApp: true, email: false, sms: false }, phone: { verified: true, masked: "+97•••67" } });
    if (url === "/api/alpha-exchange/phone/send-code") return Response.json({ ok: true, channel: "sms", message: "Verification code sent via SMS." });
    if (url === "/api/alpha-exchange/phone/verify-code") return verify ? verify() : Response.json(confirmOk ? { ok: true } : { error: "Invalid verification code." }, { status: confirmOk ? 200 : 400 });
    return Response.json({ preferences: {}, connection: null });
  });
}

describe("phone reverification", () => {
  it.each(["001234", "٠٠١٢٣٤", "۰۰۱۲۳۴"])("submits code %s without discarding localized digits or leading zeroes", async code => {
    const fetchMock = mockAccount(true);
    render(<AccountSettingsPanel locale="en" phoneVerificationEnabled initialTab="notifications" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reverify phone" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972541234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via SMS.");
    const codeInput = screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement;
    fireEvent.change(codeInput, { target: { value: code } });
    expect(codeInput.value).toBe("001234");
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(fetchMock.mock.calls.find(([url]) => String(url).endsWith("phone/verify-code"))).toBeTruthy());
    const verify = fetchMock.mock.calls.find(([url]) => String(url).endsWith("phone/verify-code"))!;
    expect(JSON.parse(String(verify[1]?.body))).toEqual({ phone: "+972541234567", code: "001234" });
  });

  it("allows a verified member to request a fresh SMS without changing existing verification or notification consent", async () => {
    let accepted = false;
    const fetchMock = mockAccount(false, async () => Response.json(accepted ? { ok: true } : { error: "Invalid verification code." }, { status: accepted ? 200 : 400 }));
    const dispatch = vi.spyOn(window, "dispatchEvent");
    render(<AccountSettingsPanel locale="en" phoneVerificationEnabled initialTab="notifications" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reverify phone" }));
    const phone = screen.getByRole("textbox", { name: "Phone number" });
    expect((phone as HTMLInputElement).value).toBe("");
    fireEvent.change(phone, { target: { value: "+972541234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via SMS.");
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await screen.findByText("Invalid verification code.");
    expect((screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value).toBe("123456");
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Reload phone status" })).toBeNull();
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "alpha-auth-changed" }));
    expect(screen.getByText("Phone verified for phone and WhatsApp services.")).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/alpha-exchange/notification-preferences").every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
    accepted = true;
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "001234" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await screen.findByText("Phone verified. You can now enable available phone notification channels.");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("phone/verify-code"))).toHaveLength(2);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("phone/send-code"))).toHaveLength(1);
  });

  it.each([
    ["ar", "Invalid verification code.", "رمز التحقق غير صحيح."],
    ["en", "Verification code expired or invalid. Request a new code.", "Verification code expired or invalid. Request a new code."],
    ["ar", "Verification code expired or invalid. Request a new code.", "رمز التحقق منتهي الصلاحية أو غير صالح. اطلب رمزًا جديدًا."],
  ] as const)("shows the known %s rejection for %s without claiming an uncertain verification", async (locale, error, message) => {
    mockAccount(false, async () => Response.json({ error }, { status: 400 }));
    render(<AccountSettingsPanel locale={locale} phoneVerificationEnabled initialTab="notifications" />);
    const isAr = locale === "ar";
    fireEvent.click(await screen.findByRole("button", { name: isAr ? "إعادة التحقق من الهاتف" : "Reverify phone" }));
    fireEvent.change(screen.getByRole("textbox", { name: isAr ? "رقم الهاتف" : "Phone number" }), { target: { value: "+972541234567" } });
    fireEvent.click(screen.getByRole("button", { name: isAr ? "إرسال الرمز" : "Send code" }));
    await screen.findByText(isAr ? "تم إرسال رمز التحقق عبر رسالة نصية." : "Verification code sent via SMS.");
    fireEvent.change(screen.getByRole("textbox", { name: isAr ? "رمز التحقق" : "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: isAr ? "تحقق" : "Verify" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: isAr ? "إعادة تحميل حالة الهاتف" : "Reload phone status" })).toBeNull();
    expect(screen.getByText(isAr ? "رقم الهاتف موثّق لخدمات الهاتف وWhatsApp." : "Phone verified for phone and WhatsApp services.")).toBeTruthy();
  });

  it("keeps an arbitrary HTTP 400 outcome uncertain because the route may catch a storage error after a write", async () => {
    const fetchMock = mockAccount(false, async () => Response.json({ error: "Synthetic storage receipt lost." }, { status: 400 }));
    render(<AccountSettingsPanel locale="en" phoneVerificationEnabled initialTab="notifications" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reverify phone" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972541234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via SMS.");
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText("Phone verification could not be confirmed. Reload phone status before trying again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload phone status" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("phone/verify-code"))).toHaveLength(1);
  });

  it("closes and clears the code form only after the server confirms the verification", async () => {
    let confirm!: (response: Response) => void;
    mockAccount(true, () => new Promise(resolve => { confirm = resolve; }));
    const dispatch = vi.spyOn(window, "dispatchEvent");
    render(<AccountSettingsPanel locale="en" phoneVerificationEnabled initialTab="notifications" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reverify phone" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972541234567" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via SMS.");
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect((screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value).toBe("123456");
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "alpha-auth-changed" }));
    await act(async () => { confirm(Response.json({ ok: true })); });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Verification code" })).toBeNull());
    expect(screen.getByRole("button", { name: "Reverify phone" })).toBeTruthy();
    expect(screen.getByText("Phone verified. You can now enable available phone notification channels.")).toBeTruthy();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "alpha-auth-changed" }));
  });
});
