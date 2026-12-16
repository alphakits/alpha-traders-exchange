import { describe, expect, it } from "vitest";
import type { NewsEvent } from "./model";
import { newsResultMeaning, readNewsResult, releaseVerdict } from "./result-tone";

const now = Date.parse("2026-10-09T00:00:00Z");
const event: NewsEvent = {
  id: "official-bls-jobs-20261002", providerId: "jobs", title: "Nonfarm payrolls", titleAr: "الوظائف",
  scheduledAt: "2026-10-02T12:30:00Z", currency: "USD", impact: "high", actual: "29K", forecast: null,
  previous: "162K", revised: "133K", reference: null, source: "BLS", sourceUrl: "https://www.bls.gov/",
  providerUpdatedAt: null, syncedAt: "2026-10-09T00:00:00Z", timing: "exact", kind: "release",
};
const meaning = (changes: Partial<NewsEvent>) => newsResultMeaning({ ...event, ...changes }, "en", now);

describe("News result colors", () => {
  it.each(["-105.6B", "−105.6B", "$-70.5B", "-$70.5B", "−$70.5B", "-0.2%"])("keeps the negative value %s red", actual => {
    expect(meaning({ actual })).toEqual({ tone: "negative", label: "Negative value" });
  });
  it.each(["+0.2%", "+150K", "$+1.5B", "+$1.5B"])("keeps the explicit positive value %s green", actual => {
    expect(meaning({ actual })).toEqual({ tone: "positive", label: "Positive value" });
  });
  it("uses revised previous rather than the superseded value", () => {
    expect(meaning({})).toEqual({ tone: "negative", label: "Below revised previous" });
    expect(meaning({ title: "Initial jobless claims", actual: "197K", previous: "197K", revised: "199K" }))
      .toEqual({ tone: "positive", label: "Below revised previous" });
  });
  it("reverses the color for rising unemployment and claims", () => {
    expect(meaning({ title: "Unemployment rate", actual: "4.3%", previous: "4.2%", revised: null }).tone).toBe("negative");
    expect(meaning({ title: "Initial jobless claims", actual: "210K", previous: "200K", revised: null }).tone).toBe("negative");
    expect(meaning({ title: "Unemployment rate", actual: "4.1%", previous: "4.2%", revised: null }).tone).toBe("positive");
  });
  it("uses an available forecast ahead of historical comparisons", () => {
    expect(meaning({ actual: "150K", forecast: "140K", previous: "180K", revised: "170K" }))
      .toEqual({ tone: "positive", label: "Above forecast" });
    expect(meaning({ title: "Initial jobless claims", actual: "150K", forecast: "140K" }).tone).toBe("negative");
  });
  it("compares compatible scales and correctly formatted grouped numbers", () => {
    expect(meaning({ actual: "150K", forecast: "0.15M" })).toEqual({ tone: "neutral", label: "In line with forecast" });
    expect(meaning({ actual: "150,001", forecast: "0.15M" }).tone).toBe("positive");
  });
  it("never compares incompatible units or accepts a partial numeric parse", () => {
    expect(meaning({ actual: "0.2%", forecast: "150K", revised: null, previous: "0.3%" }))
      .toEqual({ tone: "negative", label: "Below previous" });
    for (const actual of [null, "", "N/A", "--", "3.75–4%", "1,23K", "1.2% revised", "Infinity"]) {
      expect(meaning({ actual }).tone).toBe("neutral");
    }
  });
  it("preserves zero as a real result and keeps equal readings neutral", () => {
    expect(meaning({ actual: "0", forecast: "0" })).toEqual({ tone: "neutral", label: "In line with forecast" });
    expect(meaning({ actual: "-0%", forecast: null, previous: null, revised: null })).toEqual({ tone: "neutral", label: "Zero" });
    expect(meaning({ actual: "29K", forecast: null, previous: "29K", revised: null }).tone).toBe("neutral");
  });
  it.each(["CPI m/m", "PPI MoM", "Fed interest rate decision", "Average hourly earnings", "GDP Price Index", "GDP Deflator", "Gross domestic product price index", "Unknown series"])("does not invent good/bad news for %s", title => {
    expect(meaning({ title, actual: "4%", forecast: "3%" })).toEqual({ tone: "neutral", label: "Context dependent" });
  });
  it("never colors future or unpublished data as an outcome", () => {
    expect(meaning({ actual: "-1%", scheduledAt: "2026-10-10T12:30:00Z" }).tone).toBe("neutral");
    expect(meaning({ actual: "+1%", publishedAt: "2026-10-10T12:30:00Z" }).tone).toBe("neutral");
    expect(meaning({ kind: "speech", actual: "+1%" }).tone).toBe("neutral");
  });
  it("provides an Arabic comparison label without changing the underlying result", () => {
    expect(newsResultMeaning(event, "ar", now)).toEqual({ tone: "negative", label: "أقل من السابق المعدّل" });
    expect(event.actual).toBe("29K");
  });
});

describe("Published economic readings", () => {
  it("keeps literal positive values distinct from a below-forecast comparison", () => {
    const { meaning, comparison } = readNewsResult({ title: "CPI", actual: "+0.1%", forecast: "0.2%", previous: null }, "en");
    expect(meaning.label).toBe("Positive value");
    expect(comparison).toEqual({ raw: "0.2%", label: "Below forecast", change: -1 });
  });
  it("compares compatible scales without floating point drift", () => {
    const { meaning, comparison } = readNewsResult({ ...event, actual: "1.001K", forecast: "1,001" }, "en");
    expect(meaning.tone).toBe("neutral");
    expect(comparison).toEqual({ raw: "1,001", label: "In line with forecast", change: 0 });
  });
  it("uses the last compatible baseline without guessing when no reading matches", () => {
    const result = { ...event, actual: "2.5%", forecast: "200K", revised: "2–3%", previous: "2.3%" };
    expect(readNewsResult(result, "ar").comparison).toEqual({ raw: "2.3%", label: "أعلى من السابق", change: 1 });
    const incompatible = readNewsResult({ ...result, previous: "$3%" }, "en");
    expect(incompatible.comparison).toBeNull();
    expect(incompatible.meaning).toEqual({ tone: "neutral", label: "No comparison" });
  });
  it("does not collapse unusually precise readings into a false match", () => {
    const actual = "12345678901234567";
    const forecast = "12345678901234568";
    expect(readNewsResult({ ...event, actual, forecast }, "en").comparison).toBeNull();
  });
});

describe("plain-language outcomes for published economic indicators", () => {
  it.each([
    ["Retail sales (MoM)", "+0.2%", "+0.4%", "negative", "Weaker sales reading"],
    ["GDP growth (annualized, second estimate)", "−0.2%", "−0.4%", "positive", "Stronger growth reading"],
    ["Initial jobless claims", "190K", "0.2M", "positive", "Stronger jobs reading"],
    ["Unemployment rate", "+4.3%", "4.2%", "negative", "Weaker jobs reading"],
    ["Employment Situation (nonfarm payrolls)", "29K", "150K", "negative", "Weaker jobs reading"],
    ["Industrial production", "0.3%", "0.3%", "neutral", "As expected"],
    ["Consumer Price Index (MoM)", "+0.5%", "0.3%", "mixed", "Mixed implications"],
    ["Fed interest rate decision", "3%", "4%", "mixed", "Mixed implications"],
    ["GDP deflator", "3%", "4%", "mixed", "Mixed implications"],
    ["Debt to GDP", "70%", "90%", "neutral", "Effect unclear"],
    ["Durable goods inventories", "1.5%", "2%", "neutral", "Effect unclear"],
    ["Nonfarm payrolls", "+150K", "2%", "neutral", "No comparable figure"],
  ])("separates the %s comparison from its literal sign", (title, actual, forecast, tone, label) => {
    expect(releaseVerdict({ title, actual, forecast }, "en")).toEqual({ tone, label });
    expect(releaseVerdict({ title, actual, forecast }, "ar").tone).toBe(tone);
  });
  it("uses the corrected prior reading and never infers direction from the sign alone", () => {
    expect(releaseVerdict({ ...event, previous: "10K", revised: "100K" }, "ar"))
      .toEqual({ tone: "negative", label: "قراءة أضعف لمؤشر التوظيف" });
    expect(releaseVerdict({ ...event, revised: "29K" }, "en")).toEqual({ tone: "neutral", label: "Unchanged" });
    for (const actual of ["−10%", "+200K", "غير متاح", null]) {
      expect(releaseVerdict({ title: "Retail sales", actual }, "en").tone).toBe("neutral");
    }
  });
});
