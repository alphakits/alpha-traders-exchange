import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { currencyText, moneyText } from "../components/ui/currency-text";

const render = (value: ReturnType<typeof currencyText>) => renderToStaticMarkup(createElement("div", null, value));

describe("shared money rendering", () => {
  it("renders rounded standalone money as green without touching the raw amount", () => {
    const amount = "17119.933939";
    expect(render(moneyText(amount))).toBe('<div><bdi dir="ltr" class="currency-money currency-usdt">17,119.93</bdi></div>');
    expect(amount).toBe("17119.933939");
  });

  it("keeps two-decimal money left-to-right in translated text", () => {
    expect(render(currencyText("المتبقي: ٣٢٬٨٨٠٫٠٦٦٠٦١ USDT"))).toContain('<bdi dir="ltr" class="currency-money currency-usdt">32,880.07 USDT</bdi>');
  });

  it("handles currency and numbers supplied as adjacent JSX children", () => {
    expect(render(currencyText(["$", 12345.678]))).toContain('$12,345.68</bdi>');
    expect(render(currencyText(12))).toBe("<div>12</div>");
  });

  it("preserves exact amount text when a payment-reference detail explicitly opts out", () => {
    expect(render(currencyText("17119.933939 USDT", { groupNumbers: false }))).toContain('17119.933939 USDT</bdi>');
    expect(render(moneyText("17119.933939", { preserveMoneyPrecision: true }))).toContain('17,119.933939</bdi>');
  });
});
