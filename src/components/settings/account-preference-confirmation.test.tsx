import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettingsPanel } from "./account-settings-panel";

const session = vi.hoisted(() => ({ id: "account-a" }));
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useOptionalCanonicalSession: () => ({ user: { id: session.id, role: "buyer", roles: ["buyer"], sellerStatus: "buyer" } }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; locale?: string }) => <a href={href}>{children}</a>,
}));

const profile = {
  id: "account-a", isProfileHidden: true, showTradeStats: true,
  showLastActive: true, allowDirectMessages: true, allowProfileSearch: true,
  showPhonePublic: false, showEmailPublic: false,
};
const channels = { inApp: true, email: false, sms: false };
type RequestHandler = (url: string, init?: RequestInit) => Promise<Response>;

function install(handler?: RequestHandler) {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if ((url === "/api/auth/profile" || url.endsWith("/notification-preferences")) && handler) return handler(url, init);
    if (url === "/api/auth/profile") return Response.json({ profile: { ...profile, id: session.id } });
    if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
    if (url === "/api/discord/identity") return Response.json({ connection: null });
    return Response.json({ bankAccounts: [] });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function toggle(label: string) {
  const node = screen.getByText(label);
  const control = node.parentElement?.querySelector("button[role=switch]")
    ?? node.parentElement?.parentElement?.querySelector("button[role=switch]");
  expect(control).toBeTruthy();
  return control as HTMLButtonElement;
}

function panel(tab: "privacy" | "notifications" = "privacy", locale: "en" | "ar" = "en") {
  return <AccountSettingsPanel locale={locale} phoneVerificationEnabled={false} initialTab={tab} />;
}

async function loaded(tab: "privacy" | "notifications" = "privacy", locale: "en" | "ar" = "en") {
  const view = render(panel(tab, locale));
  await act(async () => {});
  return view;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); session.id = "account-a"; });

describe("Confirmed account preference state", () => {
  it("follows a changed settings destination without keeping the previous tab open", async () => {
    install();
    const view = await loaded("privacy");
    expect(screen.getByText("Public profile visibility")).toBeTruthy();
    await act(async () => { view.rerender(panel("notifications")); });
    expect(screen.getByText("Email notifications")).toBeTruthy();
    expect(screen.queryByText("Public profile visibility")).toBeNull();
  });

  it("does not let default privacy controls overwrite a profile before its read finishes", async () => {
    let release!: (value: Response) => void;
    install(async url => url === "/api/auth/profile" ? await new Promise<Response>(resolve => { release = resolve; }) : Response.json({ preferences: channels }));
    render(panel());
    expect(toggle("Public profile visibility").disabled).toBe(true);
    await act(async () => { release(Response.json({ profile })); });
    expect(toggle("Public profile visibility").disabled).toBe(false);
    expect(toggle("Public profile visibility").getAttribute("aria-checked")).toBe("false");
  });

  it.each(["unavailable", "missing_visibility", "wrong_account"])("requires a complete matching privacy read and offers recovery from %s", async failure => {
    let recovered = false;
    install(async url => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      if (recovered) return Response.json({ profile });
      if (failure === "unavailable") return Response.json({}, { status: 503 });
      if (failure === "wrong_account") return Response.json({ profile: { ...profile, id: "account-b" } });
      const incomplete: Record<string, unknown> = { ...profile };
      delete incomplete.isProfileHidden;
      return Response.json({ profile: incomplete });
    });
    await loaded();
    expect(toggle("Public profile visibility").disabled).toBe(true);
    const retry = await screen.findByRole("button", { name: "Reload privacy settings" });
    recovered = true;
    fireEvent.click(retry);
    await waitFor(() => expect(toggle("Public profile visibility").disabled).toBe(false));
    expect(toggle("Public profile visibility").getAttribute("aria-checked")).toBe("false");
  });

  it("sends only the changed privacy field, preserving an independently hidden profile", async () => {
    const fetcher = install(async (url, init) => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      return Response.json({ profile: init?.method === "PATCH" ? { ...profile, showTradeStats: false } : profile });
    });
    await loaded();
    fireEvent.click(toggle("Show trade statistics"));
    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
    const patch = fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!;
    expect(JSON.parse(String(patch.body))).toEqual({ showTradeStats: false });
    expect(patch.headers).toMatchObject({ "x-alpha-expected-user-id": "account-a" });
    expect(await screen.findByText("Privacy settings saved.")).toBeTruthy();
    expect(toggle("Public profile visibility").getAttribute("aria-checked")).toBe("false");
  });

  it.each([
    ["en", "Show trade statistics", "Privacy changes could not be confirmed. Reload saved settings before making another change.", "Reload privacy settings"],
    ["ar", "إظهار إحصائيات التداول", "لم نتمكن من تأكيد تغييرات الخصوصية. أعد تحميل الإعدادات المحفوظة قبل إجراء تغيير آخر.", "إعادة تحميل إعدادات الخصوصية"],
  ] as const)("shows rejected privacy saves on the actual %s Privacy tab", async (locale, label, error, retry) => {
    install(async (url, init) => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      return init?.method === "PATCH" ? Response.json({ error: "Unavailable" }, { status: 503 }) : Response.json({ profile });
    });
    await loaded("privacy", locale);
    fireEvent.click(toggle(label));
    expect(await screen.findByText(error)).toBeTruthy();
    expect(toggle(label).disabled).toBe(true);
    expect(screen.getByRole("button", { name: retry })).toBeTruthy();
  });

  it.each(["missing", "wrong_account", "mismatch", "transport"])("does not treat %s privacy save as confirmed", async failure => {
    install(async (url, init) => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      if (init?.method !== "PATCH") return Response.json({ profile });
      if (failure === "transport") throw new TypeError("Synthetic unavailable transport");
      return Response.json(failure === "missing" ? {} : { profile: { ...profile, id: failure === "wrong_account" ? "account-b" : profile.id } });
    });
    await loaded();
    fireEvent.click(toggle("Show trade statistics"));
    expect(await screen.findByRole("button", { name: "Reload privacy settings" })).toBeTruthy();
    expect(screen.queryByText("Privacy settings saved.")).toBeNull();
    expect(toggle("Show trade statistics").disabled).toBe(true);
  });

  it.each(["response", "body"])("bounds a stalled privacy save %s and ignores its late success", async stage => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install(async (url, init) => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      if (init?.method !== "PATCH") return Response.json({ profile });
      signal = init.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    });
    await loaded();
    fireEvent.click(toggle("Show trade statistics"));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_501); });
    expect(screen.getByRole("button", { name: "Reload privacy settings" })).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = { profile: { ...profile, showTradeStats: false } };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.queryByText("Privacy settings saved.")).toBeNull();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it("abandons a pending old-account save when the account changes", async () => {
    let signal: AbortSignal | undefined;
    let release!: (response: Response) => void;
    install(async (url, init) => {
      if (url.endsWith("/notification-preferences")) return Response.json({ preferences: channels });
      if (init?.method === "PATCH") { signal = init.signal ?? undefined; return new Promise<Response>(resolve => { release = resolve; }); }
      return Response.json({ profile: { ...profile, id: session.id, isProfileHidden: session.id === "account-a" } });
    });
    const view = await loaded();
    fireEvent.click(toggle("Show trade statistics"));
    await waitFor(() => expect(signal).toBeDefined());
    session.id = "account-b";
    await act(async () => { view.rerender(panel()); });
    expect(signal?.aborted).toBe(true);
    await act(async () => { release(Response.json({ profile: { ...profile, showTradeStats: false } })); });
    expect(toggle("Public profile visibility").getAttribute("aria-checked")).toBe("true");
    expect(toggle("Show trade statistics").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Privacy settings saved.")).toBeNull();
  });

  it("removes local-only category switches while retaining backed delivery preferences", async () => {
    install();
    await loaded("notifications");
    for (const label of ["Trade updates", "Review notifications", "Admin announcements"]) expect(screen.queryByText(label)).toBeNull();
    expect(toggle("In-app notifications").disabled).toBe(false);
    expect(toggle("Email notifications").disabled).toBe(false);
  });

  it.each(["unavailable", "missing"])("blocks writes after a %s delivery preference read", async failure => {
    install(async url => url.endsWith("/notification-preferences") ? Response.json({}, { status: failure === "unavailable" ? 503 : 200 }) : Response.json({ profile }));
    await loaded("notifications");
    expect(toggle("Email notifications").disabled).toBe(true);
    expect(await screen.findByRole("button", { name: "Reload notification preferences" })).toBeTruthy();
  });

  it("saves only the changed delivery preference and confirms the server receipt", async () => {
    const fetcher = install(async (url, init) => url.endsWith("/notification-preferences")
      ? Response.json({ preferences: init?.method === "PATCH" ? { ...channels, email: true } : channels }) : Response.json({ profile }));
    await loaded("notifications");
    fireEvent.click(toggle("Email notifications"));
    expect(await screen.findByText("Notification preferences saved.")).toBeTruthy();
    const patch = fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!;
    expect(JSON.parse(String(patch.body))).toEqual({ email: true });
    expect(patch.headers).toMatchObject({ "x-alpha-expected-user-id": "account-a" });
  });

  it.each(["unavailable", "missing", "transport"])("reports %s delivery preference saves instead of leaving silent optimistic state", async failure => {
    install(async (url, init) => {
      if (!url.endsWith("/notification-preferences")) return Response.json({ profile });
      if (init?.method !== "PATCH") return Response.json({ preferences: channels });
      if (failure === "transport") throw new TypeError("Synthetic transport failure");
      return Response.json({}, { status: failure === "unavailable" ? 503 : 200 });
    });
    await loaded("notifications");
    fireEvent.click(toggle("Email notifications"));
    expect(await screen.findByText("Notification changes could not be confirmed. Reload saved preferences before making another change.")).toBeTruthy();
    expect(toggle("Email notifications").disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Reload notification preferences" })).toBeTruthy();
  });

  it("gives every visible preference switch its actual setting name", async () => {
    install();
    await loaded();
    expect(screen.getByRole("switch", { name: "Public profile visibility" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Show trade statistics" })).toBeTruthy();
  });

  it.each([
    ["privacy", "response"], ["privacy", "body"], ["notifications", "response"], ["notifications", "body"],
  ] as const)("bounds a stalled %s preference read %s and offers an explicit reload", async (tab, stage) => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install(async (url, init) => {
      const target = tab === "privacy" ? url === "/api/auth/profile" : url.endsWith("/notification-preferences");
      if (!target) return Response.json(url === "/api/auth/profile" ? { profile } : { preferences: channels });
      signal = init?.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    });
    await loaded(tab);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    const retry = tab === "privacy" ? "Reload privacy settings" : "Reload notification preferences";
    expect(screen.getByRole("button", { name: retry })).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = tab === "privacy" ? { profile } : { preferences: channels };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.getByRole("button", { name: retry })).toBeTruthy();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  it.each(["response", "body"])("bounds a stalled delivery preference save %s without a silent success", async stage => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const fetcher = install(async (url, init) => {
      if (url === "/api/auth/profile") return Response.json({ profile });
      if (init?.method !== "PATCH") return Response.json({ preferences: channels });
      signal = init.signal ?? undefined;
      return stage === "response" ? await pending as Response : { ok: true, json: () => pending } as Response;
    });
    await loaded("notifications");
    fireEvent.click(toggle("Email notifications"));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_501); });
    expect(screen.getByRole("button", { name: "Reload notification preferences" })).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    const payload = { preferences: { ...channels, email: true } };
    await act(async () => { release(stage === "response" ? Response.json(payload) : payload); });
    expect(screen.queryByText("Notification preferences saved.")).toBeNull();
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });
});
