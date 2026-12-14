import { describe, expect, it } from "vitest";
import { formatListingCardUsdt, formatListingTradeLimit, formatMoneyAmount, formatMoneyNumber, splitAccentText } from "@alpha-traders/contracts";

const parts = (s: string) => splitAccentText(s, { groupQuantities: true });
const visible = (s: string) => parts(s)?.map(p => p.text).join("") ?? s;
const green = (s: string) => parts(s)?.filter(p => p.tone === "money").map(p => p.text) ?? [];

describe("financial presentation in English and Arabic", () => {
  it("groups thousands without rounding, converting or padding stored digits", () => {
    expect(["99", "100", "999", "1000", "12345.000001", "999999999999999999999.5000", "١٢٣٤٥٫٠٠", "-12345.67"].map(formatMoneyNumber))
      .toEqual(["99", "100", "999", "1,000", "12,345.000001", "999,999,999,999,999,999,999.5000", "١٢,٣٤٥٫٠٠", "-12,345.67"]);
    expect(formatMoneyNumber("12,345.000001")).toBe("12,345.000001");
  });
  it("shows only whole USDT on listing cards without rounding up", () => {
    expect(["15,000.22", "15000.00", 15000.99, "١٣٬٧٦٢٫٣٧٦٢٣٧", "999999999999.999999", "0.99", 0].map(formatListingCardUsdt))
      .toEqual(["15,000", "15,000", "15,000", "13,762", "999,999,999,999", "0", "0"]);
    expect([null, "", "15,00.22"].map(formatListingCardUsdt)).toEqual(["—", "—", "—"]);
    expect(formatMoneyNumber("13762.376237")).toBe("13,762.376237");
  });
  it("shows the exact executable listing limits, including fractions smaller than one whole USDT", () => {
    expect(["100.99", "١٥٬٠٠٠٫٢٢", "999999999999.999999", "0.000001", 0, null, "bad"].map(formatListingTradeLimit))
      .toEqual(["100.99", "15,000.22", "999,999,999,999.999999", "0.000001", "0", "—", "—"]);
  });
  it("accents currency symbols, two-decimal prices, ranges, labels and translated amounts", () => {
    expect(green("Price / AMOUNT: $15000.50 • 1000–12000 USDT | ₪ | $")).toEqual(["Price", "AMOUNT: $15,000.50", "1,000.00–12,000.00 USDT", "₪", "$"]);
    expect(green("المبلغ: ١٢٣٤٥٫٠٠ والسعر بالشيكل، كمية USDT")).toEqual(["المبلغ: 12,345.00", "والسعر", "بالشيكل", "كمية", "USDT"]);
    expect(green("USD 1000.5000")).toEqual(["USD 1,000.50"]);
    expect(green("اختر سعرًا للدفع")).toEqual(["سعرًا"]);
    expect(green("$USDT and $BTC")).toEqual(["$", "USDT", "$"]);
    expect(splitAccentText("1000 USDT", { groupNumbers: false })?.[0].text).toBe("1000 USDT");
  });
  it("groups counts without changing opaque identifiers, dates, addresses or codes", () => {
    const original = "Trade #12345, ID AT-123456, 2026-11-01, +972501234567, OTP 123456, 0x1234USDTabc, https://example.org/USDT/12345, usdt12345@example.org; 15000+ trades / ١٠٠٠ صفقة.";
    expect(visible(original)).toBe(original.replace("15000+ trades", "15,000+ trades").replace("١٠٠٠ صفقة", "١,٠٠٠ صفقة"));
    expect(green(original)).toEqual([]);
    expect(visible("Completed trades: 12345 · المشاهدات:١٥٠٠٠ · ID:12345")).toBe("Completed trades: 12,345 · المشاهدات:١٥,٠٠٠ · ID:12345");
  });

  it.each([
    ["17119.933939", "17,119.93"],
    ["32880.066061", "32,880.07"],
    ["1000", "1,000.00"],
    ["001000.120000", "1,000.12"],
    ["1.005", "1.01"],
    ["999.995", "1,000.00"],
    ["999999999999999999.999999", "1,000,000,000,000,000,000.00"],
    ["9007199254740993.015", "9,007,199,254,740,993.02"],
    ["١٧٬١١٩٫٩٣٣٩٣٩", "17,119.93"],
    ["۳۲٬۸۸۰٫۰۶۶۰۶۱", "32,880.07"],
    ["-12345.675", "-12,345.68"],
    ["−1.005", "-1.01"],
    ["-0.004", "0.00"],
    ["+0.005", "+0.01"],
    [".5", "0.50"],
    [".005", "0.01"],
    ["0.000001", "0.00"],
    ["0", "0.00"],
    ["1e3", "1,000.00"],
    ["1.005e2", "100.50"],
    ["5e-3", "0.01"],
    ["1e-7", "0.00"],
    ["1e21", "1,000,000,000,000,000,000,000.00"],
  ])("formats monetary amount %s as %s without floating-point conversion", (value, expected) => {
    expect(formatMoneyAmount(value)).toBe(expected);
  });

  it("supports numeric values and explicit currency strings with a separate money label", () => {
    expect(formatMoneyAmount(17119.933939)).toBe("17,119.93");
    expect(formatMoneyAmount(1e-7)).toBe("0.00");
    expect(formatMoneyAmount(1e21)).toBe("1,000,000,000,000,000,000,000.00");
    expect(formatMoneyAmount("17,119.933939 USDT")).toBe("17,119.93 USDT");
    expect(formatMoneyAmount("₪ 1000")).toBe("₪ 1,000.00");
    expect(green(".5 USDT and -.005 USDT")).toEqual(["0.50 USDT", "-0.01 USDT"]);
    expect([NaN, Infinity, -Infinity, "NaN", "Infinity"].map(formatMoneyAmount)).toEqual(["—", "—", "—", "—", "—"]);
  });

  it("preserves unsupported input, opaque text and counts, and can opt out of money formatting", () => {
    const protectedValues = ["—", "", "AT-123456", "2026-11-28", "+972501234567@example.org", "https://example.org/USDT/12345", "1,00.50", "1e999999"];
    expect(protectedValues.map(formatMoneyAmount)).toEqual(protectedValues);
    expect(visible("12 completed trades · 12345 reviews · Total: 17119.933939 USDT")).toBe("12 completed trades · 12,345 reviews · Total: 17,119.93 USDT");
    expect(splitAccentText("17119.933939 USDT", { groupNumbers: false })?.map(part => part.text).join("")).toBe("17119.933939 USDT");
  });

  it.each([
    ["Price +10% Dec 1", "Price +10% Dec 1"],
    ["Amount 50%", "Amount 50%"],
    ["Price 5% | 1000 USDT", "Price 5% | 1,000.00 USDT"],
    ["Price 10–30%", "Price 10–30%"],
    ["السعر +١٠٪", "السعر +١٠٪"],
    ["Price 2026-11-28", "Price 2026-11-28"],
    ["Price: 28/11/2026", "Price: 28/11/2026"],
    ["Price 2026 - 11 - 28", "Price 2026 - 11 - 28"],
    ["Price 10:30", "Price 10:30"],
    ["Amount 10:30:00", "Amount 10:30:00"],
    ["Price 10 : 30", "Price 10 : 30"],
    ["Price 10 hours", "Price 10 hours"],
    ["Amount 1500 days", "Amount 1,500 days"],
    ["Price AT-123456 / 1000 USDT", "Price AT-123456 / 1,000.00 USDT"],
    ["Price #12345 | 1000 USDT", "Price #12345 | 1,000.00 USDT"],
    ["Price 10–30 USDT", "Price 10.00–30.00 USDT"],
    ["Price 1000 USDT - 2000 USDT", "Price 1,000.00 USDT - 2,000.00 USDT"],
    ["Price $1000 - $2000", "Price $1,000.00 - $2,000.00"],
    ["Price 1000 USDT / 2000 USDT", "Price 1,000.00 USDT / 2,000.00 USDT"],
    ["Amount: 1000", "Amount: 1,000.00"],
    ["Price ₪12345.675", "Price ₪12,345.68"],
  ])("preserves nonmonetary numeric context in %s while formatting prices", (value, expected) => {
    expect(visible(value)).toBe(expected);
  });
});
