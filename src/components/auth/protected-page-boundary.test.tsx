import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanonicalSessionProvider } from "./canonical-session-provider";
import { ProtectedPageBoundary } from "./protected-page-boundary";
import type { ClientSessionUser } from "@/lib/client-session-user";

const navigation = vi.hoisted(() => ({ pathname: "/en/usdt-exchange" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));
const user: ClientSessionUser = {
  id: "guard-buyer", fullName: "Test Buyer", email: "buyer@example.test", role: "buyer", sellerStatus: "buyer",
  whatsappNumber: "", preferredNetworks: [], profilePhotoUrl: "", languages: [], bio: "", onlineStatus: "offline", createdAt: "2026-01-01",
};
const replace = vi.fn();
const originalLocation = window.location;
const privateMount = vi.fn();
function PrivatePage() { privateMount(); return <p>Private trade history</p>; }
function renderPage(initialSessionUser: ClientSessionUser | null = null, phoneVerificationRequired = false, room?: { userId: string; requestId: string }) {
  return render(<CanonicalSessionProvider initialSessionUser={initialSessionUser}>
    <ProtectedPageBoundary locale="en" phoneVerificationRequired={phoneVerificationRequired} adultConfirmationRequired={Boolean(room)} whatsappVerificationRequired={Boolean(room)} fundedRoomAccess={room}><PrivatePage /></ProtectedPageBoundary>
  </CanonicalSessionProvider>);
}
beforeEach(() => {
  navigation.pathname = "/en/usdt-exchange";
  replace.mockReset();
  privateMount.mockReset();
  Object.defineProperty(window, "location", { configurable: true, value: { ...originalLocation, pathname: navigation.pathname, replace } });
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

describe("protected page access", () => {
  it.each([
    { requestId: "paid", userId: user.id, adultConfirmed: true, visible: true },
    { requestId: "other", userId: user.id, adultConfirmed: true, visible: false },
    { requestId: "paid", userId: "other-user", adultConfirmed: true, visible: false },
    { requestId: "paid", userId: user.id, adultConfirmed: false, visible: false },
  ])("binds a previously authorized room to the current account and current adult status %j", async ({ requestId, userId, adultConfirmed, visible }) => {
    navigation.pathname = "/en/trade-room/paid";
    const buyer = { ...user, emailVerified: true, adultConfirmed, isPhotoVerified: false };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: buyer })));
    renderPage(buyer, true, { userId, requestId });
    await act(async () => {});
    if (visible) {
      expect(screen.getByText("Private trade history")).toBeTruthy();
      expect(replace).not.toHaveBeenCalled();
    } else {
      expect(privateMount).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledWith(adultConfirmed ? navigation.pathname : "/en/verify-account?redirectTo=%2Fen%2Ftrade-room%2Fpaid");
    }
  });

  it.each(["/en/trades", "/en/dashboard"])("never mounts %s for a student with a legacy buyer status", async pathname => {
    navigation.pathname = pathname;
    const student = { ...user, role: "student" as const, roles: ["student" as const] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: student })));
    renderPage(student);
    await act(async () => {});
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/en/profile");
  });
  it.each(["guest", "student"] as const)("does not override a server-authorized room for a %s participant", async role => {
    navigation.pathname = "/en/trade-room/owned-trade";
    const participant = { ...user, role, roles: [role] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: participant })));
    renderPage(participant);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
  it("removes a trade workspace immediately when buyer access is revoked", async () => {
    navigation.pathname = "/en/trades";
    const student = { ...user, role: "student" as const, roles: ["student" as const] };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ user }))
      .mockResolvedValueOnce(Response.json({ user: student })));
    renderPage(user);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/profile");
  });
  it("discards private props before mounting them for a different account", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ user }))
      .mockResolvedValueOnce(Response.json({ user: { ...user, id: "second-buyer" } })));
    renderPage(user);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/usdt-exchange");
  });

  it("removes an admin page immediately when current roles are revoked", async () => {
    navigation.pathname = "/en/admin/alpha-exchange";
    const owner = { ...user, role: "owner" as const, roles: ["owner" as const] };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ user: owner }))
      .mockResolvedValueOnce(Response.json({ user })));
    renderPage(owner);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/dashboard");
  });

  it("keeps suspended seller settlement pages accessible but hides revoked seller pages", async () => {
    navigation.pathname = "/en/dashboard/seller/compliance-payment";
    const suspended = { ...user, role: "approved_seller" as const, roles: ["approved_seller" as const], sellerStatus: "suspended" as const };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ user: suspended }))
      .mockResolvedValueOnce(Response.json({ user })));
    renderPage(suspended);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/dashboard");
  });

  it.each(["buyer", "approved_seller", "pending_seller_approval", "admin", "owner"] as const)("never mounts exchange content for an unverified %s", async role => {
    const account = { ...user, role, roles: [role] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: account })));
    renderPage(account, true);
    await act(async () => {});
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/en/verify-account?redirectTo=%2Fen%2Fusdt-exchange");
  });
  it.each([{ isPhotoVerified: true }])("allows the server-resolved verified phone %j", async verified => {
    const account = { ...user, ...verified };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: account })));
    renderPage(account, true);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
  it("rejects a stale exemption without a verified phone", async () => {
    const account = { ...user, phoneVerificationExempt: true };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: account })));
    renderPage(account, true);
    await act(async () => {});
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/en/verify-account?redirectTo=%2Fen%2Fusdt-exchange");
  });
  it("removes cached exchange content when a canonical refresh revokes phone verification", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ user: { ...user, isPhotoVerified: true } }))
      .mockResolvedValueOnce(Response.json({ user: { ...user, isPhotoVerified: false } })));
    renderPage({ ...user, isPhotoVerified: true }, true);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/verify-account?redirectTo=%2Fen%2Fusdt-exchange");
  });
  it.each(["/en/verify-account", "/en/support", "/ar/account-deletion"])("keeps %s reachable for an unverified account", async pathname => {
    navigation.pathname = pathname;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user })));
    renderPage(user, true);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
  it("keeps a student outside the exchange unaffected", async () => {
    navigation.pathname = "/en/academy";
    const account = { ...user, role: "student" as const, roles: ["student" as const], sellerStatus: "buyer" as const };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: account })));
    renderPage(account, true);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
  it.each(["/en/prop-firms", "/ar/prop-firms/topstep", "/en/news", "/ar/news"])("removes %s member content when the user signs out", async pathname => {
    navigation.pathname = pathname;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ user }))));
    renderPage(user);
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-signed-out")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    const locale = pathname.startsWith("/ar/") ? "ar" : "en";
    expect(replace).toHaveBeenCalledWith(`/${locale}/login?redirectTo=${encodeURIComponent(pathname)}`);
  });

  it("never mounts protected content while unresolved or signed out and replaces the page with login", async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    renderPage();
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    await act(async () => finish(new Response(JSON.stringify({ user: null }))));
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/en/login?redirectTo=%2Fen%2Fusdt-exchange");
  });

  it("removes protected content as soon as logout is confirmed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ user }))));
    renderPage(user);
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event("alpha-auth-signed-out")));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/login?redirectTo=%2Fen%2Fusdt-exchange");
  });

  it("hides private content without replacing a confirmed sign-out navigation", async () => {
    navigation.pathname = "/ar/settings";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user })));
    renderPage(user);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => window.dispatchEvent(new CustomEvent("alpha-auth-signed-out", { detail: { navigationStarted: true } })));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(screen.getByText("Checking your account…")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not mount private content or redirect on a session outage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
    renderPage();
    await screen.findByText("Your account could not be verified. Please try again.");
    expect(privateMount).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps a confirmed user's page available through a transient outage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
    renderPage(user);
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it.each(["/en/news", "/ar/news"])("never mounts %s for a signed-out visitor", async pathname => {
    navigation.pathname = pathname;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ user: null })));
    renderPage();
    await waitFor(() => expect(replace).toHaveBeenCalled());
    const locale = pathname.startsWith("/ar/") ? "ar" : "en";
    expect(replace).toHaveBeenCalledWith(`/${locale}/login?redirectTo=${encodeURIComponent(pathname)}`);
    expect(privateMount).not.toHaveBeenCalled();
  });

  it.each(["/en", "/en/login", "/ar/register", "/en/privacy-policy"])("keeps public route %s accessible", async pathname => {
    navigation.pathname = pathname;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ user: null }))));
    renderPage();
    await act(async () => {});
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it("hides a recently checked page restored from back/forward cache until the session is verified", async () => {
    let finish!: (value: Response) => void;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ user })))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    renderPage(user);
    await act(async () => {});
    act(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Private trade history")).toBeNull();
    await act(async () => finish(new Response(JSON.stringify({ user: null }))));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/en/login?redirectTo=%2Fen%2Fusdt-exchange"));
    expect(screen.queryByText("Private trade history")).toBeNull();
  });

  it("clears the account when another tab signs out", async () => {
    const channel: { onmessage: ((event: { data: string }) => void) | null; postMessage: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } = {
      onmessage: null, postMessage: vi.fn(), close: vi.fn(),
    };
    vi.stubGlobal("BroadcastChannel", class {
      constructor() { return channel; }
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ user }))));
    renderPage(user);
    await act(async () => {});
    act(() => channel.onmessage?.({ data: "signed-out" }));
    expect(screen.queryByText("Private trade history")).toBeNull();
    expect(replace).toHaveBeenCalledWith("/en/login?redirectTo=%2Fen%2Fusdt-exchange");
    expect(channel.postMessage).not.toHaveBeenCalled();
  });

  it("keeps an active workspace mounted during ordinary account refreshes", async () => {
    let finish!: (value: Response) => void;
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ user })))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; })));
    renderPage(user);
    await act(async () => {});
    act(() => window.dispatchEvent(new Event("alpha-auth-changed")));
    expect(screen.getByText("Private trade history")).toBeTruthy();
    await act(async () => finish(new Response(JSON.stringify({ user }))));
    expect(screen.getByText("Private trade history")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
