import { WHATSAPP_EVENT_TEMPLATES } from "@/lib/whatsapp-platform";

/** Synthetic approval evidence for local tests. Never used by platform configuration. */
export function tradeRoomButtonEvidence(wabaId: string) {
  return {
    wabaId,
    reference: "isolated-test-only",
    templates: Object.values(WHATSAPP_EVENT_TEMPLATES).flatMap(definition => (["en", "ar"] as const).map(locale => ({
      name: definition.name,
      language: definition.languageCodes[locale],
      status: "APPROVED",
      category: "UTILITY",
      components: [
        { type: "BODY", text: definition.previews[locale] },
        { type: "BUTTONS", buttons: [{
          type: "URL",
          text: locale === "en" ? "Open Trade Room" : "فتح غرفة التداول",
          url: `https://www.alphatraders.co.il/${locale}/login?redirectTo={{1}}`,
        }] },
      ],
    }))),
  };
}
