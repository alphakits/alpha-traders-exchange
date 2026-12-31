import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimsPublication, delayedClaims } from "@/test/delayed-claims-fixture";
import { EventCard } from "./news-event-card";
import { NewsPage } from "./news-page";
import type { NewsEvent, NewsFeed } from "@/lib/economic-news/model";

const navigation = vi.hoisted(() => ({ replace: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));
vi.mock("@/i18n/navigation", () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/auth/canonical-session-provider", () => ({ useCanonicalSession: () => session }));
const now = Date.parse("2026-09-23T12:00:00Z");
const event: NewsEvent = {
  id: "te-1", providerId: "1", title: "CPI m/m", titleAr: "مؤشر أسعار المستهلكين", scheduledAt: "2026-09-23T12:30:00Z",
  actual: null, previous: "0.2%", forecast: "0.3%", revised: null, reference: null, currency: "USD", impact: "high",
  providerUpdatedAt: "2026-09-23T11:59:00Z", syncedAt: new Date(now).toISOString(), source: "BLS", sourceUrl: "https://www.bls.gov/", timing: "exact", kind: "release",
};
const feed: NewsFeed = { status: "ready", updatedAt: new Date(now).toISOString(), provider: "Trading Economics", events: [event] };
const preparingFeed: NewsFeed = { status: "not_configured", updatedAt: null, provider: null, events: [] };

describe("USD News page", () => {
  it.each([["live",30_000],["weekly",15_000],["unconfigured",300_000]] as const)(
    "rechecks an embedded %s snapshot immediately on a late mount", async (mode, age) => {
      vi.setSystemTime(now + age);
      const initial = mode === "weekly" ? {...feed, mode:"weekly" as const} : mode === "live" ? feed : preparingFeed;
      render(<NewsPage embedded locale="en" initialFeed={initial} initialNow={now} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(fetch).toHaveBeenCalledOnce();
    });

  it("loads the USD calendar when opened without presenting a failed snapshot", async () => {
    render(<NewsPage embedded loadOnMount locale="en" initialFeed={preparingFeed} initialNow={now} />);
    expect(screen.getByRole("status").textContent).toContain("Loading USD news");
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith("/api/news",expect.objectContaining({cache:"no-store"}));
    expect(screen.queryByText(/Loading USD news/)).toBeNull();
    expect(screen.getAllByText(event.title).length).toBeGreaterThan(0);
  });

  it("uses the time left on a fresh embedded snapshot and pauses in a hidden tab", async () => {
    vi.setSystemTime(now + 16_000);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      render(<NewsPage embedded locale="en" initialFeed={feed} initialNow={now} />);
      expect(fetch).not.toHaveBeenCalled();
      visibility.mockReturnValue("hidden");
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(fetch).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      await act(async () => { fireEvent(document, new Event("visibilitychange")); });
      expect(fetch).toHaveBeenCalledOnce();
    } finally { visibility.mockRestore(); }
  });

  it("does not restart the live cadence on a later mount", async () => {
    vi.setSystemTime(now + 16_000);
    render(<NewsPage embedded locale="en" initialFeed={feed} initialNow={now} />);
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetch).toHaveBeenCalledOnce();
  });

  beforeEach(() => {
    session.user = null;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response(JSON.stringify(feed))));
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.restoreAllMocks(); });
  it.each(["en", "ar"] as const)("embeds a single subordinate calendar and preserves long results in %s", locale => {
    const actual = "-12.34567890123456789%";
    const past = { ...event, scheduledAt: "2026-09-23T11:30:00Z", actual };
    render(<NewsPage embedded locale={locale} initialFeed={{ ...feed, events: [past] }} initialNow={now} />);
    const calendar = screen.getByRole("heading", { level: 2 });
    expect(calendar.textContent).toBe(locale === "en" ? "USD news" : "أخبار الدولار");
    expect(calendar.closest("[dir]")?.getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(calendar.closest(".section-container")).toBeNull();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    const day = screen.getByRole("region");
    expect(within(day).getByRole("heading", { level: 3 })).toBeTruthy();
    expect(within(day).getByRole("heading", { level: 4 })).toBeTruthy();
    fireEvent.click(day.querySelector("summary")!);
    expect(day.querySelector("dl[data-long] dd bdi[dir='ltr']")?.textContent).toBe(actual);
  });
  it.each(["en", "ar"] as const)("explains an officially unpublished result without showing a pending or numeric reading in %s", locale => {
    const resultUnavailable = { en: "BLS could not publish the annual comparison.", ar: "تعذر على مكتب إحصاءات العمل نشر المقارنة السنوية." };
    const unavailable = { ...event, scheduledAt: "2026-09-22T12:30:00Z", publishedAt: "2026-09-22T12:30:00Z", resultUnavailable, forecast: null };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, mode: "weekly", events: [unavailable] }} initialNow={now} />);
    const card = document.querySelector("article")!;
    expect(card.querySelector("summary")?.textContent).toContain(locale === "en" ? "Not published by source" : "لم ينشر المصدر النتيجة");
    fireEvent.click(card.querySelector("summary")!);
    expect(card.textContent).toContain(resultUnavailable[locale]);
    expect(card.querySelector("dd")?.textContent).toBe(locale === "en" ? "Not published" : "لم تُنشر");
    expect(card.querySelector("[data-result-tone]")).toBeNull();
    expect(card.textContent).not.toContain(locale === "en" ? "The result will appear" : "ستظهر النتيجة");
  });
  it.each(["en", "ar"] as const)("uses consistent result colors in closed and opened cards in %s", locale => {
    const past = "2026-09-22T12:30:00Z";
    const events = [
      { ...event, id: "te-30", scheduledAt: past, title: "Trade balance", actual: "-105.6B" },
      { ...event, id: "te-31", scheduledAt: past, title: "Initial jobless claims", actual: "197K", forecast: null, previous: "197K", revised: "199K" },
      { ...event, id: "te-32", scheduledAt: past, title: "Nonfarm payrolls", actual: "29K", forecast: null, previous: "162K", revised: "133K" },
      { ...event, id: "te-33", scheduledAt: past, actual: "0%", forecast: "0%", previous: "0%" },
      { ...event, id: "te-34", scheduledAt: past, actual: "+0.2%" },
      event,
    ];
    render(<NewsPage locale={locale} initialFeed={{ ...feed, events }} initialNow={now} />);
    for (const [id, tone] of [["30", "negative"], ["31", "positive"], ["32", "negative"], ["33", "neutral"], ["34", "positive"]]) {
      const card = document.getElementById(`event-te-${id}`)!;
      expect(card.querySelector("summary [data-result-tone]")?.getAttribute("data-result-tone")).toBe(tone);
      fireEvent.click(card.querySelector("summary")!);
      expect(card.querySelector("dd")?.getAttribute("data-result-tone")).toBe(tone);
      expect(card.querySelectorAll("dd[data-result-tone]").length).toBe(1);
    }
    expect(document.querySelector("#event-te-1 [data-result-tone]")).toBeNull();
    expect(document.querySelector("#event-te-31 summary")?.textContent).toContain(locale === "en" ? "Below revised previous" : "أقل من السابق المعدّل");
  });
  it.each(["en", "ar"] as const)("labels high impact, verification and the numerical comparison separately in %s", locale => {
    const past = { ...event, scheduledAt: "2026-09-22T12:30:00Z", actual: "0.5%" };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, events: [past] }} initialNow={now} />);
    const summary = document.querySelector("article summary")!;
    expect(summary.querySelector('[data-impact="high"]')?.textContent).toBe(locale === "en" ? "High impact" : "تأثير مرتفع");
    expect(summary.querySelector('[data-status="released"]')?.textContent).toBe(locale === "en" ? "Confirmed result" : "نتيجة مؤكدة");
    const result = summary.querySelector('[data-result-tone="neutral"]')!;
    expect(result.textContent).toContain(locale === "en" ? "Above forecast" : "أعلى من المتوقع");
    expect(result.textContent).toContain(locale === "en" ? "Context dependent" : "يعتمد على السياق");
    expect([...result.querySelectorAll("bdi")].map(node => node.textContent)).toEqual(["0.5%", "0.3%"]);
    expect(summary.getAttribute("aria-describedby")).toContain(result.id);
    expect(summary.querySelector('[data-verdict="mixed"]')?.textContent).toBe(locale === "en" ? "Mixed implications" : "دلالات متباينة");
  });
  it("never previews an embargoed reading or a comparison before publication", () => {
    const embargoed = { ...event, scheduledAt: "2026-09-23T11:30:00Z", publishedAt: "2026-09-23T12:00:15Z", actual: "9.81%" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, events: [embargoed] }} initialNow={now} />);
    fireEvent.click(document.querySelector("article summary")!);
    expect(document.querySelector("article [data-result-tone]")).toBeNull();
    expect(document.querySelector("article")?.textContent).not.toContain("9.81%");
    expect(screen.getByText("Awaiting result").getAttribute("data-verdict")).toBe("pending");
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(screen.getByText("Confirmed result")).toBeTruthy();
    expect(document.querySelector("article dd")?.textContent).toBe("9.81%");
  });
  it.each(["en", "ar"] as const)("withholds the delayed claims revision on an already populated card in %s", locale => {
    const claims = delayedClaims.events[1];
    const release: NewsEvent = {
      ...claims, providerId: claims.id, currency: "USD", impact: "high", forecast: null,
      source: "U.S. Department of Labor", providerUpdatedAt: null, syncedAt: delayedClaims.verifiedAt,
    };
    const badge = locale === "en" ? "Includes a source revision." : "تتضمن البيانات مراجعة من المصدر.";
    const card = (at: number) => <EventCard event={release} locale={locale} timeZone="Asia/Jerusalem" now={at} weekly selected />;
    const { rerender } = render(card(claimsPublication - 1));
    const article = screen.getByRole("article");
    expect(article.textContent).toContain("199K");
    expect(article.textContent).not.toMatch(/194K|200K/);
    expect(article.textContent).not.toContain(badge);
    for (const at of [claimsPublication, claimsPublication + 1]) {
      rerender(card(at));
      expect(article.querySelector("summary")?.textContent).toContain("194K");
      expect(article.textContent).toContain("199K");
      expect(article.textContent).toContain("200K");
      expect(article.textContent).toContain(badge);
    }
  });
  it("does not compare incompatible or malformed numbers even in the expanded content", () => {
    const past = { ...event, scheduledAt: "2026-09-22T12:30:00Z", actual: "1,23%", forecast: "100%", previous: "10K" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, events: [past] }} initialNow={now} eventId={past.id} />);
    expect(document.querySelector("article")?.textContent).not.toMatch(/above|below|in line with/i);
    expect(document.querySelector("article dd")?.textContent).toBe("1,23%");
  });
  it.each(["en", "ar"] as const)("navigates all seven dates without filtering away the week or duplicating a deep link in %s", locale => {
    const monday = { ...event, id: "te-mon", scheduledAt: "2026-09-21T11:30:00Z", actual: "0.25%" };
    const later = { ...event, id: "te-later", scheduledAt: "2026-09-23T16:30:00Z" };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, events: [monday, event, later] }} initialNow={now} eventId={later.id} />);
    const strip = screen.getByRole("group", { name: locale === "en" ? "Jump to a day" : "انتقل إلى يوم" });
    const dates = within(strip).getAllByRole("button") as HTMLButtonElement[];
    expect(dates.map(button => button.querySelector("time")?.dateTime)).toEqual(
      ["2026-09-21", "2026-09-22", "2026-09-23", "2026-09-24", "2026-09-25", "2026-09-26", "2026-09-27"]
    );
    expect(dates.map(button => button.disabled)).toEqual([false, true, false, true, true, true, true]);
    expect(dates[2].getAttribute("aria-current")).toBe("date");
    expect(dates[2].getAttribute("aria-label")).toContain(locale === "en" ? "2 events" : "عدد الأحداث 2");
    fireEvent.click(dates[0]);
    expect(document.activeElement?.id).toBe("event-te-mon");
    fireEvent.click(dates[2]);
    expect(document.activeElement?.id).toBe("event-te-later");
    expect(document.querySelectorAll("article")).toHaveLength(3);
    expect(document.querySelectorAll("article details[open]")).toHaveLength(1);
  });
  it("updates a result color without closing the opened card", async () => {
    session.user = { id: "color-user" };
    const released = { ...event, title: "Initial jobless claims", scheduledAt: "2026-09-22T12:30:00Z", actual: "197K", forecast: "200K" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, events: [released] }} initialNow={now} />);
    fireEvent.click(document.querySelector("article summary")!);
    expect(document.querySelector("article dd")?.getAttribute("data-result-tone")).toBe("positive");
    expect(screen.getByText("Stronger jobs reading").getAttribute("data-verdict")).toBe("positive");
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ ...feed, events: [{ ...released, actual: "210K" }] })));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh news" })); });
    expect(document.querySelector<HTMLDetailsElement>("article details")?.open).toBe(true);
    expect(document.querySelector("article dd")?.getAttribute("data-result-tone")).toBe("negative");
    expect(screen.getByText("Weaker jobs reading").getAttribute("data-verdict")).toBe("negative");
  });
  it.each(["en", "ar"] as const)("keeps Monday–Wednesday results and summaries visible on Thursday in %s", locale => {
    const thursday = Date.parse("2026-09-24T17:00:00Z");
    vi.setSystemTime(thursday);
    const monday = { ...event, id: "te-20", scheduledAt: "2026-09-21T12:30:00Z", actual: "0%" };
    const tuesday = { ...event, id: "official-fed-minutes-20260922", scheduledAt: "2026-09-22T18:00:00Z", kind: "speech" as const, actual: null,
      outcome: { en: "The minutes explain the earlier policy decision.", ar: "المحضر يشرح قرار السياسة السابق." }, publishedAt: "2026-09-22T18:00:00Z" };
    const wednesday = { ...event, id: "te-21", actual: "0.4%" };
    const friday = { ...event, id: "te-22", scheduledAt: "2026-09-25T12:30:00Z" };
    const previous = { ...event, id: "te-23", scheduledAt: "2026-09-14T12:30:00Z", actual: "0.2%" };
    const next = { ...event, id: "te-24", scheduledAt: "2026-09-28T12:30:00Z", actual: null, forecast: null };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, mode: "weekly", events: [previous, monday, tuesday, wednesday, friday, next] }} initialNow={thursday} />);
    expect([...document.querySelectorAll("article")].map(card => card.id)).toEqual(["event-te-20", "event-official-fed-minutes-20260922", "event-te-21", "event-te-22"]);
    expect(document.querySelector("#event-te-20 summary bdi[dir='ltr']")?.textContent).toBe("0%");
    expect(document.querySelector("#event-te-21 summary bdi[dir='ltr']")?.textContent).toBe("0.4%");
    const speech = document.getElementById("event-official-fed-minutes-20260922")!;
    expect(speech.textContent).toContain(locale === "en" ? "Summary available" : "صدر الملخص");
    fireEvent.click(speech.querySelector("summary")!);
    expect(speech.querySelector("details")?.open).toBe(true);
    expect(speech.textContent).toContain(tuesday.outcome[locale]);
    expect(speech.querySelector("dl")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Next week" : "الأسبوع القادم" }));
    expect([...document.querySelectorAll("article")].map(card => card.id)).toEqual(["event-te-24"]);
    expect(document.querySelector("article summary")?.textContent).toContain(locale === "en" ? "View expectations" : "عرض التوقعات");
    expect(document.querySelectorAll("article dd")[1].textContent).toBe(locale === "en" ? "Not available" : "غير متاح");
    expect(document.querySelectorAll("article dd")[2].textContent).toBe("0.2%");
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Previous week" : "الأسبوع السابق" }));
    expect([...document.querySelectorAll("article")].map(card => card.id)).toEqual(["event-te-23"]);
    expect(document.querySelector("article summary bdi[dir='ltr']")?.textContent).toBe("0.2%");
  });
  it("receives a midweek weekly-calendar result while the same event is open", async () => {
    const earlier = { ...event, actual: null, scheduledAt: "2026-09-21T12:30:00Z", forecast: null };
    const initial = { ...feed, mode: "weekly" as const, events: [earlier] };
    render(<NewsPage locale="en" initialFeed={initial} initialNow={now} />);
    fireEvent.click(document.querySelector("article summary")!);
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ ...initial,
      resultsVerifiedAt: new Date(now).toISOString(), events: [{ ...earlier, actual: "0%" }] })));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(document.querySelector<HTMLDetailsElement>("article details")?.open).toBe(true);
    expect(document.querySelector("article dd")?.textContent).toBe("0%");
    expect(screen.getByText(/Results checked:/)).toBeTruthy();
    expect(screen.queryByText("Result not added")).toBeNull();
  });
  it.each(["en", "ar"] as const)("shows exactly three non-overlapping calendar weeks with expandable results in %s", locale => {
    const events = [
      { ...event, id: "te-10", scheduledAt: "2026-09-14T12:30:00Z", actual: "0%" },
      { ...event, id: "te-11", scheduledAt: "2026-09-20T20:59:59Z", actual: "0.1%" },
      { ...event, id: "te-12", scheduledAt: "2026-09-20T21:00:00Z", actual: "0.2%" },
      event,
      { ...event, id: "te-13", scheduledAt: "2026-09-27T21:00:00Z" },
      { ...event, id: "te-14", scheduledAt: "2026-10-04T20:59:59Z" },
      { ...event, id: "te-15", scheduledAt: "2026-10-04T21:00:00Z" },
    ];
    render(<NewsPage locale={locale} initialFeed={{ ...feed, events }} initialNow={now} />);
    const labels = locale === "ar" ? ["هذا الأسبوع", "الأسبوع القادم", "الأسبوع السابق"] : ["This week", "Next week", "Previous week"];
    const controls = within(screen.getByRole("group", { name: locale === "ar" ? "عرض الأخبار" : "News view" })).getAllByRole("button");
    expect(controls.map((button) => button.textContent)).toEqual(labels);
    const ids = () => [...document.querySelectorAll("article")].map((card) => card.id);
    expect(ids()).toEqual(["event-te-12", "event-te-1"]);
    fireEvent.click(controls[1]);
    expect(ids()).toEqual(["event-te-13", "event-te-14"]);
    fireEvent.click(controls[2]);
    expect(ids()).toEqual(["event-te-10", "event-te-11"]);
    expect(screen.queryByRole("link", { name: /Next release|الخبر القادم/ })).toBeNull();
    const details = document.querySelector("article details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(true);
    expect(details.querySelector("dd")?.textContent).toBe("0%");
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(false);
  });
  it("opens a previous-week deep link with its results and hides it when another week is chosen", () => {
    const past = { ...event, id: "te-10", scheduledAt: "2026-09-14T12:30:00Z", actual: "0%" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, events: [past, event] }} initialNow={now} eventId={past.id} />);
    expect(screen.getByRole("button", { name: "Previous week" }).getAttribute("aria-pressed")).toBe("true");
    expect((document.querySelector("article details") as HTMLDetailsElement).open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(document.querySelector("article")).toBeNull();
    expect(screen.getByText("No confirmed events have been added for next week yet.")).toBeTruthy();
  });
  it.each(["en", "ar"] as const)("shows the weekly calendar honestly without live controls in %s", async locale => {
    session.user = { id: "weekly-user" };
    const weekly: NewsFeed = { ...feed, mode: "weekly", updatedAt: new Date(now - 86_400_000).toISOString(),
      events: [{ ...event, forecast: null }], coverageEnd: new Date(now + 10 * 86_400_000).toISOString() };
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(weekly)));
    render(<NewsPage locale={locale} initialFeed={weekly} initialNow={now} />);
    expect(screen.getByText(locale === "ar" ? "نتائج مؤكدة من المصادر الرسمية · ليست لحظية" : "Verified official results · Not real time")).toBeTruthy();
    expect(document.querySelector("article details")?.hasAttribute("open")).toBe(false);
    expect(screen.queryByText(/News updates are delayed|تحديث الأخبار متأخر|may be out of date/)).toBeNull();
    expect(document.querySelector('a[href^="http"]')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/news", expect.objectContaining({ cache: "no-store" }));
  });
  it("shows verified weekly results and labels a passed schedule without inventing a result", () => {
    const released = { ...event, scheduledAt: "2026-09-23T11:30:00Z", actual: "0%", forecast: null };
    const passed = { ...event, id: "official-bls-pending-20260923", scheduledAt: "2026-09-23T11:45:00Z", forecast: null };
    render(<NewsPage locale="en" initialFeed={{ ...feed, mode: "weekly", events: [released, passed] }} initialNow={now} />);
    expect(screen.getByText("Result not added")).toBeTruthy();
    expect(screen.queryByText("Awaiting result")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(screen.getByText("Confirmed result")).toBeTruthy();
    expect(document.querySelector("article summary bdi[dir='ltr']")?.textContent).toBe("0%");
    expect(document.querySelector("article dd")?.textContent).toBe("0%");
    expect(screen.getAllByText("Forecast").length).toBeGreaterThan(0);
  });
  it("keeps a stored result during a storage outage and resumes at 15 seconds", async () => {
    const confirmed: NewsFeed = { ...feed, mode: "weekly", officialUpdates: "active", officialStorageAvailable: true,
      events: [{ ...event, scheduledAt: "2026-09-22T12:30:00Z", actual: "0.4%" }] };
    render(<NewsPage locale="en" initialFeed={confirmed} initialNow={now} />);
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ ...confirmed, officialStorageAvailable: false, events: [] })));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(document.querySelector("article summary bdi[dir='ltr']")?.textContent).toBe("0.4%");
    expect(screen.getByText(/Result updates are currently delayed/)).toBeTruthy();
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(confirmed)));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Official sources checked every minute/)).toBeTruthy();
  });
  it("hides expired weekly coverage even before a successful API refresh", () => {
    render(<NewsPage locale="en" initialFeed={{ ...feed, mode: "weekly", coverageEnd: new Date(now).toISOString() }} initialNow={now} />);
    expect(screen.getByText("News is temporarily unavailable")).toBeTruthy();
    expect(screen.queryByText("CPI m/m")).toBeNull();
  });
  it.each(["en", "ar"] as const)("separates this calendar week from later events and routes the next-release shortcut in %s", locale => {
    const earlier = { ...event, id: "official-fed-minutes-20260922", title: "Earlier in the week", titleAr: "حدث سابق هذا الأسبوع", scheduledAt: "2026-09-22T18:00:00Z", actual: null, forecast: null, kind: "speech" as const };
    const later = { ...event, id: "official-bls-cpi-20260928", title: "Following week release", titleAr: "حدث الأسبوع التالي", scheduledAt: "2026-09-28T12:30:00Z", forecast: null };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, mode: "weekly", weekStart: "2026-09-28", weekEnd: "2026-10-05", events: [earlier, event, later] }} initialNow={now} />);
    expect(screen.getByRole("button", { name: locale === "ar" ? "هذا الأسبوع" : "This week" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: locale === "ar" ? "حدث سابق هذا الأسبوع" : "Earlier in the week" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: locale === "ar" ? event.titleAr : event.title })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: locale === "ar" ? "حدث الأسبوع التالي" : "Following week release" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "الأسبوع القادم" : "Next week" }));
    expect(screen.queryByRole("heading", { name: locale === "ar" ? "حدث سابق هذا الأسبوع" : "Earlier in the week" })).toBeNull();
    expect(screen.queryByRole("heading", { name: locale === "ar" ? event.titleAr : event.title })).toBeNull();
    expect(screen.getByRole("heading", { name: locale === "ar" ? "حدث الأسبوع التالي" : "Following week release" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "هذا الأسبوع" : "This week" }));
    fireEvent.click(screen.getByRole("link", { name: locale === "ar" ? /الخبر القادم/ : /Next release/ }));
    expect(screen.getByRole("button", { name: locale === "ar" ? "هذا الأسبوع" : "This week" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: locale === "ar" ? event.titleAr : event.title })).toBeTruthy();
  });
  it("moves the calendar week at local Monday even while the verified snapshot stays unchanged", async () => {
    const mondayEvent = { ...event, scheduledAt: "2026-09-28T12:30:00Z", forecast: null };
    const justBeforeMonday = Date.parse("2026-09-27T20:59:45Z");
    vi.setSystemTime(justBeforeMonday);
    const snapshot: NewsFeed = { ...feed, mode: "weekly", events: [mondayEvent] };
    vi.mocked(fetch).mockImplementation(async () => Response.json(snapshot));
    render(<NewsPage locale="en" initialFeed={snapshot} initialNow={justBeforeMonday} />);
    expect(screen.queryByRole("heading", { name: event.title })).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(screen.getByRole("heading", { name: event.title })).toBeTruthy();
    expect(screen.getByText(/Mon 28 Sep.*Sun 4 Oct/)).toBeTruthy();
  });
  it("never mixes a next-week banner into This week when this week's events are finished", () => {
    const later = { ...event, scheduledAt: "2026-09-28T12:30:00Z", forecast: null };
    render(<NewsPage locale="en" initialFeed={{ ...feed, mode: "weekly", events: [later] }} initialNow={now} />);
    expect(screen.queryByRole("heading", { name: event.title })).toBeNull();
    expect(screen.queryByRole("link", { name: /Next release/ })).toBeNull();
    expect(document.body.textContent).not.toContain(event.title);
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByRole("button", { name: "Next week" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("heading", { name: event.title })).toBeTruthy();
  });
  it("renders compact upcoming USD news in Israel time with no made-up actual", () => {
    render(<NewsPage locale="en" initialFeed={feed} initialNow={now} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("USD news");
    expect(screen.getAllByText(/15:30/).length).toBeGreaterThan(0);
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.getByRole("combobox").getAttribute("aria-label")).toBeNull(); // Named by its visible label.
    expect(screen.getByRole("combobox", { name: /Timezone/ })).toBeTruthy();
  });
  it("groups unsorted events by local day and sends the next-release shortcut to the earliest event", () => {
    const late = { ...event, id: "te-2", title: "Later release", scheduledAt: "2026-09-24T12:30:00Z" };
    const early = { ...event, id: "te-3", title: "Early release", scheduledAt: "2026-09-23T12:15:00Z" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, mode: "weekly", events: [late, event, early] }} initialNow={now} />);
    expect([...document.querySelectorAll("article")].map((card) => card.id)).toEqual(["event-te-3", "event-te-1", "event-te-2"]);
    const days = screen.getAllByRole("region");
    expect(days).toHaveLength(2);
    expect(days[0].querySelectorAll("article")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    fireEvent.click(screen.getByRole("link", { name: /Next release/ }));
    expect(document.activeElement?.id).toBe("event-te-3");
    expect(screen.getByRole("button", { name: "This week" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("moves day groups together with the selected timezone across midnight", () => {
    const DateTimeFormat = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
      return new DateTimeFormat(locales, { ...options, timeZone: options?.timeZone ?? "America/New_York" });
    } as typeof Intl.DateTimeFormat);
    const night = { ...event, scheduledAt: "2026-09-23T22:30:00Z" };
    render(<NewsPage locale="en" initialFeed={{ ...feed, mode: "weekly", events: [night] }} initialNow={now} />);
    expect(document.querySelector("section time")?.getAttribute("datetime")).toBe("2026-09-24");
    expect(document.querySelector("button:enabled time")?.getAttribute("datetime")).toBe("2026-09-24");
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    // Exercise a real device option without depending on the runner's timezone.
    const device = [...select.options].find((option) => option.value !== "Asia/Jerusalem");
    if (!device) throw new Error("This test requires a device timezone different from Israel");
    expect(device.value).toBe("America/New_York");
    fireEvent.change(select, { target: { value: device.value } });
    expect(screen.getByText("America/New_York").getAttribute("dir")).toBe("ltr");
    expect(document.querySelector("section time")?.getAttribute("datetime")).toBe("2026-09-23");
    expect(document.querySelector("button:enabled time")?.getAttribute("datetime")).toBe("2026-09-23");
  });
  it.each(["en", "ar"] as const)("keeps tentative speeches clear without a made-up time or numerical result in %s", locale => {
    const speech = { ...event, kind: "speech" as const, timing: "tentative" as const, previous: null, forecast: null };
    render(<NewsPage locale={locale} initialFeed={{ ...feed, mode: "weekly", events: [speech] }} initialNow={now} />);
    const card = screen.getByRole("article");
    expect(card.textContent).not.toContain("15:30");
    expect(card.textContent).toContain(locale === "ar" ? "لم يُحدد الوقت" : "Time to be confirmed");
    expect(card.querySelector("dl")).toBeNull();
    expect(card.querySelector("details")?.open).toBe(false);
    expect(card.querySelector("summary")?.getAttribute("aria-label")).toContain(locale === "ar" ? event.titleAr : event.title);
    expect(screen.queryByRole("link", { name: /Next release|الخبر القادم/ })).toBeNull();
  });
  it("shows the deep-linked released event immediately even when the default list is upcoming", () => {
    const released = { ...event, scheduledAt: "2026-09-23T11:30:00Z", actual: "0.4%", corrected: true };
    render(<NewsPage locale="ar" initialFeed={{ ...feed, events: [released] }} initialNow={now} eventId="te-1" />);
    expect(screen.getByRole("heading", { level: 1 }).closest("[dir]")?.getAttribute("dir")).toBe("rtl");
    expect(document.querySelector("article dd")?.textContent).toBe("0.4%");
    expect(screen.getByText("تتضمن البيانات مراجعة من المصدر.")).toBeTruthy();
    expect(screen.getByText(/أعلى من المتوقع/)).toBeTruthy();
  });
  it("keeps unconfigured news inside Alpha Traders without external content or invented data", async () => {
    render(<NewsPage locale="en" initialFeed={{ status: "not_configured", updatedAt: null, provider: null, events: [] }} initialNow={now} />);
    expect(screen.getByRole("status").textContent).toContain("USD news is being prepared");
    expect(document.querySelector("iframe")).toBeNull();
    expect(document.querySelector('a[href^="http"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/TradingView|Open news calendar/);
    expect(screen.queryByText(/No other events/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("renders the same first-party calendar in the installed app and browser", () => {
    const browserHtml = renderToStaticMarkup(<NewsPage locale="ar" initialFeed={feed} initialNow={now} />);
    vi.stubGlobal("ReactNativeWebView", { postMessage: vi.fn() });
    const appHtml = renderToStaticMarkup(<NewsPage locale="ar" initialFeed={feed} initialNow={now} />);
    expect(appHtml).toBe(browserHtml);
    expect(appHtml).not.toContain("<iframe");
    expect(appHtml).not.toContain('target="_blank"');
    expect(appHtml).not.toContain('href="https:');
    expect(appHtml).toContain("BLS");
    expect(window.ReactNativeWebView?.postMessage).not.toHaveBeenCalled();
  });
  it("can activate the first-party calendar through an explicit refresh", async () => {
    render(<NewsPage locale="en" initialFeed={{ status: "not_configured", updatedAt: null, provider: null, events: [] }} initialNow={now} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh news" })); });
    expect(screen.getByText("0.3%")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/news", expect.objectContaining({ cache: "no-store" }));
  });
  it.each(["en", "ar"] as const)("explains an unchanged preparation state after manual refresh in %s", async locale => {
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(preparingFeed)));
    render(<NewsPage locale={locale} initialFeed={preparingFeed} initialNow={now} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: locale === "ar" ? "تحديث الأخبار" : "Refresh news" })); });
    expect(screen.getByText(locale === "ar" ? "تم التحقق. لم تبدأ تحديثات الأخبار المباشرة بعد." : "Checked. Live news updates have not started yet.")).toBeTruthy();
    expect(screen.queryByText("0.3%")).toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });
  it("discovers activation on an already open page and then resumes live updates", async () => {
    render(<NewsPage locale="en" initialFeed={preparingFeed} initialNow={now} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(299_999); });
    expect(fetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText("0.3%")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ ...feed, events: [{ ...event, scheduledAt: "2026-09-23T11:30:00Z", actual: "0.4%" }] })));
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(document.querySelector("article dd")?.textContent).toBe("0.4%");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("reloads disabled alert preferences when the feed is activated", async () => {
    session.user = { id: "news-user" };
    let preferencesReads = 0;
    vi.mocked(fetch).mockImplementation(async input => {
      if (input === "/api/news/preferences") {
        preferencesReads++;
        return new Response(JSON.stringify({ available: preferencesReads > 1,
          preferences: { inApp: false, email: false }, channels: { inApp: true, email: true } }));
      }
      return new Response(JSON.stringify(feed));
    });
    await act(async () => { render(<NewsPage locale="en" initialFeed={preparingFeed} initialNow={now} />); });
    expect(screen.getByText("News alerts will be available when result updates begin.")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh news" })); });
    expect(screen.getByRole("checkbox", { name: "In-app notification bell" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Email" })).toBeTruthy();
    expect(preferencesReads).toBe(2);
  });
  it("checks activation immediately on returning to the app while avoiding hidden polling", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get");
    visible.mockReturnValue("hidden");
    render(<NewsPage locale="en" initialFeed={preparingFeed} initialNow={now} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(fetch).not.toHaveBeenCalled();
    visible.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByText("0.3%")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
    visible.mockRestore();
  });
  it("retries activation when the connection returns", async () => {
    render(<NewsPage locale="en" initialFeed={preparingFeed} initialNow={now} />);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(screen.getByText("0.3%")).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("renders licensed FXStreet occurrences internally without provider branding or a fabricated update time", () => {
    const fx = { ...event, id: "fxs-4fe1bd69-acce-4b24-9d54-f45c81708d29", source: "", providerUpdatedAt: null };
    render(<NewsPage locale="en" initialFeed={{ ...feed, provider: null, events: [fx] }} initialNow={now} eventId={fx.id} />);
    expect(screen.getByText("0.3%")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/FXStreet|Trading Economics|TradingView|Source updated/);
    expect(document.querySelector('a[href^="http"]')).toBeNull();
  });
  it.each([401, 403])("clears cached news and returns to sign-in after authorization fails with %s", async status => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status }));
    render(<NewsPage locale="ar" initialFeed={feed} initialNow={now} eventId="te-1" />);
    expect(screen.getByText("0.3%")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "تحديث الأخبار" })); });
    expect(screen.queryByText("0.3%")).toBeNull();
    expect(navigation.replace).toHaveBeenCalledWith("/ar/login?redirectTo=%2Far%2Fnews%3Fevent%3Dte-1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("stops network polling in a hidden tab and refreshes released values on return", async () => {
    const visible = vi.spyOn(document, "visibilityState", "get");
    visible.mockReturnValue("hidden");
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...feed, events: [{ ...event, scheduledAt: "2026-09-23T11:30:00Z", actual: "0.4%" }] })));
    render(<NewsPage locale="en" initialFeed={feed} initialNow={now} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetchMock).not.toHaveBeenCalled();
    visible.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    fireEvent.click(screen.getByRole("button", { name: "This week" }));
    expect(document.querySelector("article dd")?.textContent).toBe("0.4%");
    visible.mockRestore();
  });
  it("retains last received figures with a warning after a refresh fails", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    render(<NewsPage locale="en" initialFeed={feed} initialNow={now} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Refresh news" })); });
    expect(screen.getByText(/News updates are delayed/)).toBeTruthy();
    expect(screen.getByText("Could not refresh news. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByText("0.3%")).toBeTruthy();
  });
});
