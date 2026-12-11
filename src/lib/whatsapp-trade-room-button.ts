import { z } from "zod";
import { APP_DESTINATION_ORIGIN } from "@/lib/internal-app-url";
import { getSignedOutPageDestination } from "@/lib/protected-page";
import { tradeRoomRequestIdFromPage } from "@/lib/trade-room-entry-path";
import { getTradeRoomConversationDestination } from "@/lib/trade-room-notification-destination";
import type { WhatsAppEventType, WhatsAppTemplateDefinition, WhatsAppTemplateLocale } from "@/lib/whatsapp-platform";

export type WhatsAppTradeRoomContext = Readonly<{ requestId: string; reason?: string | null }>;

const locales = ["en", "ar"] as const;
const labels = { en: "Open Trade Room", ar: "فتح غرفة التداول" };

function loginButtonPrefix(locale: WhatsAppTemplateLocale) {
  return `/${locale}/login?redirectTo=`;
}

// Only consume the reviewed fields of the operator's retained WABA template export.
const approvedTemplate = z.object({
  name: z.string(),
  language: z.enum(["en_US", "ar"]),
  status: z.literal("APPROVED"),
  category: z.literal("UTILITY"),
  parameter_format: z.literal("POSITIONAL").optional(),
  components: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("BODY"), text: z.string() }),
    z.object({
      type: z.literal("BUTTONS"),
      buttons: z.tuple([z.object({ type: z.literal("URL"), text: z.string(), url: z.string() })]),
    }),
  ])).length(2),
});

const approvalRecord = z.object({
  wabaId: z.string().regex(/^\d+$/),
  reference: z.string().trim().min(1),
  templates: z.array(approvedTemplate),
});

export function getTradeRoomButtonMode(env: NodeJS.ProcessEnv, definitions: readonly WhatsAppTemplateDefinition[]) {
  const record = env.META_WHATSAPP_TRADE_ROOM_URL_BUTTON_CONTRACT;
  if (record === undefined) return "buttonless";
  const provider = env.ALPHA_EXCHANGE_WHATSAPP_PROVIDER?.trim().toLowerCase() || "meta";
  if (provider !== "meta") return "invalid";

  let value: unknown;
  try {
    value = JSON.parse(record);
  } catch {
    return "invalid";
  }
  const parsed = approvalRecord.safeParse(value);
  if (!parsed.success) return "invalid";
  const { templates, wabaId } = parsed.data;
  if (wabaId !== env.META_WHATSAPP_WABA_ID?.trim() || templates.length !== definitions.length * locales.length) {
    return "invalid";
  }

  const matches = definitions.every(definition => locales.every(locale => {
    const entry = templates.find(t => t.name === definition.name && t.language === definition.languageCodes[locale]);
    const body = entry?.components.find(c => c.type === "BODY");
    const button = entry?.components.find(c => c.type === "BUTTONS")?.buttons[0];
    return body?.text === definition.previews[locale] && button?.text === labels[locale]
      && button.url === `${APP_DESTINATION_ORIGIN}${loginButtonPrefix(locale)}{{1}}`;
  }));
  return matches ? "url_button" : "invalid";
}

export function getTradeRoomButtonSuffix(
  context: WhatsAppTradeRoomContext | undefined,
  event: WhatsAppEventType,
  locale: WhatsAppTemplateLocale,
): string | null {
  if (locale !== "en" && locale !== "ar") return null;
  if (!context || typeof context.requestId !== "string") return null;
  const room = `/trade-room/${context.requestId}`;
  if (tradeRoomRequestIdFromPage(room) !== context.requestId) return null;
  // Provide only the canonical identity and trusted reason to the platform resolver.
  // Its legacy href fallback must never be used to construct a provider link.
  const reason = event === "trade_room_message" ? "trade_room_message"
    : event === "trade_room_reminder" && context.reason === "trade_room_poke" ? "trade_room_poke" : undefined;
  const target = getTradeRoomConversationDestination({ relatedRequestId: context.requestId, reason }) ?? room;
  const login = getSignedOutPageDestination(`/${locale}${target}`);
  const prefix = loginButtonPrefix(locale);
  return login.startsWith(prefix) ? login.slice(prefix.length) : null;
}
