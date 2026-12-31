import { describe, expect, it } from "vitest";
import snapshot from "@/test/fixtures/official-news-calendar.json";
import { immediatelyFollows, officialSourceUrl, officialText, parseOfficialResult, type CalendarEvent, type OfficialDocument } from "./official-sources";

const hash = "a".repeat(64);
function event(key: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  const item = snapshot.events.find(item => item.id.startsWith(`official-${key}-`));
  if (!item) throw new Error(key);
  return { ...item, actual: null, publishedAt: null, ...overrides } as CalendarEvent;
}
function document(text: string, html?: string): OfficialDocument { return { text, html, url: "https://www.bls.gov/news.release/cpi.nr0.htm", sha256: hash }; }
const now = Date.parse("2026-11-20T20:00:00Z");
const claims = "For release at 8:30 A.M. (Eastern) Thursday, October 22, 2026 UNEMPLOYMENT INSURANCE WEEKLY CLAIMS SEASONALLY ADJUSTED DATA In the week ending October 17, the advance figure for seasonally adjusted initial claims was 194,000. The previous week's level was revised up by 1,000 from 199,000 to 200,000.";
const cpi = "Transmission embargoed until 8:30 a.m. (ET) Wednesday, October 14, 2026 USDL-26-1234 CONSUMER PRICE INDEX - SEPTEMBER 2026 The Consumer Price Index for All Urban Consumers (CPI-U) increased 0.6 percent on a seasonally adjusted basis in September. Over the last 12 months, the all items index increased 3.7 percent before seasonal adjustment. The index for all items less food and energy rose 0.3 percent in September.";
const ppi = "Transmission embargoed until 8:30 a.m. (ET) Thursday, October 15, 2026 PRODUCER PRICE INDEXES - SEPTEMBER 2026 The Producer Price Index for final demand increased 1.3 percent in September, seasonally adjusted.";
const durable = "For release at 8:30 AM EDT Tuesday, October 27, 2026 MONTHLY ADVANCE REPORT ON DURABLE GOODS MANUFACTURERS' SHIPMENTS, INVENTORIES AND ORDERS SEPTEMBER 2026 New orders for manufactured durable goods in September, up, increased $6.3 billion or 1.8 percent. This followed a 0.1 percent August increase. Excluding transportation, new orders increased 0.5 percent. Data are adjusted for seasonal variation.";
const retail = "For release at 8:30 AM EDT Thursday, October 15, 2026 ADVANCE MONTHLY SALES FOR RETAIL AND FOOD SERVICES, SEPTEMBER 2026 Table 1. Retail & food services, total 600 601 602 603 604 605 Table 2. Estimated Percent Change, adjusted for seasonal variations Retail & food services, total 0.8 6.3 1.3 5.6 1.2 5.5 Total (excl. motor vehicle & parts) 0.9 7.2 1.4 6.3 1.3 6.2 Table 3.";

describe("strict official publication parsing (recorded-format fixtures, no live network)", () => {
  it("distinguishes an officially unavailable annual CPI result from an unpublished report", () => {
    const e = event("bls-cpi-yoy", { scheduledAt: "2026-11-10T13:30:00Z", reference: "October 2026" });
    const text = "Transmission embargoed until 8:30 a.m. (ET) Tuesday, November 10, 2026 CONSUMER PRICE INDEX - OCTOBER 2026 BLS did not collect survey data for October 2025 because of a lapse in appropriations. BLS cannot publish 12-month percent changes for October 2026 for indexes where October 2025 data are unavailable.";
    const html = '<table><caption>Table A. Percent changes in CPI for All Urban Consumers (CPI-U): U.S. city average</caption>'
      + '<thead><tr><th rowspan="2"></th><th colspan="7">Seasonally adjusted changes from preceding month</th>'
      + '<th rowspan="2">Un-<br>adjusted<br>12-mos.<br>ended<br>Oct.<br>2026</th></tr>'
      + '<tr><th>Apr. 2026</th><th>May 2026</th><th>Jun. 2026</th><th>Jul. 2026</th><th>Aug. 2026</th><th>Sep. 2026</th><th>Oct. 2026</th></tr></thead>'
      + '<tbody><tr><th>All items</th><td>0.6</td><td>0.5</td><td>-0.4</td><td>0.1</td><td>0.4</td><td>0.6</td><td>0.4</td><td>-</td></tr></tbody></table>';
    const parsed = parseOfficialResult(e, document(text, html), now)?.event;
    expect(parsed).toMatchObject({ actual: null, publishedAt: e.scheduledAt });
    expect(parsed?.resultUnavailable?.en).toContain("October 2025");
    expect(parsed?.resultUnavailable?.ar).toBeTruthy();
    expect(parseOfficialResult(e, document(text, html.replace("<td>-</td>", "<td>3.7</td>")), now)).toBeNull();
    expect(parseOfficialResult(e, document(text.replace("October 2025", "September 2025"), html), now)).toBeNull();
    expect(parseOfficialResult(e, document(text), now)).toBeNull();
    expect(parseOfficialResult(e, document(text, html), Date.parse(e.scheduledAt) - 1)).toBeNull();
    for (const changed of [
      html.replace("Table A.", "Table B."),
      html.replace("Oct.<br>2026", "Sep.<br>2026"),
      html.replace("Oct.<br>2026", "Oct.<br>2025"),
      html.replace("12-mos.", "1-mo."),
      html.replace("<td>0.6</td>", ""),
      html.replace("<td>0.6</td>", "<td>-</td>"),
      html.replace("<caption>", "<div>").replace("</caption>", "</div>"),
      '<table><tr><th>All items</th><td>3.7</td><td>-</td></tr></table>',
      html.replace("All items", "Food") + '<table><tr><th>All items</th><td>0.6</td><td>0.5</td><td>-0.4</td><td>0.1</td><td>0.4</td><td>0.6</td><td>0.4</td><td>-</td></tr></table>',
    ]) expect(parseOfficialResult(e, document(text, changed), now)).toBeNull();
  });
  it("retains the original PPI comparison and records the official prior-month revision", () => {
    const e = event("bls-ppi-mom", { scheduledAt: "2026-11-13T13:30:00Z", reference: "October 2026", previous: "1.3%", revised: null });
    const text = "Transmission embargoed until 8:30 a.m. (ET) Friday, November 13, 2026 PRODUCER PRICE INDEXES - OCTOBER 2026 The Producer Price Index for final demand rose 0.3 percent in October, seasonally adjusted. Final demand prices advanced 1.4 percent in September and 0.4 percent in August.";
    expect(parseOfficialResult(e, document(text), now)?.event).toMatchObject({ actual: "0.3%", previous: "1.3%", revised: "1.4%" });
    const missingPriorMonth = document(text.replace("1.4 percent in September", "1.4 percent in August"));
    expect(parseOfficialResult(e, missingPriorMonth, now)?.event.revised).toBeNull();
    expect(parseOfficialResult({ ...e, revised: "1.4%" }, missingPriorMonth, now)?.event.revised).toBe("1.4%");
  });
  it("confirms claims, original previous and revision for the exact week", () => {
    expect(parseOfficialResult(event("dol-initial-claims", { scheduledAt: "2026-10-22T12:30:00Z", reference: "Week ending 17 Oct 2026" }), document(claims), now)?.event)
      .toMatchObject({ actual: "194K", previous: "199K", revised: "200K", publishedAt: "2026-10-22T12:30:00Z" });
  });
  it("accepts Wednesday holiday claims while preserving publication and reference matching", () => {
    const text = claims.replace("Thursday, October 22, 2026", "Wednesday, November 25, 2026").replace("October 17", "November 21");
    const e = event("dol-initial-claims", { scheduledAt: "2026-11-25T13:30:00Z", reference: "Week ending 21 Nov 2026" });
    const checked = Date.parse("2026-11-25T13:35:00Z");
    expect(parseOfficialResult(e, document(text), checked)?.event).toMatchObject({ actual: "194K", previous: "199K", revised: "200K", publishedAt: e.scheduledAt });
    expect(parseOfficialResult(e, document(text.replace("November 25, 2026", "November 26, 2026")), checked)).toBeNull();
    expect(parseOfficialResult({ ...e, reference: "Week ending 14 Nov 2026" }, document(text), checked)).toBeNull();
    expect(parseOfficialResult(e, document(text), Date.parse(e.scheduledAt) - 1)).toBeNull();
    expect(parseOfficialResult({ ...e, reference: "Week ending 22 Nov 2026" }, document(text.replace("November 21", "November 22")), checked)).toBeNull();
  });
  it("never assigns a newer current-release PDF to an earlier event", () => {
    expect(parseOfficialResult(event("dol-initial-claims"), document(claims), now)).toBeNull();
  });
  it("handles claims crossing a year boundary without accepting a different year", () => {
    const jan = claims.replace("Thursday, October 22, 2026", "Thursday, January 7, 2027").replace("October 17", "January 2");
    const e = event("dol-initial-claims", { scheduledAt: "2027-01-07T13:30:00Z", reference: "Week ending 2 Jan 2027" });
    expect(parseOfficialResult(e, document(jan), Date.parse("2027-01-07T14:00:00Z"))?.event.actual).toBe("194K");
    expect(parseOfficialResult({ ...e, reference: "Week ending 2 Jan 2026" }, document(jan), Date.parse("2027-01-07T14:00:00Z"))).toBeNull();
  });
  it.each([["bls-cpi-mom", "0.6%"], ["bls-core-cpi-mom", "0.3%"], ["bls-cpi-yoy", "3.7%"]])("keeps CPI series/adjustments distinct: %s", (key, actual) => {
    expect(parseOfficialResult(event(key), document(cpi), now)?.event.actual).toBe(actual);
  });
  it("preserves zero and negative readings", () => {
    expect(parseOfficialResult(event("bls-cpi-mom"), document(cpi.replace("increased 0.6", "decreased 0.2")), now)?.event.actual).toBe("-0.2%");
    expect(parseOfficialResult(event("bls-cpi-mom"), document(cpi.replace("increased 0.6", "increased 0.0")), now)?.event.actual).toBe("0%");
    expect(parseOfficialResult(event("bls-cpi-mom"), document(cpi.replace("increased 0.6 percent", "was unchanged")), now)?.event.actual).toBe("0%");
  });
  it("never uses a continuing-claims revision as the initial-claims previous value", () => {
    const text = claims.replace("The previous week's level was revised up by 1,000 from 199,000 to 200,000.", "The previous week's level was unrevised at 200,000. The 4-week moving average was 197,750. The previous week's level was revised down by 7,000 from 1,710,000 to 1,703,000.");
    expect(parseOfficialResult(event("dol-initial-claims", { scheduledAt: "2026-10-22T12:30:00Z", reference: "Week ending 17 Oct 2026", revised: "200K" }), document(text), now)?.event)
      .toMatchObject({ previous: "200K", revised: null });
  });
  it("recovers the explicit unrevised comparison when the previous claims report was missed", () => {
    const e = event("dol-initial-claims", { scheduledAt: "2026-12-23T13:30:00Z", reference: "Week ending 19 Dec 2026",
      previous: null, revised: null });
    const text = "Embargoed until 8:30 A.M. (Eastern) Wednesday, December 23, 2026 In the week ending December 19, the advance figure for seasonally adjusted initial claims was 181,000";
    const comparison = ", unchanged from the previous week's unrevised level of 181,000.";
    const checked = Date.parse(e.scheduledAt);
    expect(parseOfficialResult(e, document(text + comparison), checked)?.event)
      .toMatchObject({ actual: "181K", previous: "181K", revised: null, publishedAt: e.scheduledAt });
    for (const other of [".", comparison.replace("181,000", "181,00")]) {
      expect(parseOfficialResult(e, document(text + other), checked)?.event)
        .toMatchObject({ actual: "181K", previous: null, revised: null });
    }
  });
  it.each([
    cpi.replace("October 14, 2026", "November 10, 2026"),
    cpi.replace("SEPTEMBER 2026", "AUGUST 2026"),
    cpi.replace("8:30", "9:30"),
    cpi.replace("(ET)", "EST"),
    cpi.replace("seasonally adjusted", "not seasonally adjusted"),
  ])("rejects mismatched identity/time/units", text => expect(parseOfficialResult(event("bls-cpi-mom"), document(text), now)).toBeNull());
  it("does not infer publication from a passed time or parse future/tentative events", () => {
    const e = event("bls-cpi-mom");
    expect(parseOfficialResult(e, document("Schedule only"), now)).toBeNull();
    expect(parseOfficialResult(e, document(cpi), Date.parse(e.scheduledAt) - 1)).toBeNull();
    expect(parseOfficialResult({ ...e, timing: "tentative" }, document(cpi), now)).toBeNull();
  });
  it("distinguishes core PPI excluding food/energy from the trade-services exclusion", () => {
    const html = "<p>Seasonally adjusted 1-month percent change Aug. 2026 Sep. 2026 Final demand goods</p><table><tr>" + ["Final demand less foods and energy<span>(<a>5</a>)</span>", "FD", "49104", "89.487", "5.0", "0.0", "0.4", "0.3", "0.2", "0.7"].map(v => `<td>${v}</td>`).join("") + "</tr></table>";
    const e = event("bls-core-ppi-mom");
    expect(parseOfficialResult(e, document(ppi), now, document("", html))?.event).toMatchObject({ actual: "0.7%", revised: "0.2%" });
    expect(parseOfficialResult(e, document(ppi), now, document("", html.replace("49104", "49116")))).toBeNull();
    expect(parseOfficialResult(e, document(ppi), now, document("", html.replace("Seasonally adjusted", "Unadjusted")))).toBeNull();
    expect(parseOfficialResult(e, document(ppi), now, document("", html.replace("Sep. 2026 Final", "Sep. 2026 Oct. 2026 Final")))).toBeNull();
    expect(parseOfficialResult(event("bls-ppi-mom"), document(ppi), now)?.event.actual).toBe("1.3%");
  });
  it.each([["census-durable-goods-mom", "1.8%"], ["census-core-durable-goods-mom", "0.5%"]])("extracts durable goods %s despite decimals in dollar totals", (key, actual) => {
    expect(parseOfficialResult(event(key), document(durable), now)?.event.actual).toBe(actual);
  });
  it.each([["census-retail-sales-mom", "0.8%", "1.3%"], ["census-core-retail-sales-mom", "0.9%", "1.4%"]])("uses retail percentage table, not dollar totals: %s", (key, actual, revised) => {
    expect(parseOfficialResult(event(key), document(retail), now)?.event).toMatchObject({ actual, revised });
  });
  it("recognizes the Census PDF's adjusted Table 1 derivation footnote", () => {
    const text = retail.replace("Table 1.", "Data adjusted for seasonal variation. Table 1.")
      .replace("Estimated Percent Change, adjusted for seasonal variations", "Estimated Change in Monthly Sales")
      .replace("Table 3.", "Estimates shown in this table are derived from adjusted estimates provided in Table 1 of this report. Table 3.");
    expect(parseOfficialResult(event("census-retail-sales-mom"), document(text), now)?.event.actual).toBe("0.8%");
  });
  it("parses ECI's embargo identifier before its release clock", () => {
    const text = "Transmission embargoed until USDL-26-1270 8:30 a.m. (ET) Friday, October 30, 2026 EMPLOYMENT COST INDEX - SEPTEMBER 2026 Compensation costs for civilian workers increased 0.9 percent, seasonally adjusted, for the 3-month period ending in September 2026.";
    expect(parseOfficialResult(event("bls-employment-cost-index"), document(text), now)?.event.actual).toBe("0.9%");
  });
  it("distinguishes four PCE changes", () => {
    const text = "EMBARGOED UNTIL RELEASE AT 8:30 a.m. EDT Thursday, October 29, 2026 Personal Income and Outlays, September 2026 From the preceding month, the PCE price index for September increased 0.3 percent. Excluding food and energy, the PCE price index increased 0.2 percent. From the same month one year ago, the PCE price index for September increased 3.4 percent. Excluding food and energy, the PCE price index increased 3.0 percent from one year ago.";
    for (const [key, actual] of [["bea-pce-mom", "0.3%"], ["bea-core-pce-mom", "0.2%"], ["bea-pce-yoy", "3.4%"], ["bea-core-pce-yoy", "3%"]])
      expect(parseOfficialResult(event(key), document(text), now)?.event.actual).toBe(actual);
  });
  it("accepts BEA's also qualifier without confusing monthly and annual core PCE", () => {
    const text = "EMBARGOED UNTIL RELEASE AT 8:30 a.m. EST, Wednesday, November 25, 2026 Personal Income and Outlays, October 2026 From the preceding month, the PCE price index for October increased 0.3 percent. Excluding food and energy, the PCE price index also increased 0.3 percent. From the same month one year ago, the PCE price index for October increased 3.8 percent. Excluding food and energy, the PCE price index increased 3.3 percent from one year ago.";
    const checked = Date.parse("2026-11-25T13:35:00Z");
    for (const [key, actual] of [["bea-pce-mom", "0.3%"], ["bea-core-pce-mom", "0.3%"], ["bea-pce-yoy", "3.8%"], ["bea-core-pce-yoy", "3.3%"]]) {
      const e = event(key, { scheduledAt: "2026-11-25T13:30:00Z", reference: "October 2026" });
      expect(parseOfficialResult(e, document(text), checked)?.event.actual).toBe(actual);
      expect(parseOfficialResult(e, document(text.replace("Outlays, October 2026", "Outlays, September 2026")), checked)).toBeNull();
    }
  });
  it("uses a stable GDP second-estimate source and verifies the exact stage and quarter", () => {
    const e = event("bea-gdp-advance", { id: "official-bea-gdp-second-20261125", scheduledAt: "2026-11-25T13:30:00Z", reference: "Q3 2026", previous: "3.4%" });
    const text = "EMBARGOED UNTIL RELEASE AT 8:30 a.m. EST, Wednesday, November 25, 2026 GDP (Second Estimate) and Corporate Profits, 3rd Quarter 2026 Real gross domestic product (GDP) increased at an annual rate of 4.3 percent in the third quarter of 2026 (July, August, and September), according to the second estimate released today by the U.S. Bureau of Economic Analysis (BEA).";
    const checked = Date.parse("2026-11-25T13:35:00Z");
    expect(officialSourceUrl(e)).toBe("https://www.bea.gov/news/2026/gdp-second-estimate-and-corporate-profits-3rd-quarter-2026");
    expect(parseOfficialResult(e, document(text), checked)?.event).toMatchObject({ actual: "4.3%", publishedAt: e.scheduledAt });
    const markup = text.replace("Real gross domestic product (GDP)", "<strong>Real gross domestic product (GDP</strong>)");
    const extracted = officialText(markup);
    expect(extracted).toContain("(GDP )");
    expect(parseOfficialResult(e, document(extracted, markup), checked)?.event.actual).toBe("4.3%");
    for (const changed of [
      text.replace("(Second Estimate)", "(Advance Estimate)"),
      text.replace("(Second Estimate)", "(Third Estimate)"),
      text.replace("3rd Quarter 2026", "2nd Quarter 2026"),
      text.replace("third quarter of 2026", "second quarter of 2026"),
      text.replace("second estimate released today", "advance estimate released today"),
      text.replace("November 25, 2026", "October 29, 2026"),
      text.replace("at an annual rate", "at a quarterly rate"),
    ]) expect(parseOfficialResult(e, document(changed), checked)).toBeNull();
    expect(parseOfficialResult(e, document(text), Date.parse(e.scheduledAt) - 1)).toBeNull();
  });
  it("reads only the matching advance GDP quarter at annualized percent units", () => {
    const text = "EMBARGOED UNTIL RELEASE AT 8:30 a.m. EDT Thursday, October 29, 2026 Gross Domestic Product, Third Quarter 2026 (Advance Estimate) Real gross domestic product (GDP) increased at an annual rate of 2.1 percent in the third quarter of 2026.";
    expect(parseOfficialResult(event("bea-gdp-advance"), document(text), now)?.event.actual).toBe("2.1%");
    const markup = text.replace("Real gross domestic product (GDP)", "<strong>Real gross domestic product (GDP</strong>)");
    expect(parseOfficialResult(event("bea-gdp-advance"), document(officialText(markup), markup), now)?.event.actual).toBe("2.1%");
    expect(parseOfficialResult(event("bea-gdp-advance"), document(text.replaceAll("third quarter", "second quarter")), now)).toBeNull();
  });
  it.each(["-", "--", "—"])("reads employment series and revisions with the official %s heading separator", separator => {
    const text = `Transmission embargoed until 8:30 a.m. (ET) Friday, November 6, 2026 THE EMPLOYMENT SITUATION ${separator} OCTOBER 2026 Total nonfarm payroll employment changed little in October (+29,000), and the unemployment rate was 4.2 percent. In October, average hourly earnings for all employees on private nonfarm payrolls edged up by 5 cents, or 0.1 percent. The change in total nonfarm payroll employment for September was revised down by 29,000, from +162,000 to +133,000.`;
    expect(parseOfficialResult(event("bls-nfp"), document(text), now)?.event).toMatchObject({ actual: "29K", previous: "162K", revised: "133K" });
    expect(parseOfficialResult(event("bls-unemployment"), document(text), now)?.event.actual).toBe("4.2%");
    expect(parseOfficialResult(event("bls-hourly-earnings-mom"), document(text), now)?.event.actual).toBe("0.1%");
    expect(parseOfficialResult(event("bls-nfp"), document(text.replace("OCTOBER 2026", "SEPTEMBER 2026")), now)).toBeNull();
    expect(parseOfficialResult(event("bls-nfp"), document(text.replace("OCTOBER 2026", "OCTOBER 2027")), now)).toBeNull();
  });
  it.each([
    ["lower", "1/4 percentage point", "3-1/2 to 3-3/4", "3.50%–3.75%"],
    ["raise", "1/4 percentage point", "4 to 4-1/4", "4.00%–4.25%"],
    ["lower", "0.25 percentage point", "3.5 to 3.75", "3.50%–3.75%"],
    ["lower", "1/2 percentage point", "3-1/4 to 3-1/2", "3.25%–3.50%"],
    ["raise", "0.5 percentage points", "4.25 to 4.5", "4.25%–4.50%"],
    ["lower", "¼ percentage point", "3½ to 3¾", "3.50%–3.75%"],
  ])("reads the announced FOMC target after %s by %s", (action, amount, range, actual) => {
    const text = `October 28, 2026 For release at 2:00 p.m. EDT The Committee decided to ${action} the target range for the federal funds rate by ${amount} to ${range} percent.`;
    expect(parseOfficialResult(event("fed-fomc-decision"), document(text), now)?.event.actual).toBe(actual);
    expect(parseOfficialResult(event("fed-fomc-decision"), document(text.replace("October 28, 2026", "September 16, 2026")), now)).toBeNull();
    expect(parseOfficialResult(event("fed-fomc-decision"), document(text.replace("decided to", "considered a proposal to")), now)).toBeNull();
  });
  it("keeps the policy decision separate from minutes and unstructured speech summaries", () => {
    const text = "October 28, 2026 For release at 2:00 p.m. EDT The Committee decided to maintain the target range for the federal funds rate at 3-3/4 to 4 percent.";
    expect(parseOfficialResult(event("fed-fomc-decision"), document(text), now)?.event.actual).toBe("3.75%–4.00%");
    const minutes = "November 18, 2026 For release at 2:00 p.m. EST The Federal Reserve released the minutes of the meeting held October 27-28, 2026.";
    expect(parseOfficialResult(event("fed-fomc-minutes"), document(minutes), now)?.event.outcome?.en).toContain("not a new interest-rate decision");
    expect(parseOfficialResult(event("fed-fomc-minutes", { outcome: { en: "Verified editorial history.", ar: "ملخص موثّق." } }), document(minutes), now)).toBeNull();
    expect(officialSourceUrl(event("fed-fomc-press-conference"))).toBeNull();
  });
  it("normalizes HTML without script/nav content", () => expect(officialText("<nav>fake</nav><script>bad</script><p>A&nbsp;&amp; B&#37;</p>")).toBe("A & B%"));
  it("only carries comparisons to the immediately preceding period of the same series", () => {
    const a = event("bls-cpi-mom");
    expect(immediatelyFollows(a, { ...a, reference: "October 2026" })).toBe(true);
    expect(immediatelyFollows(a, { ...a, reference: "November 2026" })).toBe(false);
    expect(immediatelyFollows(a, event("bls-core-cpi-mom", { reference: "October 2026" }))).toBe(false);
    const q = event("bls-employment-cost-index");
    expect(immediatelyFollows(q, { ...q, reference: "Q4 2026" })).toBe(true);
  });
  it("carries weekly comparisons across daylight-saving boundaries", () => {
    const claimsEvent = event("dol-initial-claims");
    for (const [previous, next] of [["Week ending 24 Oct 2026", "Week ending 31 Oct 2026"], ["Week ending 7 Mar 2026", "Week ending 14 Mar 2026"]]) {
      expect(immediatelyFollows({ ...claimsEvent, reference: previous }, { ...claimsEvent, reference: next })).toBe(true);
    }
    expect(immediatelyFollows({ ...claimsEvent, reference: "Week ending 24 Oct 2026" }, { ...claimsEvent, reference: "Week ending 7 Nov 2026" })).toBe(false);
  });
});
