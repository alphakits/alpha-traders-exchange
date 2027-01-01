// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { calendarPollers } from "./calendar";

afterEach(() => { vi.useRealTimers(); });

function article(id: string, stamp: string) {
  return `<article id="${id}"><h4 itemprop="headline">${id}</h4><time datetime="${stamp}"></time></article>`;
}

function rba(html: string) {
  return calendarPollers().find(p => p.name === "RBA calendar")!.poll(async () => html);
}

// Synthetic markup, with the timed releases surrounding the RBA's 2026 year-end break.
// https://www.rba.gov.au/schedules-events/calendar/
const last = article("december-paper", "2026-12-24T11:30:00+11:00");
const holiday = article("new-year", "2027-01-01");
const next = article("february-statement", "2027-02-09T14:30:00+11:00");

it("retains the next timed RBA release through the summer break without inventing holiday times", async () => {
  vi.useFakeTimers().setSystemTime(Date.parse("2026-12-31T00:30:00Z"));
  const body = last + holiday + next + next;
  const previous = await rba(body);
  expect(previous.calendar?.map(row => row.at)).toContain("2026-12-24T00:30:00.000Z");
  for (const time of ["2026-12-31T00:30:00.001Z", "2027-01-05T03:30:00Z", "2027-01-05T03:30:00.001Z"]) {
    vi.setSystemTime(Date.parse(time));
    const { calendar } = await rba(body);
    expect(calendar).toEqual([expect.objectContaining({
      source: "RBA calendar", country: "AU", at: "2027-02-09T03:30:00.000Z",
      url: "https://www.rba.gov.au/schedules-events/calendar/#february-statement",
    })]);
  }
});

it("still rejects stale, blocked and date-only RBA pages and events at the six-week limit", async () => {
  vi.useFakeTimers().setSystemTime(Date.parse("2027-01-01T00:00:00Z"));
  for (const html of [last, "Access denied", holiday, article("far", "2027-02-12T11:00:00+11:00")]) {
    await expect(rba(html)).rejects.toThrow("Missing or stale calendar");
  }
  expect((await rba(article("near", "2027-02-12T10:59:59+11:00"))).calendar).toHaveLength(1);
});

it("keeps the existing 35-day horizon for other calendars", async () => {
  vi.useFakeTimers().setSystemTime(Date.parse("2027-01-01T00:00:00Z"));
  const bea = calendarPollers().find(p => p.name === "BEA calendar")!;
  const read = async () => "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20270205T000000Z\nSUMMARY:GDP\nEND:VEVENT\nEND:VCALENDAR";
  await expect(bea.poll(read)).rejects.toThrow("Missing or stale calendar");
  vi.setSystemTime(Date.now() + 1);
  expect((await bea.poll(read)).calendar).toHaveLength(1);
});
