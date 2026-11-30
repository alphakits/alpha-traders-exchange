import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "./account-settings-panel";

const session = vi.hoisted(() => ({ id: "synthetic-seller-a" }));
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useOptionalCanonicalSession: () => ({ user: { id: session.id, role: "approved_seller", roles: ["approved_seller"], sellerStatus: "approved_seller" } }),
}));
vi.mock("@/components/settings/wise-accounts-panel", () => ({ WiseAccountsPanel: () => null }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href}>{children}</a>,
}));

const bank = {
  id: "bank-a", accountHolderName: "Synthetic Account", bankName: "Bank Leumi", branchNumber: "123",
  accountLast4: "4567", maskedAccountNumber: "***4567", isDefault: true,
  createdAt: "2026-11-30T00:00:00Z", updatedAt: "2026-11-30T00:00:00Z",
};
const whatsapp = {
  tradeUpdates: false, chatMessages: false, consented: false, consentVersion: "2026-09-12.v1",
  available: true, sendingEnabled: true, status: "ready",
};
const bankUnconfirmed = "Bank account changes could not be confirmed. Reload saved accounts before making another change.";
const whatsappUnconfirmed = "WhatsApp changes could not be confirmed. Reload saved preferences before making another change.";
const phoneSendUnconfirmed = "Code delivery could not be confirmed. If a code arrives, enter it below. Wait before requesting another code.";
const phoneVerifyUnconfirmed = "Phone verification could not be confirmed. Reload phone status before trying again.";

function install(options: { verified?: boolean; handler?: (url: string, init?: RequestInit) => Promise<Response | undefined> } = {}) {
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const handled = await options.handler?.(url, init);
    if (handled) return handled;
    if (url === "/api/auth/profile") return Response.json({ profile: { id: session.id, isProfileHidden: false, showTradeStats: true, showLastActive: true, allowDirectMessages: true, allowProfileSearch: true } });
    if (url === "/api/discord/identity") return Response.json({ connection: null });
    if (url.endsWith("/seller-settings")) return Response.json({ bankAccounts: [bank] });
    if (url.endsWith("/notification-preferences")) return Response.json({ preferences: { inApp: true, email: false, sms: false }, whatsapp, phone: { verified: options.verified !== false, masked: options.verified !== false ? "+97•••45" : null } });
    if (url.endsWith("/phone/send-code")) return Response.json({ ok: true, channel: "sms", message: "Verification code sent via SMS." });
    if (url.endsWith("/phone/verify-code")) return Response.json({ ok: true });
    throw new Error(`Unexpected synthetic request: ${url}`);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

const component = (tab: "profile" | "notifications") => <AccountSettingsPanel locale="en" initialTab={tab} initialSellerBankAccess phoneVerificationEnabled phoneVerificationChannels={{ sms: true, whatsapp: false }} />;
async function loaded(tab: "profile" | "notifications") {
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(component(tab)); });
  return view;
}

async function sendCode() {
  fireEvent.change(screen.getByRole("textbox", { name: "Phone number" }), { target: { value: "+972500001245" } });
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  await act(async () => {});
}

function patchCalls(fetcher: ReturnType<typeof install>) { return fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH"); }
function postCalls(fetcher: ReturnType<typeof install>) { return fetcher.mock.calls.filter(([, init]) => init?.method === "POST"); }

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); session.id = "synthetic-seller-a"; });

describe("Settings bank account confirmation", () => {
  it.each([{}, { bankAccounts: null }, { bankAccounts: [{}] }])("does not turn an unreadable bank response into an empty account list: %j", async payload => {
    install({ handler: async url => url.endsWith("/seller-settings") ? Response.json(payload) : undefined });
    await loaded("profile");
    expect(await screen.findByRole("button", { name: "Reload bank accounts" })).toBeTruthy();
    expect(screen.queryByText("No saved bank accounts yet.")).toBeNull();
    expect((screen.getByRole("button", { name: "Add Bank Account" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("confirms a deleted bank account only from the explicit receipt and updated list", async () => {
    const fetcher = install({ handler: async (url, init) => url.endsWith("/seller-settings") && init?.method === "PATCH" ? Response.json({ ok: true, bankAccounts: [] }) : undefined });
    await loaded("profile");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Bank account deleted.")).toBeTruthy();
    expect(patchCalls(fetcher)[0][1]?.headers).toMatchObject({ "x-alpha-expected-user-id": session.id });
    expect(screen.queryByText("Synthetic Account")).toBeNull();
  });

  it.each([{}, { bankAccounts: [] }, { ok: true, bankAccounts: [bank] }, { ok: true, bankAccounts: [{}] }])("does not claim a bank deletion from a malformed or mismatched receipt: %j", async payload => {
    const fetcher = install({ handler: async (url, init) => url.endsWith("/seller-settings") && init?.method === "PATCH" ? Response.json(payload) : undefined });
    await loaded("profile");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(bankUnconfirmed)).toBeTruthy();
    expect(screen.queryByText("Bank account deleted.")).toBeNull();
    expect(screen.getByRole("button", { name: "Reload bank accounts" })).toBeTruthy();
    expect(patchCalls(fetcher)).toHaveLength(1);
    expect((screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["response", "body"])("bounds a bank deletion stalled at %s and ignores a late success", async stage => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install({ handler: async (url, init) => {
      if (!url.endsWith("/seller-settings") || init?.method !== "PATCH") return;
      signal = init.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    } });
    await loaded("profile");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(bankUnconfirmed)).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = { ok: true, bankAccounts: [] };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.queryByText("Bank account deleted.")).toBeNull();
    expect(patchCalls(fetcher)).toHaveLength(1);
  });

  it.each(["add", "edit"] as const)("requires the returned %s bank account to match the submitted details", async action => {
    const returned = { ...bank, id: action === "add" ? "new-bank" : bank.id, accountLast4: "7777" };
    install({ handler: async (url, init) => url.endsWith("/seller-settings") && init?.method === "PATCH" ? Response.json({ bankAccount: returned, bankAccounts: [returned] }) : undefined });
    await loaded("profile");
    if (action === "edit") fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Account holder name" }), { target: { value: bank.accountHolderName } });
    fireEvent.change(screen.getByRole("combobox", { name: "Select bank" }), { target: { value: bank.bankName } });
    fireEvent.change(screen.getByRole("textbox", { name: "Branch number" }), { target: { value: bank.branchNumber } });
    fireEvent.change(screen.getByRole("textbox", { name: "Account number" }), { target: { value: "1234567" } });
    fireEvent.click(screen.getByRole("button", { name: action === "add" ? "Add Bank Account" : "Update Account" }));
    expect(await screen.findByText(bankUnconfirmed)).toBeTruthy();
    expect(screen.getByDisplayValue("1234567")).toBeTruthy();
  });

  it.each(["add", "edit"] as const)("accepts the actual %s bank receipt and clears only the confirmed form", async action => {
    const saved = { ...bank, id: action === "add" ? "new-bank" : bank.id };
    const fetcher = install({ handler: async (url, init) => url.endsWith("/seller-settings") && init?.method === "PATCH"
      ? Response.json({ bankAccount: saved, bankAccounts: action === "add" ? [saved, { ...bank, isDefault: false }] : [saved] }) : undefined });
    await loaded("profile");
    if (action === "edit") fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Account holder name" }), { target: { value: bank.accountHolderName } });
    fireEvent.change(screen.getByRole("combobox", { name: "Select bank" }), { target: { value: bank.bankName } });
    fireEvent.change(screen.getByRole("textbox", { name: "Branch number" }), { target: { value: bank.branchNumber } });
    fireEvent.change(screen.getByRole("textbox", { name: "Account number" }), { target: { value: "1234567" } });
    fireEvent.click(screen.getByRole("button", { name: action === "add" ? "Add Bank Account" : "Update Account" }));
    expect(await screen.findByText(action === "add" ? "Bank account added." : "Bank account updated.")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Account number" }) as HTMLInputElement).value).toBe("");
    expect(patchCalls(fetcher)).toHaveLength(1);
  });

  it("recovers an ambiguously committed deletion by reading saved accounts without sending it again", async () => {
    let deleted = false;
    const fetcher = install({ handler: async (url, init) => {
      if (!url.endsWith("/seller-settings")) return;
      if (init?.method === "PATCH") { deleted = true; throw new TypeError("Synthetic lost receipt after commit"); }
      return Response.json({ bankAccounts: deleted ? [] : [bank] });
    } });
    await loaded("profile");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(bankUnconfirmed)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload bank accounts" }));
    expect(await screen.findByText("No saved bank accounts yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(patchCalls(fetcher)).toHaveLength(1);
  });

  it.each(["response", "body"])("bounds the initial bank read's %s without inventing an empty account list", async stage => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    install({ handler: async (url, init) => {
      if (!url.endsWith("/seller-settings")) return;
      signal = init?.signal ?? undefined;
      const pending = new Promise<Response>(() => {});
      return stage === "response" ? pending : { ok: true, json: () => pending } as Response;
    } });
    await loaded("profile");
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByRole("button", { name: "Reload bank accounts" })).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText("No saved bank accounts yet.")).toBeNull();
  });
});

describe("Settings WhatsApp confirmation", () => {
  it("sends only the changed preference and accepts matching canonical consent state", async () => {
    const fetcher = install({ handler: async (url, init) => url.endsWith("/notification-preferences") && init?.method === "PATCH" ? Response.json({ whatsapp: { ...whatsapp, tradeUpdates: true, consented: true } }) : undefined });
    await loaded("notifications");
    fireEvent.click(screen.getByRole("switch", { name: "Request and Trade Room updates" }));
    expect(await screen.findByText("WhatsApp notification preferences saved.")).toBeTruthy();
    expect(patchCalls(fetcher)[0][1]?.headers).toMatchObject({ "x-alpha-expected-user-id": session.id });
    expect(JSON.parse(String(patchCalls(fetcher)[0][1]?.body))).toEqual({ whatsappTradeUpdates: true, whatsappConsentAccepted: true, whatsappConsentVersion: whatsapp.consentVersion });
  });

  it.each([{}, { whatsapp }, { whatsapp: { ...whatsapp, tradeUpdates: "true", consented: true } }])("does not accept a missing or mismatched WhatsApp result: %j", async payload => {
    install({ handler: async (url, init) => url.endsWith("/notification-preferences") && init?.method === "PATCH" ? Response.json(payload) : undefined });
    await loaded("notifications");
    fireEvent.click(screen.getByRole("switch", { name: "Request and Trade Room updates" }));
    expect(await screen.findByText(whatsappUnconfirmed)).toBeTruthy();
    expect((screen.getByRole("switch", { name: "Request and Trade Room updates" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Reload WhatsApp preferences" })).toBeTruthy();
    expect(screen.queryByText("WhatsApp notification preferences saved.")).toBeNull();
  });

  it.each(["response", "body"])("bounds a WhatsApp save stalled at %s without applying late state", async stage => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install({ handler: async (url, init) => {
      if (!url.endsWith("/notification-preferences") || init?.method !== "PATCH") return;
      signal = init.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    } });
    await loaded("notifications");
    fireEvent.click(screen.getByRole("switch", { name: "Request and Trade Room updates" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(whatsappUnconfirmed)).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = { whatsapp: { ...whatsapp, tradeUpdates: true, consented: true } };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.queryByText("WhatsApp notification preferences saved.")).toBeNull();
    expect(patchCalls(fetcher)).toHaveLength(1);
  });

  it("reconciles an unknown WhatsApp save from canonical preferences instead of sending another opt-in", async () => {
    let saved = false;
    const fetcher = install({ handler: async (url, init) => {
      if (!url.endsWith("/notification-preferences")) return;
      if (init?.method === "PATCH") { saved = true; return Response.json({}); }
      return Response.json({ preferences: { inApp: true, email: false, sms: false }, whatsapp: { ...whatsapp, tradeUpdates: saved, consented: saved }, phone: { verified: true, masked: "+97•••45" } });
    } });
    await loaded("notifications");
    fireEvent.click(screen.getByRole("switch", { name: "Request and Trade Room updates" }));
    expect(await screen.findByText(whatsappUnconfirmed)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload WhatsApp preferences" }));
    const control = screen.getByRole("switch", { name: "Request and Trade Room updates" }) as HTMLButtonElement;
    await waitFor(() => expect(control.disabled).toBe(false));
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(patchCalls(fetcher)).toHaveLength(1);
  });
});

describe("Settings phone confirmation", () => {
  it("accepts the actual SMS receipt and sends the expected account guard", async () => {
    const fetcher = install({ verified: false });
    await loaded("notifications");
    await sendCode();
    expect(await screen.findByText("Verification code sent via SMS.")).toBeTruthy();
    expect(postCalls(fetcher)[0][1]?.headers).toMatchObject({ "x-alpha-expected-user-id": session.id });
  });

  it.each([{}, { ok: true }, { ok: true, channel: "unexpected" }])("keeps phone delivery uncertain for malformed receipts: %j", async payload => {
    const fetcher = install({ verified: false, handler: async url => url.endsWith("/phone/send-code") ? Response.json(payload) : undefined });
    await loaded("notifications");
    await sendCode();
    expect(await screen.findByText(phoneSendUnconfirmed)).toBeTruthy();
    expect(screen.queryByText("Verification code sent to your phone.")).toBeNull();
    expect((screen.getByRole("textbox", { name: "Verification code" }) as HTMLInputElement).disabled).toBe(false);
    expect(postCalls(fetcher)).toHaveLength(1);
  });

  it.each([{}, { ok: false }])("never marks a phone verified without its explicit saved receipt: %j", async payload => {
    install({ verified: false, handler: async url => url.endsWith("/phone/verify-code") ? Response.json(payload) : undefined });
    await loaded("notifications");
    await sendCode();
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(phoneVerifyUnconfirmed)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload phone status" })).toBeTruthy();
    expect(screen.queryByText("Phone verified. You can now enable available phone notification channels.")).toBeNull();
  });

  it("accepts the actual verification receipt for the requested phone and account", async () => {
    const fetcher = install({ verified: false });
    await loaded("notifications");
    await sendCode();
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText("Phone verified. You can now enable available phone notification channels.")).toBeTruthy();
    const request = postCalls(fetcher).find(([url]) => String(url).endsWith("/phone/verify-code"))![1]!;
    expect(request.headers).toMatchObject({ "x-alpha-expected-user-id": session.id });
    expect(JSON.parse(String(request.body))).toEqual({ phone: "+972500001245", code: "123456" });
  });

  it("reconciles an unknown verification from saved phone status without another verification attempt", async () => {
    let verified = false;
    const fetcher = install({ verified: false, handler: async url => {
      if (url.endsWith("/phone/verify-code")) { verified = true; return Response.json({}); }
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: { inApp: true, email: false, sms: false }, whatsapp, phone: { verified, masked: verified ? "+97•••45" : null } });
    } });
    await loaded("notifications");
    await sendCode();
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByText(phoneVerifyUnconfirmed)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reload phone status" }));
    expect(await screen.findByRole("button", { name: "Reverify phone" })).toBeTruthy();
    expect(screen.getByText("+97•••45")).toBeTruthy();
    expect(postCalls(fetcher).filter(([url]) => String(url).endsWith("/phone/verify-code"))).toHaveLength(1);
  });

  it.each([
    ["send", "response"], ["send", "body"], ["verify", "response"], ["verify", "body"],
  ] as const)("bounds phone %s at stalled %s and ignores late confirmation", async (operation, stage) => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install({ verified: false, handler: async (url, init) => {
      if (!url.endsWith(`/phone/${operation}-code`)) return;
      signal = init?.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    } });
    await loaded("notifications");
    await sendCode();
    if (operation === "verify") {
      fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
      fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    const error = operation === "send" ? phoneSendUnconfirmed : phoneVerifyUnconfirmed;
    expect(screen.getByText(error)).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = operation === "send" ? { ok: true, channel: "sms", message: "Verification code sent via SMS." } : { ok: true };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.getByText(error)).toBeTruthy();
    expect(postCalls(fetcher).filter(([url]) => String(url).endsWith(`/phone/${operation}-code`))).toHaveLength(1);
  });

  it("aborts a pending phone verification when its account is replaced", async () => {
    let signal: AbortSignal | undefined;
    let release!: (value: Response) => void;
    install({ verified: false, handler: async (url, init) => {
      if (!url.endsWith("/phone/verify-code")) return;
      signal = init?.signal ?? undefined;
      return new Promise<Response>(resolve => { release = resolve; });
    } });
    const view = await loaded("notifications");
    await sendCode();
    fireEvent.change(screen.getByRole("textbox", { name: "Verification code" }), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(postCalls(vi.mocked(fetch) as unknown as ReturnType<typeof install>)).toHaveLength(2));
    session.id = "synthetic-seller-b";
    await act(async () => { view.rerender(component("notifications")); });
    expect(signal?.aborted).toBe(true);
    await act(async () => { release(Response.json({ ok: true })); });
    expect(screen.queryByText("Phone verified. You can now enable available phone notification channels.")).toBeNull();
  });
});

it.each(["bank", "whatsapp"] as const)("abandons an outstanding %s mutation after an account change", async operation => {
  let release!: (value: Response) => void;
  let signal: AbortSignal | undefined;
  const suffix = operation === "bank" ? "/seller-settings" : "/notification-preferences";
  const fetcher = install({ handler: async (url, init) => {
    if (!url.endsWith(suffix) || init?.method !== "PATCH") return;
    signal = init.signal ?? undefined;
    return new Promise<Response>(resolve => { release = resolve; });
  } });
  const tab = operation === "bank" ? "profile" : "notifications";
  const view = await loaded(tab);
  fireEvent.click(operation === "bank" ? screen.getByRole("button", { name: "Delete" }) : screen.getByRole("switch", { name: "Request and Trade Room updates" }));
  await waitFor(() => expect(patchCalls(fetcher)).toHaveLength(1));
  session.id = "synthetic-seller-b";
  await act(async () => { view.rerender(component(tab)); });
  expect(signal?.aborted).toBe(true);
  const payload = operation === "bank" ? { ok: true, bankAccounts: [] } : { whatsapp: { ...whatsapp, tradeUpdates: true, consented: true } };
  await act(async () => { release(Response.json(payload)); });
  expect(screen.queryByText(operation === "bank" ? "Bank account deleted." : "WhatsApp notification preferences saved.")).toBeNull();
  expect(patchCalls(fetcher)).toHaveLength(1);
});
