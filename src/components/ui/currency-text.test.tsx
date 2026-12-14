import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { brandText, currencyText, moneyText } from "./currency-text";

describe("currency text", () => {
  it("preserves complete labels and Arabic text while coloring full monetary amounts", () => {
    const value = "تم شراء 11,126 USDT · USDT / ILS · 3,874 usdt remaining";
    const { container, rerender } = render(<p>{currencyText(value)}</p>);
    expect(container.textContent).toBe("تم شراء 11,126.00 USDT · USDT / ILS · 3,874.00 usdt remaining");
    expect(container.querySelectorAll(".currency-usdt")).toHaveLength(4);
    expect(container.querySelector(".currency-money")?.textContent).toBe("11,126.00 USDT");
    rerender(<p>{currencyText("15,000 USDT")}</p>);
    expect(container.textContent).toBe("15,000.00 USDT");
    expect(container.querySelectorAll(".currency-usdt")).toHaveLength(1);
  });
  it("keeps form labels accessible and does not modify unrelated words or numbers", () => {
    const { container } = render(<><label htmlFor="amount">{currencyText("USDT Amount")}</label><input id="amount" /><p>{currencyText("USDTlike USD 15,000")}</p></>);
    expect(screen.getByLabelText("USDT Amount")).toBeTruthy();
    expect(container.querySelector("p .currency-money")?.textContent).toBe("USD 15,000.00");
    expect(container.querySelector("p")?.firstChild?.textContent).toBe("USDTlike ");
    expect(currencyText(15_000)).toBe("15,000");
    expect(currencyText(null)).toBeNull();
  });
  it("accents English and Arabic brand mentions without changing copy or currency styling", () => {
    const value = "Alpha Traders · ALPHA TRADERS · ألفا تريدرز: 15,000 USDT";
    const { container, rerender } = render(<p>{brandText(value)}</p>);
    expect(container.textContent).toBe("Alpha Traders · ALPHA TRADERS · ألفا تريدرز: 15,000.00 USDT");
    expect(container.querySelectorAll(".brand-alpha-traders")).toHaveLength(3);
    expect(container.querySelector(".currency-usdt")?.textContent).toBe("15,000.00 USDT");
    rerender(<p>{brandText("تم استلام إشعار من Alpha Traders")}</p>);
    expect(container.querySelectorAll(".brand-alpha-traders")).toHaveLength(1);
    expect(container.querySelector(".brand-alpha-traders")?.textContent).toBe("Alpha Traders");
  });
  it("preserves mixed children and does not accent partial names or inject markup", () => {
    const { container } = render(<p>{brandText(["Alpha Traders", " & ", <strong key="amount">USDT</strong>, " Alpha Traderslike <script>alert(1)</script>"])}</p>);
    expect(container.querySelectorAll(".brand-alpha-traders")).toHaveLength(1);
    expect(container.querySelector("strong")?.textContent).toBe("USDT");
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });

  it.each([
    ["₪1050000.00", "₪1,050,000.00"],
    ["350000 USDT", "350,000.00 USDT"],
    ["ILS 12000.50", "ILS 12,000.50"],
    ["12000.50 ILS", "12,000.50 ILS"],
    ["usdt 1234.000001", "usdt 1,234.00"],
    ["1000 – 25000 USDT", "1,000.00 – 25,000.00 USDT"],
    ["₪-1000.00", "₪-1,000.00"],
    ["9007199254740993.123456 USDT", "9,007,199,254,740,993.12 USDT"],
  ])("groups and accents %s with two decimal places", (value, expected) => {
    const { container } = render(<p>{currencyText(value)}</p>);
    expect(container.textContent).toBe(expected);
    expect(container.querySelector(".currency-money")?.textContent).toBe(expected);
  });

  it("groups trade counts while preserving ratings, IDs, percentages, dates and network numbers", () => {
    const value = "Trust 65.0 · Rating 5.00 · 1000 trades · AT-001000 · 1% · 24/09/2026 · TRC20 · BEP20 · ₪1050000.00 · 2 min";
    const { container, rerender } = render(<p>{currencyText(value)}</p>);
    expect(container.textContent).toBe(value.replace("1000 trades", "1,000 trades").replace("1050000", "1,050,000"));
    expect([...container.querySelectorAll(".currency-money")].map(node => node.textContent)).toEqual(["₪1,050,000.00"]);
    rerender(<p>{currencyText("تم شراء 15000 USDT مقابل 45000 ILS · 2 صفقات")}</p>);
    expect(container.textContent).toBe("تم شراء 15,000.00 USDT مقابل 45,000.00 ILS · 2 صفقات");
    expect([...container.querySelectorAll(".currency-money")].map(node => node.textContent)).toEqual(["15,000.00 USDT", "45,000.00 ILS"]);
  });

  it("renders a split symbol and value as a single green price", () => {
    const { container } = render(<p>{currencyText(["$", 12000.25])}</p>);
    expect(container.querySelector(".currency-money")?.textContent).toBe("$12,000.25");
  });

  it("formats explicitly identified amounts whose currency is in a separate label", () => {
    const { container, rerender } = render(<p>{moneyText("1000.000001")}</p>);
    expect(container.querySelector(".currency-money")?.textContent).toBe("1,000.00");
    expect(container.querySelector("bdi.currency-money")?.getAttribute("dir")).toBe("ltr");
    rerender(<p>{moneyText("1050000.00")}</p>);
    expect(container.querySelector(".currency-money")?.textContent).toBe("1,050,000.00");
    expect(currencyText("1000")).toBe("1000");
  });

  it.each([
    ["15,000 USDT", "15,000 USDT"],
    ["100.123456 – 15,000.22 USDT", "100.123456 – 15,000.22 USDT"],
    ["₪3.1", "₪3.1"],
    ["1000 trades", "1,000 trades"],
    ["١٥٠٠٠٫٠٠ USDT", "١٥,٠٠٠٫٠٠ USDT"],
  ])("preserves existing marketplace card presentation for %s when opted in", (value, expected) => {
    const { container } = render(<p>{currencyText(value, { preserveMoneyPrecision: true })}</p>);
    expect(container.textContent).toBe(expected);
  });

  it("keeps default money fixed to two decimals outside the card precision exception", () => {
    const { container, rerender } = render(<p>{currencyText("15,000 USDT")}</p>);
    expect(container.textContent).toBe("15,000.00 USDT");
    rerender(<p>{currencyText("100.123456 – 15,000.22 USDT")}</p>);
    expect(container.textContent).toBe("100.12 – 15,000.22 USDT");
    rerender(<p>{currencyText("₪3.1")}</p>);
    expect(container.textContent).toBe("₪3.10");
    rerender(<p>{currencyText(["1000", " USDT"], { preserveMoneyPrecision: true, groupNumbers: false })}</p>);
    expect(container.textContent).toBe("1000 USDT");
  });
});
