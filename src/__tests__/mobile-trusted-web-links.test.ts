import { describe, expect, it } from "vitest";
import { trustedWebUrl } from "../../apps/mobile/src/navigation/trusted-web-links";

describe("native trusted website links", () => {
  it.each(["en", "ar"] as const)("opens the account verification flow in %s", locale => {
    expect(trustedWebUrl("accountVerification", locale)).toBe(`https://www.alphatraders.co.il/${locale}/verify-account`);
  });

  it("keeps account and legal handoffs on the production origin", () => {
    expect(trustedWebUrl("forgotPassword", "ar")).toBe(
      "https://www.alphatraders.co.il/ar/forgot-password",
    );
    expect(trustedWebUrl("accountSettings", "en")).toBe(
      "https://www.alphatraders.co.il/en/settings",
    );
    expect(trustedWebUrl("accountDeletion", "en")).toBe(
      "https://www.alphatraders.co.il/en/account-deletion",
    );
    expect(trustedWebUrl("privacyPolicy", "ar")).toBe(
      "https://www.alphatraders.co.il/ar/privacy-policy",
    );
    expect(trustedWebUrl("terms", "en")).toBe(
      "https://www.alphatraders.co.il/en/terms",
    );
    expect(trustedWebUrl("support", "ar")).toBe(
      "https://www.alphatraders.co.il/ar/support",
    );
    expect(trustedWebUrl("sellerApplication", "ar")).toBe(
      "https://www.alphatraders.co.il/ar/usdt-exchange",
    );
    expect(trustedWebUrl("sellerWorkspace", "en")).toBe(
      "https://www.alphatraders.co.il/en/usdt-exchange#my-listings-section",
    );
  });
});
