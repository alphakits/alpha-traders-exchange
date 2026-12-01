import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccountNotificationPreferences } from "./account-notification-preferences";

vi.mock("@/components/auth/canonical-session-provider", () => ({
  useCanonicalSession: () => ({ user: { id: "owner" }, isResolving: false }),
}));

const existing = () => ({
  inApp: true, email: false, browserPush: false, browserPushAdminAlerts: true,
  browserPushTradeUpdates: false, browserPushChatMessages: true,
  browserPushListings: true, browserPushFeedback: true,
});
const focus = {
  browserPushTradeUpdates: true, browserPushChatMessages: false,
  browserPushListings: false, browserPushFeedback: false,
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(["en", "ar"] as const)("saves only the explicitly selected trade-focus categories in %s", async locale => {
  let saved = existing();
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") saved = { ...saved, ...JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({ preferences: saved }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AccountNotificationPreferences locale={locale} />);
  fireEvent.click(await screen.findByRole("button", { name: locale === "ar" ? "التركيز على الصفقات والطلبات" : "Focus on trades and requests" }));
  // The preset is a draft choice until the account owner saves it.
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "حفظ التفضيلات" : "Save Preferences" }));
  await screen.findByText(locale === "ar" ? "تم تحديث تفضيلات الإشعارات." : "Notification preferences updated.");
  const patches = fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(patches).toHaveLength(1);
  expect(JSON.parse(String(patches[0][1]?.body))).toEqual(focus);
  expect(patches[0][1]?.headers).toEqual(expect.objectContaining({ "x-alpha-expected-user-id": "owner" }));
  expect(saved).toMatchObject({ inApp: true, email: false, browserPush: false, browserPushAdminAlerts: true, ...focus });
});

it("keeps controls locked after a response that does not confirm the requested categories", async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ preferences: existing() }), { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  render(<AccountNotificationPreferences locale="en" />);
  fireEvent.click(await screen.findByRole("button", { name: "Focus on trades and requests" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Preferences" }));
  await screen.findByText("Notification changes could not be confirmed. Reload saved preferences before making another change.");
  expect(screen.queryByText("Notification preferences updated.")).toBeNull();
  expect((screen.getByRole("button", { name: "Save Preferences" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("button", { name: "Focus on trades and requests" }).closest("fieldset")?.disabled).toBe(true);
});

it("allows an individual category to be restored without changing another channel", async () => {
  const saved = { ...existing(), ...focus };
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") Object.assign(saved, JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ preferences: saved }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<AccountNotificationPreferences locale="en" />);
  fireEvent.click(await screen.findByRole("checkbox", { name: "Trade Room messages" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Preferences" }));
  await screen.findByText("Notification preferences updated.");
  const patch = fetcher.mock.calls.find(([, init]) => init?.method === "PATCH");
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ browserPushChatMessages: true });
  expect(saved.browserPush).toBe(false);
});

it("does not offer a preset when its stored categories are missing or malformed", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ preferences: { ...existing(), browserPushFeedback: "false" } }), { status: 200 })));
  render(<AccountNotificationPreferences locale="en" />);
  await waitFor(() => expect(screen.getByRole("checkbox", { name: "In-app" })).toBeTruthy());
  expect(screen.queryByRole("button", { name: "Focus on trades and requests" })).toBeNull();
});
