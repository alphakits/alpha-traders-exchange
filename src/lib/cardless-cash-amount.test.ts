import { describe, expect, it } from "vitest";
import { getPurchaseMinimumTrade, calculateCardlessUsdtAmount, getCardlessCashAmountOptions, parseCardlessCashAmount, validateCardlessIlsAmount } from "@alpha-traders/contracts";
import { calculateFiatAmount, calculateTradePaymentTotal, listingAmountIssue } from "./trade-amount";

describe("bank cash withdrawal amounts", () => {
  it("enforces inclusive limits at six decimals across grouped and localized quantities", () => {
    const listing = { availableAmount: "2,000", minimumTrade: "٥٠٠", maximumTrade: "1,000" };
    for (const amount of ["325.107138", "354.662332", "499.999999"]) expect(listingAmountIssue(listing, amount)).toBe("minimum");
    for (const amount of ["500", "500.000001", "1,000"]) expect(listingAmountIssue(listing, amount)).toBeNull();
    expect(listingAmountIssue(listing, "1000.000001")).toBe("maximum");
    expect(listingAmountIssue(listing, "500", "499.999999")).toBe("available");
    expect(listingAmountIssue(listing, "500.0000001")).toBe("invalid");
    expect(listingAmountIssue({ ...listing, minimumTrade: "oops" }, "500")).toBe("minimum");
    expect(listingAmountIssue({ ...listing, maximumTrade: "oops" }, "500")).toBe("maximum");
  });

  it("keeps every offered two-sided-fee cash amount exact without exceeding inventory", () => {
    for (const price of ["0.01", "2.85", "3.03", "3.20", "3.27"]) {
      const options = getCardlessCashAmountOptions(price, 1, 1000000, true);
      expect(options).toHaveLength(100);
      for (const { ilsAmount, usdtAmount } of options) {
        expect(calculateTradePaymentTotal(usdtAmount, price, true)).toBe(Number(ilsAmount).toFixed(2));
        expect(Number(usdtAmount)).toBeGreaterThanOrEqual(1);
        expect(Number(usdtAmount)).toBeLessThanOrEqual(1000000);
      }
    }
  });

  it.each(["0", "99", "101", "540", "794", "1729", "10001", "10100", "100.01", "1e3", "-100"])("rejects %s", (value) => expect(parseCardlessCashAmount(value)).toBeNull());
  it("accepts all hundred multiples and localized digits", () => {
    for (let cash = 100; cash <= 10000; cash += 100) expect(parseCardlessCashAmount(String(cash))).toBe(cash.toFixed(2));
    expect(parseCardlessCashAmount("١٥٠٠")).toBe("1500.00");
  });
  it("derives USDT from the hundred-step code including the fee without exceeding a fixed listing", () => {
    expect(calculateCardlessUsdtAmount("1300", "3.10", true)).toBe("415.202811");
    expect(calculateTradePaymentTotal("415.202811", "3.10", true)).toBe("1300.00");
    expect(getPurchaseMinimumTrade("420", true)).toBe(420);
    expect(getPurchaseMinimumTrade("420", false)).toBe(420);
    const options = getCardlessCashAmountOptions("3.10", getPurchaseMinimumTrade("420", true), 420, true);
    expect(options).toEqual([]);
    expect(getCardlessCashAmountOptions("3.10", "415.202811", "420", true)).toEqual([{ ilsAmount: "1300", usdtAmount: "415.202811" }]);
    expect(validateCardlessIlsAmount("1300", "1315.02")).toBeNull();
    expect(validateCardlessIlsAmount("1315.02", "1315.02")).toBeNull();
  });

  it("keeps the exact ILS cash total at listing and offer prices", () => {
    for (const price of ["3.27", "3.20", "3.03", "2.92"]) for (let cash = 100; cash <= 10000; cash += 100) {
      const usdt = calculateCardlessUsdtAmount(String(cash), price)!;
      expect(calculateFiatAmount(usdt, price)).toBe(cash.toFixed(2));
      expect(validateCardlessIlsAmount(String(cash), calculateFiatAmount(usdt, price)!)).toBe(cash.toFixed(2));
    }
  });
  it("rejects a mismatched bank cash amount", () => expect(validateCardlessIlsAmount("500", "540.00")).toBeNull());

  it("excludes the reported 660.066007 overflow without changing the bank cash amount", () => {
    expect(calculateCardlessUsdtAmount("2000", "3.03")).toBe("660.066007");
    expect(getCardlessCashAmountOptions("3.03", 600, 660)).toEqual([{ ilsAmount: "1900", usdtAmount: "627.062706" }]);
    expect(calculateFiatAmount("660", "3.03")).toBe("1999.80");
    expect(validateCardlessIlsAmount("2000", "1999.80")).toBeNull();
  });

  it("respects inclusive fractional limits and the available balance", () => {
    expect(getCardlessCashAmountOptions("3.03", "660.066007", "660.066007")).toEqual([{ ilsAmount: "2000", usdtAmount: "660.066007" }]);
    expect(getCardlessCashAmountOptions("3.03", "627.062706", "660.066006")).toEqual([{ ilsAmount: "1900", usdtAmount: "627.062706" }]);
    expect(getCardlessCashAmountOptions("3.20", 600, 625)).toEqual([{ ilsAmount: "2000", usdtAmount: "625" }]);
  });

  it("returns no choices when no cash multiple fits or inputs are invalid", () => {
    expect(getCardlessCashAmountOptions("3.03", 650, 660)).toEqual([]);
    expect(getCardlessCashAmountOptions("0", 600, 660)).toEqual([]);
    expect(getCardlessCashAmountOptions("invalid", 600, 660)).toEqual([]);
    expect(getCardlessCashAmountOptions("3.03", 661, 660)).toEqual([]);
    expect(getCardlessCashAmountOptions("3.03", 0, 0)).toEqual([]);
  });

  it("keeps every selectable amount within limits and equal to its cash total", () => {
    for (const price of ["2.85", "3.03", "3.20", "3.27"]) {
      const options = getCardlessCashAmountOptions(price, 600, 660);
      for (const { ilsAmount, usdtAmount } of options) {
        expect(Number(usdtAmount)).toBeGreaterThanOrEqual(600);
        expect(Number(usdtAmount)).toBeLessThanOrEqual(660);
        expect(calculateFiatAmount(usdtAmount, price)).toBe(Number(ilsAmount).toFixed(2));
      }
    }
  });
});
