import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ push: vi.fn(), search: new URLSearchParams() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({ useSearchParams: () => mocks.search }));
vi.mock("@/i18n/navigation", () => ({ Link: () => null, useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/components/account/user-safety-actions", () => ({ UserSafetyActions: () => null }));
vi.mock("@/lib/trade-room-analytics", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/trade-room-analytics")>(),
  sendTradeRoomUxEvent: vi.fn(),
}));
import { TradeRoomPage } from "./trade-room-page";
import { CanonicalSessionProvider, useCanonicalSession } from "@/components/auth/canonical-session-provider";
import type { ClientSessionUser } from "@/lib/client-session-user";

const room = {
  request: { id: "request-1", tradeId: "trade-1", buyerId: "buyer-1", sellerId: "seller-1", status: "review_open",
    paymentMethod: "Cardless ATM Withdrawal", usdtAmount: "100", fiatAmount: "320", network: "TRC20", currency: "ILS",
    completedAt: "2026-09-21T00:00:00.000Z", createdAt: "2026-09-21T00:00:00.000Z", updatedAt: "2026-09-21T00:00:00.000Z",
    timeline: [], messages: [],
  },
  listing: null, counterpart: { buyerName: "Buyer", sellerName: "Seller" }, messages: [],
  poke: { available: false, canPoke: false, cooldownUntil: null, cooldownRemainingSeconds: 0, counterpartRole: "seller" },
  sellerCommissionDueCount: 0, sellerCommissionDueAmount: 0, hasOpenDispute: false, canOpenDispute: false,
};
const saved = { review: { id: "review-request-1", tradeId: "trade-1", buyerId: "buyer-1", sellerId: "seller-1",
  rating: 5, comment: "Done", createdAt: "2026-09-21T00:00:01.000Z", updatedAt: "2026-09-21T00:00:01.000Z" } };

beforeEach(() => {
  mocks.push.mockClear();
  window.sessionStorage.clear();
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  window.scrollTo = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Trade Room guidance while composing a message", () => {
  async function renderRoomWithQueuedGuidance() {
    const pendingFrames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      pendingFrames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => pendingFrames.delete(id));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({
      ...room,
      request: { ...room.request, status: "accepted", paymentMethod: "Face-to-Face (Meet in Person)" },
    }))));
    render(<TradeRoomPage locale="en" requestId="request-1" actor={{ id: "buyer-1", role: "buyer", fullName: "Buyer" }} />);
    const draft = await screen.findByPlaceholderText("Type a message...") as HTMLTextAreaElement;
    await waitFor(() => expect(pendingFrames.size).toBeGreaterThan(0));
    const flushFrames = () => act(async () => {
      const callbacks = [...pendingFrames.values()];
      pendingFrames.clear();
      for (const callback of callbacks) callback(performance.now());
    });
    return { draft, flushFrames, pendingFrames };
  }

  it("yields to chat focus acquired after automatic guidance was scheduled", async () => {
    const { draft, flushFrames } = await renderRoomWithQueuedGuidance();
    // Programmatic focus, keyboard navigation, and assistive input need not
    // emit pointerdown or keydown before the queued animation frame runs.
    draft.focus();
    fireEvent.change(draft, { target: { value: "Keep my message and cursor" } });
    await flushFrames();
    expect(document.activeElement).toBe(draft);
    expect(draft.value).toBe("Keep my message and cursor");
    expect((screen.getByRole("button", { name: "Send Message" }) as HTMLButtonElement).disabled).toBe(false);
  });

  describe("protected chat link", () => {
    let previousUrl: string;
    beforeEach(() => {
      previousUrl = window.location.href;
      mocks.search.set("action", "open-trade");
      window.history.replaceState(null, "", "/en/trade-room/request-1?action=open-trade#chat");
    });
    afterEach(() => {
      mocks.search.delete("action");
      window.history.replaceState(null, "", previousUrl);
      vi.restoreAllMocks();
    });

    it("reveals the linked chat after neutral body focusin while the guidance frame is queued", async () => {
      const { flushFrames } = await renderRoomWithQueuedGuidance();
      const chat = document.getElementById("chat");
      expect(chat?.isConnected).toBe(true);
      expect(document.activeElement).toBe(document.body);
      fireEvent.focusIn(document.body);
      await flushFrames();
      expect(document.activeElement).toBe(chat);
    });

    async function refuseFirstChatFocus() {
      vi.spyOn(document, "hasFocus").mockReturnValue(true);
      const frames = await renderRoomWithQueuedGuidance();
      const chat = document.getElementById("chat")!;
      expect(chat.isConnected).toBe(true);
      expect(document.visibilityState).toBe("visible");
      const focus = vi.spyOn(chat, "focus").mockImplementationOnce(() => {});
      await frames.flushFrames();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(document.body);
      expect(frames.pendingFrames.size).toBe(1);
      return { ...frames, chat, focus };
    }

    it("recovers from silent focus refusal on the next frame without another event", async () => {
      const { chat, focus, flushFrames, pendingFrames } = await refuseFirstChatFocus();
      await flushFrames();
      expect(focus).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(chat);
      expect(pendingFrames.size).toBe(0);
    });

    it("stops scheduling frames after repeated silent focus refusal", async () => {
      const { focus, flushFrames, pendingFrames } = await refuseFirstChatFocus();
      focus.mockImplementation(() => {});
      await flushFrames();
      expect(focus).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(document.body);
      expect(pendingFrames.size).toBe(0);
    });

    it("cancels the silent focus refusal retry when the editor takes focus", async () => {
      const { draft, focus, flushFrames, pendingFrames } = await refuseFirstChatFocus();
      draft.focus();
      expect(pendingFrames.size).toBe(0);
      await flushFrames();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(draft);
    });
  });
});

describe.each(["Bank Transfer", "Cardless ATM Withdrawal", "Face-to-Face (Meet in Person)"])("completed %s trade review UI", (method) => {
  beforeEach(() => { room.request.paymentMethod = method; });
  it("keeps the completed trade and written review visible when session recovery fails", async () => {
    const seller: ClientSessionUser = {
      id: "seller-1", fullName: "Seller", email: "seller@example.test", role: "approved_seller", sellerStatus: "approved_seller",
      whatsappNumber: "", preferredNetworks: [], profilePhotoUrl: "", languages: [], bio: "", onlineStatus: "online", createdAt: "2026-01-01",
    };
    let sessionReads = 0;
    const fetchMock = vi.fn((url: string) => Promise.resolve(url === "/api/auth/me"
      ? ++sessionReads === 1 ? Response.json({ user: seller }) : Response.json({ error: "unavailable" }, { status: 503 })
      : Response.json(room)));
    vi.stubGlobal("fetch", fetchMock);
    function SessionCheck() {
      const { refresh, user, error } = useCanonicalSession();
      return <><output>{user ? error ? "Reconnecting" : "Signed in" : "Login"}</output>
        <button onClick={() => void refresh({ background: true })}>Check connection</button></>;
    }
    render(<CanonicalSessionProvider initialSessionUser={seller}>
      <SessionCheck />
      <TradeRoomPage locale="en" requestId="request-1" actor={{ id: "seller-1", role: "approved_seller", fullName: "Seller" }} />
    </CanonicalSessionProvider>);
    await screen.findByRole("button", { name: "Return home" });
    fireEvent.click(screen.getByText("Review buyer"));
    fireEvent.change(screen.getByLabelText("Buyer feedback"), { target: { value: "Review stays here" } });
    await act(async () => { fireEvent.click(screen.getByText("Check connection")); });
    expect(screen.getByText("Reconnecting")).toBeTruthy();
    expect(screen.queryByText("Login")).toBeNull();
    expect((screen.getByLabelText("Buyer feedback") as HTMLTextAreaElement).value).toBe("Review stays here");
    expect(screen.getByRole("button", { name: "Return home" })).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("/trade-room/"))).toHaveLength(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("leaves the review form and returns to the market even when subsequent room reads never finish", async () => {
    let roomReads = 0;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url.endsWith("/review")) return Promise.resolve(Response.json(saved));
      if (url.includes("/trade-room/")) return ++roomReads === 1 ? Promise.resolve(Response.json(room)) : new Promise(() => {});
      return Promise.resolve(Response.json({ notifications: [] }));
    }));
    render(<TradeRoomPage locale="en" requestId="request-1" actor={{ id: "buyer-1", role: "buyer", fullName: "Buyer" }} />);
    fireEvent.change(await screen.findByPlaceholderText("Share your seller feedback..."), { target: { value: "Done" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Rating" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Submit Rating" })).toBeNull());
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/usdt-exchange"), { timeout: 3500 });
    expect(roomReads).toBe(1);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/notifications"))).toBe(false);
  });

  it("lets the seller review the buyer or return home without redirecting completed trades", async () => {
    const sellerReview = { reviewerUserId: "seller-1", rating: 5, comment: "Prompt buyer", createdAt: "2026-09-21T00:00:02.000Z" };
    const fetchMock = vi.fn((url: string) => Promise.resolve(Response.json(url.endsWith("/review") ? { sellerBuyerReview: sellerReview } : room)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeRoomPage locale="en" requestId="request-1" actor={{ id: "seller-1", role: "approved_seller", fullName: "Seller" }} />);
    const home = await screen.findByRole("button", { name: "Return home" });
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Review buyer"));
    fireEvent.change(screen.getByLabelText("Buyer feedback"), { target: { value: "Prompt buyer" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit buyer review" }));
    await screen.findByText(/Your buyer review is saved/);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("/trade-room/"))).toHaveLength(1);
    fireEvent.click(home);
    expect(mocks.push).toHaveBeenCalledWith("/usdt-exchange");
  });

  it("keeps the written feedback and re-enables submission after a database failure", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url.endsWith("/review")
      ? Response.json({ error: "Query read timeout" }, { status: 503 })
      : Response.json(room))));
    render(<TradeRoomPage locale="en" requestId="request-1" actor={{ id: "buyer-1", role: "buyer", fullName: "Buyer" }} />);
    const comment = await screen.findByPlaceholderText("Share your seller feedback...") as HTMLTextAreaElement;
    fireEvent.change(comment, { target: { value: "Done" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit Rating" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Submit Rating" }) as HTMLButtonElement).disabled).toBe(false));
    expect(comment.value).toBe("Done");
    expect(mocks.push).not.toHaveBeenCalled();
  });
});


describe("review save receipt verification", () => {
  it.each([
    { side: "buyer", defect: "rating", change: { rating: 1 } },
    { side: "buyer", defect: "comment", change: { comment: "An older review" } },
    { side: "buyer", defect: "seller", change: { sellerId: "another-seller" } },
    { side: "buyer", defect: "timestamp", change: { updatedAt: "invalid" } },
    { side: "seller", defect: "rating", change: { rating: 1 } },
    { side: "seller", defect: "comment", change: { comment: "An older review" } },
    { side: "seller", defect: "timestamp", change: { createdAt: "invalid" } },
  ])("retains the $side feedback for a mismatched $defect receipt", async ({ side, change }) => {
    const isSeller = side === "seller";
    const payload = isSeller
      ? { sellerBuyerReview: { reviewerUserId: "seller-1", rating: 5, comment: "Written feedback", createdAt: saved.review.createdAt, ...change } }
      : { review: { ...saved.review, comment: "Written feedback", ...change } };
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(Response.json(url.endsWith("/review") ? payload : room))));
    render(<TradeRoomPage locale="en" requestId="request-1" actor={isSeller
      ? { id: "seller-1", role: "approved_seller", fullName: "Seller" }
      : { id: "buyer-1", role: "buyer", fullName: "Buyer" }} />);
    if (isSeller) {
      await screen.findByRole("button", { name: "Return home" });
      fireEvent.click(screen.getByText("Review buyer"));
    }
    const comment = (isSeller
      ? screen.getByLabelText("Buyer feedback")
      : await screen.findByPlaceholderText("Share your seller feedback...")) as HTMLTextAreaElement;
    fireEvent.change(comment, { target: { value: "Written feedback" } });
    const buttonName = isSeller ? "Submit buyer review" : "Submit Rating";
    fireEvent.click(screen.getByRole("button", { name: buttonName }));
    await screen.findAllByText(/Could not confirm your review was saved/);
    expect(comment.value).toBe("Written feedback");
    expect((screen.getByRole("button", { name: buttonName }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Your buyer review is saved/)).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });
});
