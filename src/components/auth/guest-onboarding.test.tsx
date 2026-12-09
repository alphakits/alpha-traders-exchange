import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GuestOnboarding } from "@/components/auth/guest-onboarding";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  replace: vi.fn(),
  useOptionalCanonicalSession: vi.fn(),
  getCurrentSessionUser: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: mocks.getCurrentSessionUser }));
vi.mock("@/lib/phone-verification-delivery", () => ({ getPhoneVerificationChannels: () => ({ whatsapp: true, sms: false }) }));
vi.mock("@/lib/seo", () => ({ buildPageMetadata: vi.fn() }));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("@/components/auth/canonical-session-provider", () => ({
  useOptionalCanonicalSession: mocks.useOptionalCanonicalSession,
}));

describe("GuestOnboarding canonical session refresh", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.refresh.mockResolvedValue(undefined);
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh });
  });

  it("does not offer buyer activation or guest mode to an existing buyer", () => {
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "buyer", roles: ["buyer"], sellerStatus: "buyer" } });
    render(<GuestOnboarding locale="en" phoneVerificationEnabled />);
    expect(screen.getByRole("heading", { name: "Buyer access" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Become a Buyer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue as Buyer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue as Guest" })).toBeNull();
  });

  it.each(["en", "ar"] as const)("returns new and existing buyers to localized onboarding after WhatsApp verification in %s", async locale => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    const { default: OnboardingPage } = await import("@/app/[locale]/onboarding/page");
    try {
      for (const role of ["guest", "buyer"] as const) {
        mocks.getCurrentSessionUser.mockResolvedValue({
          id: "buyer-test", role, roles: [role], sellerStatus: "buyer",
          ...(role === "buyer" ? { onboardingSelection: "buyer", verifiedPhone: "+972501234567", phoneVerifiedAt: "2026-10-01T10:00:00Z" } : {}),
        });
        const page = render(await OnboardingPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }));
        const link = screen.getByRole("link", { name: locale === "ar" ? "توثيق رقم واتساب" : "Verify WhatsApp number" });
        const url = new URL(link.getAttribute("href")!, "https://example.test");
        expect(url.pathname).toBe(`/${locale}/verify-account`);
        expect(url.searchParams.get("redirectTo")).toBe(`/${locale}/onboarding?mode=manage`);
        const buyer = within(link.closest("article")!);
        expect(buyer.getByText(locale === "ar" ? /واتساب أو واتساب للأعمال/ : /WhatsApp or WhatsApp Business/)).toBeTruthy();
        expect(buyer.queryByRole("button", { name: locale === "ar" ? "المتابعة كمشتري" : "Continue as Buyer" })).toBeNull();
        if (role === "buyer") expect(buyer.getByRole("button", { name: locale === "ar" ? "فتح مساحة المشتري" : "Open buyer workspace" })).toBeTruthy();
        page.unmount();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the current account proof after verification and restores the normal buyer action", () => {
    const page = render(<GuestOnboarding locale="en" phoneVerificationEnabled whatsappVerificationRequired />);
    expect(screen.getByRole("link", { name: "Verify WhatsApp number" })).toBeTruthy();
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: {
      role: "buyer", roles: ["buyer"], sellerStatus: "buyer", whatsappPhoneVerified: true,
    } });
    page.rerender(<GuestOnboarding locale="en" phoneVerificationEnabled whatsappVerificationRequired />);
    expect(screen.queryByRole("link", { name: "Verify WhatsApp number" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open buyer workspace" })).toBeTruthy();
  });

  it("lets an existing student continue learning without activating the same role", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "student", roles: ["student"], sellerStatus: "buyer" } });
    render(<GuestOnboarding locale="en" phoneVerificationEnabled />);
    expect(screen.getByRole("heading", { name: "Become a Buyer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Become a Student" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue as Guest" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue learning" }));
    expect(mocks.replace).toHaveBeenCalledWith("/academy");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves both active roles for a buyer who is also a student", () => {
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "buyer", roles: ["buyer", "student"], sellerStatus: "buyer" } });
    render(<GuestOnboarding locale="en" phoneVerificationEnabled />);
    expect(screen.getByRole("button", { name: "Open buyer workspace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue learning" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Continue as Buyer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Become a Student" })).toBeNull();
  });

  it("uses the current guest role over stale buyer props", () => {
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "guest", roles: ["guest"], sellerStatus: "buyer" } });
    render(<GuestOnboarding locale="ar" isBuyer isStudent phoneVerificationEnabled />);
    expect(screen.getByRole("heading", { name: "كن مشتريًا" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "تفعيل دور الطالب" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "صلاحية المشتري" })).toBeNull();
  });

  it.each(["pending_seller_approval", "suspended"])("does not offer a fresh seller application to a %s account", sellerStatus => {
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "buyer", roles: ["buyer"], sellerStatus } });
    render(<GuestOnboarding locale="en" phoneVerificationEnabled />);
    const seller = within(screen.getByRole("heading", { name: "Seller account" }).closest("article")!);
    expect(seller.queryAllByRole("textbox")).toHaveLength(0);
    if (sellerStatus === "suspended") {
      expect(seller.getByText(/New listings are paused/)).toBeTruthy();
      fireEvent.click(seller.getByRole("button", { name: "Open seller dashboard" }));
      expect(mocks.replace).toHaveBeenCalledWith("/dashboard/seller");
    } else expect(seller.getByText("Your application is under review.")).toBeTruthy();
  });

  it("shows administration access when roles change while setup is open", () => {
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "buyer", roles: ["buyer"], sellerStatus: "buyer" } });
    const page = render(<GuestOnboarding locale="en" isBuyer phoneVerificationEnabled />);
    mocks.useOptionalCanonicalSession.mockReturnValue({ refresh: mocks.refresh, user: { role: "owner", roles: ["owner"], sellerStatus: "buyer" } });
    page.rerender(<GuestOnboarding locale="en" isBuyer phoneVerificationEnabled />);
    expect(screen.queryByRole("heading", { name: "Buyer access" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Become a Student" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open dashboard" }));
    expect(mocks.replace).toHaveBeenCalledWith("/admin/alpha-exchange");
  });

  it.each([true, false])("explains phone verification according to the enabled setting %s", phoneVerificationEnabled => {
    render(<GuestOnboarding locale="en" phoneVerificationEnabled={phoneVerificationEnabled} />);
    const buyer = within(screen.getByRole("heading", { name: "Become a Buyer" }).closest("article")!);
    if (phoneVerificationEnabled) {
      expect(buyer.queryByText(/Phone verification is off/)).toBeNull();
      expect(buyer.getByText(/Verify your phone before using Alpha Exchange/)).toBeTruthy();
    } else expect(buyer.getByText(/Phone verification is off/)).toBeTruthy();
  });

  it("refreshes the canonical session before navigating after buyer activation", async () => {
    const sequence: string[] = [];
    mocks.refresh.mockImplementation(async () => { sequence.push("refresh"); });
    mocks.replace.mockImplementation(() => { sequence.push("navigate"); });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    }));

    render(<GuestOnboarding locale="en" phoneVerificationEnabled />);
    const buyerCard = screen.getByRole("heading", { name: "Become a Buyer" }).closest("article");
    expect(buyerCard).not.toBeNull();
    const buyer = within(buyerCard!);
    fireEvent.change(buyer.getByLabelText("First Name"), { target: { value: "Buyer" } });
    fireEvent.change(buyer.getByLabelText("Last Name"), { target: { value: "User" } });
    fireEvent.click(buyer.getByRole("button", { name: "Continue as Buyer" }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledWith({ force: true }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/usdt-exchange"));
    expect(sequence).toEqual(["refresh", "navigate"]);
  });

  it("requires and submits WhatsApp for an existing buyer seller application", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ destination: "/usdt-exchange#seller-application" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GuestOnboarding locale="ar" isBuyer phoneVerificationEnabled={false} />);
    const sellerCard = screen.getByRole("heading", { name: "التقدّم للحصول على صفة بائع" }).closest("article");
    expect(sellerCard).not.toBeNull();
    const sellerApplication = within(sellerCard!);
    const submitButton = sellerApplication.getByRole("button", { name: "تقديم طلب البائع" });

    expect(submitButton.hasAttribute("disabled")).toBe(true);
    fireEvent.change(sellerApplication.getByLabelText("رقم واتساب المطلوب"), { target: { value: "0501234567" } });
    fireEvent.click(sellerApplication.getByRole("button", { name: "سحب من الصراف دون بطاقة" }));
    expect(submitButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(submitButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/alpha-exchange/seller-application",
      expect.objectContaining({ method: "POST" }),
    ));
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(request.body))).toMatchObject({
      whatsappNumber: "0501234567",
      preferredNetworks: ["Cardless Withdrawal"],
    });
  });
});

describe("marketplace buyer setup", () => {
  const pageFor = async (locale: string, listing = "listing-222") => {
    const { default: page } = await import("@/app/[locale]/onboarding/page");
    return page({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({ mode: "buyer", listing }) });
  };

  it.each([["en", "guest"], ["ar", "student"]] as const)("shows only activation after a previous choice and returns to the card in %s", async (locale, role) => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "false");
    const replace = vi.fn();
    const original = window.location;
    const user = { role, roles: [role], emailVerified: true, sellerStatus: "buyer", onboardingSelection: role };
    mocks.getCurrentSessionUser.mockResolvedValue(user);
    mocks.useOptionalCanonicalSession.mockReturnValue({ user });
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, replace } });
    try {
      sessionStorage.setItem("post_onboarding_redirect", "/academy");
      const api = vi.fn().mockResolvedValueOnce(Response.json({ error: "Denied" }, { status: 403 }))
        .mockResolvedValueOnce(Response.json({ ok: true, user: { role: "buyer" } }));
      vi.stubGlobal("fetch", api);
      render(await pageFor(locale));
      expect(screen.getAllByRole("article")).toHaveLength(1);
      const fields = screen.getAllByRole("textbox");
      fireEvent.change(fields[0], { target: { value: "Sample" } });
      fireEvent.change(fields[1], { target: { value: "Buyer" } });
      const activate = screen.getByRole("button", { name: locale === "ar" ? "المتابعة كمشتري" : "Continue as Buyer" });
      fireEvent.click(activate);
      await screen.findByRole("alert");
      expect(replace).not.toHaveBeenCalled();
      fireEvent.click(activate);
      await waitFor(() => expect(replace).toHaveBeenCalledWith(`/${locale}/usdt-exchange?buyerListing=listing-222`));
      expect(sessionStorage.getItem("post_onboarding_redirect")).toBeNull();
      expect(api).toHaveBeenCalledWith("/api/auth/onboarding/buyer/activate", expect.objectContaining({ method: "POST" }));
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      sessionStorage.removeItem("post_onboarding_redirect");
    }
  });

  it("uses only internal destinations and rechecks sign-in, verification and an already active role", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "false");
    try {
      const account = { role: "buyer", roles: ["buyer"], emailVerified: true };
      mocks.getCurrentSessionUser.mockResolvedValue(null);
      await expect(pageFor("ar")).rejects.toMatchObject({ digest: expect.stringContaining("/ar/login?redirectTo=%2Far%2Fonboarding%3Fmode%3Dbuyer%26listing%3Dlisting-222") });
      mocks.getCurrentSessionUser.mockResolvedValue({ ...account, emailVerified: false });
      await expect(pageFor("en")).rejects.toMatchObject({ digest: expect.stringContaining("/en/verify-account?redirectTo=%2Fen%2Fonboarding%3Fmode%3Dbuyer%26listing%3Dlisting-222") });
      mocks.getCurrentSessionUser.mockResolvedValue(account);
      await expect(pageFor("en", "//outside.test")).rejects.toMatchObject({ digest: expect.stringContaining("/en/usdt-exchange;") });
      await expect(pageFor("ar")).rejects.toMatchObject({ digest: expect.stringContaining("/ar/usdt-exchange?buyerListing=listing-222") });
      vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
      await expect(pageFor("en")).rejects.toMatchObject({ digest: expect.stringContaining("/en/verify-account?redirectTo=") });
    } finally { vi.unstubAllEnvs(); }
  });
});
