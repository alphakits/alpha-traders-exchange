import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "./account-settings-panel";
vi.mock("@/i18n/navigation", () => ({ Link: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });
function mockAccount(send?: () => Promise<Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/auth/profile") return Response.json({ profile: { id: "test-member", isProfileHidden: false, showTradeStats: true, showLastActive: true, allowDirectMessages: true, allowProfileSearch: true } });
    if (url === "/api/alpha-exchange/notification-preferences") return Response.json({ preferences: { inApp: true, email: false, sms: false }, phone: { verified: false, masked: null } });
    if (url === "/api/alpha-exchange/phone/send-code") return send ? send() : Response.json({ ok: true, channel: JSON.parse(String(init?.body)).channel, message: "Verification code sent via SMS." });
    return Response.json({ preferences: {}, connection: null });
  });
}
function panel(locale: "en" | "ar" = "en") {
  render(<AccountSettingsPanel locale={locale} phoneVerificationEnabled phoneVerificationChannels={{ sms: true, whatsapp: false }} initialTab="notifications" />);
}
describe("phone channel choice and send controls", () => {
  it("sends SMS only, disables WhatsApp, and blocks resend for sixty seconds", async () => {
    const fetchMock = mockAccount(); panel();
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Phone number" }) as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972501234567" } });
    expect((screen.getByRole("radio", { name: /WhatsApp/ }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via SMS.");
    const send = fetchMock.mock.calls.find(([url]) => String(url).endsWith("phone/send-code"))!;
    expect(JSON.parse(String(send[1]?.body))).toEqual({ phone: "+972501234567", channel: "sms", locale: "en" });
    expect((screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972509999999" } });
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value).toBe("");
  });
  it("selects WhatsApp and keeps SMS out of the verification flow when only WhatsApp is provisioned", async () => {
    const fetchMock = mockAccount(() => Promise.resolve(Response.json({ ok: true, channel: "whatsapp" })));
    render(<AccountSettingsPanel locale="en" phoneVerificationEnabled phoneVerificationChannels={{ sms: false, whatsapp: true }} initialTab="notifications" />);
    const phone = screen.getByRole("textbox", { name: "Phone number" });
    await waitFor(() => expect((phone as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(phone, { target: { value: "+972501234567" } });
    expect(screen.getByText(/Open WhatsApp or WhatsApp Business/)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "SMS" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    await screen.findByText("Verification code sent via WhatsApp.");
    const sends = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("phone/send-code"));
    expect(sends).toHaveLength(1);
    expect(JSON.parse(String(sends[0][1]?.body)).channel).toBe("whatsapp");
  });
  it("prevents double taps and recovers from uncertain delivery without bypassing the resend cooldown", async () => {
    let rejectSend!: (reason: Error) => void;
    const sendResponse = vi.fn<() => Promise<Response>>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSend = reject; }))
      .mockResolvedValueOnce(Response.json({ ok: true, channel: "sms", message: "Verification code sent via SMS." }));
    const fetchMock = mockAccount(sendResponse); panel();
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Phone number" }) as HTMLInputElement).disabled).toBe(false));
    vi.useFakeTimers();
    fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972501234567" } });
    const send = screen.getByRole("button", { name: "Send code" });
    act(() => { fireEvent.click(send); fireEvent.click(send); });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("phone/send-code"))).toHaveLength(1);
    await act(async () => { rejectSend(new Error("network failure")); });
    expect(screen.getByText("Code delivery could not be confirmed. If a code arrives, enter it below. Wait before requesting another code.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(false);
    for (let second = 0; second < 59; second += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect((screen.getByRole("button", { name: "Resend in 1s" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect((screen.getByRole("button", { name: "Send code" }) as HTMLButtonElement).disabled).toBe(false);
    expect(sendResponse).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send code" })); });
    expect(screen.getByText("Verification code sent via SMS.")).toBeTruthy();
    expect(sendResponse).toHaveBeenCalledTimes(2);
    expect((screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Resend in 60s" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("renders Arabic channel instructions and hides unavailable delivery behind a disabled choice", () => {
    mockAccount(); render(<AccountSettingsPanel locale="ar" phoneVerificationEnabled phoneVerificationChannels={{ sms: true, whatsapp: false }} initialTab="notifications" />);
    expect(screen.getByText("كيف تريد استلام الرمز؟")).toBeTruthy();
    expect((screen.getByRole("radio", { name: /WhatsApp/ }) as HTMLInputElement).disabled).toBe(true);
  });
});
