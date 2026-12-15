import { describe, expect, it } from "vitest";
import { estimateQuote, formatUsdt, parseQuoteNumber } from "./quote-math";

describe("fixed-point estimates for the public calculator", () => {
  it("accepts local decimal and digit forms without guessing grouping or rounding inputs", () => {
    expect(parseQuoteNumber("١٠٠٠٫٥", "ils")).toBe(BigInt(100050));
    expect(parseQuoteNumber("۳٫۶۰", "rate")).toBe(BigInt(3600000));
    expect(parseQuoteNumber("0", "cost")).toBe(BigInt(0));
    for (const bad of ["0", "0.001", "-2", "1,000", "١٬٠٠٠", "1e2", "5a", "Infinity", "", "2.3.4"]) {
      expect(parseQuoteNumber(bad, "ils")).toBeNull();
    }
  });

  it("matches the worked examples and preserves exact multiples", () => {
    expect(formatUsdt(estimateQuote("buy", "ils", BigInt(100000), BigInt(3600000), BigInt(1200)))).toBe("274.444444 USDT");
    expect(formatUsdt(estimateQuote("sell", "ils", BigInt(100000), BigInt(3620000), BigInt(1200)))).toBe("279.558012 USDT");
    for (const side of ["buy", "sell"] as const) {
      expect(formatUsdt(estimateQuote(side, "ils", BigInt(360), BigInt(3600000), BigInt(0)))).toBe("1 USDT");
    }
  });

  it("uses the nearest safe micro-unit for budgets and targets, including extreme inputs", () => {
    const one = BigInt(1);
    const zero = BigInt(0);
    const factor = BigInt(10_000_000_000);
    for (const amount of ["1","20","12345","99999999999999"].map(BigInt)) {
      for (const rate of ["1","10000","2000000","3621189","999999999999999999"].map(BigInt)) {
        for (const cost of [zero, one, BigInt(1200), amount, amount + one]) {
          const bought = estimateQuote("buy", "ils", amount, rate, cost);
          const sold = estimateQuote("sell", "ils", amount, rate, cost);
          if (amount <= cost) expect(bought).toBe(zero);
          else {
            expect(bought * rate <= (amount - cost) * factor).toBe(true);
            expect((bought + one) * rate > (amount - cost) * factor).toBe(true);
          }
          expect(sold * rate >= (amount + cost) * factor).toBe(true);
          expect((sold - one) * rate < (amount + cost) * factor).toBe(true);
        }
      }
    }
  });
});
