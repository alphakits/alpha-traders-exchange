import { renderToString } from "react-dom/server";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QuoteComparison } from "./quote-comparison";

function edit(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
}

const summary = () => screen.getByRole("status").textContent;
const firstQuote = () => within(screen.getByRole("group", { name: "Quote A" }));

describe("public USDT quote comparison", () => {
  it("adds fixed costs once and changes the cheaper quote as volume changes", () => {
    render(<QuoteComparison locale="en" side="buy" />);
    expect(firstQuote().getByText("₪1,812.00")).toBeTruthy();
    expect(summary()).toBe("Quote B costs ₪2.00 less.");
    const amount = screen.getByLabelText("Amount in USDT");
    edit(amount, "600");
    expect(summary()).toContain("equal");
    edit(amount, "1000");
    expect(summary()).toBe("Quote A costs ₪8.00 less.");
    fireEvent.click(screen.getByRole("button", { name: "Reset example" }));
    expect(summary()).toBe("Quote B costs ₪2.00 less.");
  });

  it("subtracts selling costs, compares net proceeds and flags a loss", () => {
    render(<QuoteComparison locale="en" side="sell" />);
    expect(firstQuote().getByText("₪1,798.00")).toBeTruthy();
    expect(summary()).toBe("Quote B leaves you with ₪2.00 more.");
    edit(firstQuote().getByLabelText("Fixed costs (ILS)"), "0");
    expect(summary()).toBe("Quote A leaves you with ₪10.00 more.");
    edit(screen.getByLabelText("Amount in USDT"), "1");
    edit(firstQuote().getByLabelText("Fixed costs (ILS)"), "4");
    expect(firstQuote().getByText("−₪0.38")).toBeTruthy();
    expect(summary()).toContain("no proceeds");
  });

  it("rounds half an agora up exactly, even for decimal USDT quantities", () => {
    render(<QuoteComparison locale="en" side="buy" />);
    edit(screen.getByLabelText("Amount in USDT"), "0.5");
    edit(firstQuote().getByLabelText("ILS per USDT"), "2.01");
    edit(firstQuote().getByLabelText("Fixed costs (ILS)"), "0");
    expect(firstQuote().getByText("₪1.01")).toBeTruthy();
    edit(screen.getByLabelText("Amount in USDT"), "0.499999");
    expect(firstQuote().getByText("₪1.00")).toBeTruthy();
  });

  it("never compares missing values, ambiguous grouping, negative costs or invalid precision", () => {
    render(<QuoteComparison locale="en" side="buy" />);
    for (const [label, invalid] of [
      ["Amount in USDT", ["", "0", "1,000", "1e2", "0.0000001"]],
      ["ILS per USDT", ["-1", "0", "Infinity"]],
      ["Fixed costs (ILS)", ["-2", "0.005"]],
    ] as const) {
      const input = label === "Amount in USDT" ? screen.getByLabelText(label) : firstQuote().getByLabelText(label);
      for (const value of invalid) {
        edit(input, value);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(summary()).toContain("Use positive amounts");
      }
      fireEvent.click(screen.getByRole("button", { name: "Reset example" }));
    }
  });

  it("accepts Arabic and Persian numerals and keeps RTL currency isolated", () => {
    render(<QuoteComparison locale="ar" side="buy" />);
    edit(screen.getByLabelText("الكمية بعملة USDT"), "١٠٠٠");
    edit(screen.getAllByLabelText("شيكل لكل USDT")[0], "۳٫۶۰");
    expect(screen.getByRole("region").dir).toBe("rtl");
    expect(summary()).toContain("العرض الأول");
    expect(screen.getByText("₪8.00").dir).toBe("ltr");
    expect(screen.getByRole("link").getAttribute("href")).toBe("/ar/terms#fees");
  });

  it("identifies the Hebrew language and the English terms handoff", () => {
    render(<QuoteComparison locale="he" side="sell" />);
    expect(screen.getByRole("region").lang).toBe("he");
    expect(screen.getByRole("region").dir).toBe("rtl");
    expect(summary()).toContain("הצעה ב׳");
    expect(screen.getByRole("link", { name: /באנגלית/ }).getAttribute("href")).toBe("/en/terms#fees");
  });
});

describe("USDT quote examples", () => {
  for (const locale of ["en", "ar", "he"] as const) {
    it.each(["buy", "sell"] as const)(`${locale} %s keeps the example fixed until it can recalculate`, side => {
      const element = <QuoteComparison locale={locale} side={side} />;
      const container = document.body.appendChild(document.createElement("div"));
      container.innerHTML = renderToString(element);
      const view = within(container);
      const fields = view.getAllByRole<HTMLInputElement>("textbox");
      const reset = container.querySelector("button")!;
      expect(fields).toHaveLength(5);
      expect(fields.every(field => field.disabled)).toBe(true);
      expect(reset.disabled).toBe(true);
      expect(view.getByText(/JavaScript/)).toBeTruthy();
      expect(view.getByRole("status").textContent).toContain("₪2.00");

      render(element, { container, hydrate: true });
      expect(fields.every(field => !field.disabled)).toBe(true);
      expect(reset.disabled).toBe(false);
      expect(view.queryByText(/JavaScript/)).toBeNull();
      fireEvent.change(fields[0], { target: { value: locale === "ar" ? "٦٠٠" : "600" } });
      const total = side === "buy" ? "₪2,172.00" : "₪2,160.00";
      expect(view.getAllByText(total)).toHaveLength(2);
      fireEvent.click(reset);
      expect(fields[0].value).toBe("500");
      expect(view.getByRole("status").textContent).toContain("₪2.00");
    });
  }
});
