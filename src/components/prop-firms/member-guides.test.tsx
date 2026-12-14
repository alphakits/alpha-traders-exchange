// @vitest-environment node
import type { AnchorHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Directory from "@/app/[locale]/prop-firms/page";
import Guide from "@/app/[locale]/prop-firms/[firm]/page";
import { propFirms } from "@/lib/prop-firms";

vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: async () => ({ id: "guide-reader" }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} />,
}));

const originalFirms = ["apex", "topstep", "my-funded-futures", "ftmo", "fundingpips"];

for (const locale of ["en", "ar"] as const) {
  describe(`${locale} member guides`, () => {
    it("lists every original company and opens its guide from the directory", async () => {
      const html = renderToStaticMarkup(await Directory({ params: Promise.resolve({ locale }) }));
      for (const slug of originalFirms) expect(html).toContain(`href="/prop-firms/${slug}"`);
      expect(html).not.toContain("/prop-firm-offers");
    });

    for (const firm of propFirms) {
      it.each(firm.programs)("renders " + firm.name + " / $name at every supported size", async program => {
        expect(program.sources.length).toBeGreaterThan(0);
        expect(firm.faqs.length).toBeGreaterThan(0);
        for (const tier of program.tiers) {
          const page = await Guide({
            params: Promise.resolve({ locale, firm: firm.slug }),
            searchParams: Promise.resolve({ program: program.id, size: String(tier.size) }),
          });
          expect(page.props.initialProgram).toBe(program.id);
          expect(page.props.initialSize).toBe(tier.size);
          const html = renderToStaticMarkup(page);
          expect(html).toContain(`dir="${locale === "ar" ? "rtl" : "ltr"}"`);
          expect(html).toContain(`value="${program.id}" selected=""`);
          for (const id of ["evaluation-rules", "payout-rules", "firm-faq", "payout-calculator"]) {
            expect(html).toContain(`id="${id}"`);
          }
          for (const source of program.sources) {
            expect(new URL(source.url).protocol).toBe("https:");
            expect(html).toContain(source.url.replaceAll("&", "&amp;"));
          }
          expect(html).not.toMatch(/NaN|\$undefined|prop-firm-offers/);
        }
      });
    }
  });
}
