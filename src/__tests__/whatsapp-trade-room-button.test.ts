// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { WHATSAPP_EVENT_TEMPLATES, type WhatsAppEventType } from "@/lib/whatsapp-platform";
import { getTradeRoomButtonMode, getTradeRoomButtonSuffix } from "@/lib/whatsapp-trade-room-button";
import { tradeRoomButtonEvidence } from "./fixtures/whatsapp-trade-room-button";

vi.mock("server-only", () => ({}));

const definitions = Object.values(WHATSAPP_EVENT_TEMPLATES);
const waba = "123456789";
type Evidence = ReturnType<typeof tradeRoomButtonEvidence>;
function mode(evidence: Evidence) {
  return getTradeRoomButtonMode({
    NODE_ENV: "test",
    META_WHATSAPP_WABA_ID: waba,
    META_WHATSAPP_TRADE_ROOM_URL_BUTTON_CONTRACT: JSON.stringify(evidence),
  }, definitions);
}

describe("local Meta Trade Room URL-button contract", () => {
  it("requires an explicit record for the configured WABA covering each reviewed variant", () => {
    expect(getTradeRoomButtonMode({ NODE_ENV: "test" }, definitions)).toBe("buttonless");
    expect(mode(tradeRoomButtonEvidence(waba))).toBe("url_button");
    for (const invalid of ["", "true", "invalid", "{}"]) {
      expect(getTradeRoomButtonMode({ NODE_ENV: "test", META_WHATSAPP_TRADE_ROOM_URL_BUTTON_CONTRACT: invalid }, definitions)).toBe("invalid");
    }
  });

  const mismatches: [string, (e: Evidence) => void][] = [
    ["another WABA", e => { e.wabaId = "987654321"; }],
    ["missing evidence reference", e => { e.reference = " "; }],
    ["missing language", e => { e.templates.pop(); }],
    ["duplicate in place of another variant", e => { e.templates[1] = e.templates[0]; }],
    ["unapproved variant", e => { e.templates[0].status = "PENDING"; }],
    ["wrong category", e => { e.templates[0].category = "MARKETING"; }],
    ["changed template name", e => { Object.assign(e.templates[0], { name: "unreviewed" }); }],
    ["changed body", e => { e.templates[0].components[0].text += " Changed"; }],
    ["wrong button label", e => { e.templates[1].components[1].buttons![0].text = "Other"; }],
    ["different button index", e => { e.templates[0].components[1].buttons!.unshift({ type: "QUICK_REPLY", text: "Other", url: "" }); }],
    ["different host", e => { e.templates[0].components[1].buttons![0].url = "https://fixture.invalid/en/login?redirectTo={{1}}"; }],
    ["wrong locale URL", e => { e.templates[1].components[1].buttons![0].url = e.templates[0].components[1].buttons![0].url; }],
    ["wrong URL variable", e => { e.templates[0].components[1].buttons![0].url += "/x"; }],
  ];
  it.each(mismatches)("rejects %s", (_label, change) => {
    const evidence = tradeRoomButtonEvidence(waba);
    change(evidence);
    expect(mode(evidence)).toBe("invalid");
  });

  for (const locale of ["en", "ar"] as const) {
    it(`opens only the canonical ${locale} room and keeps the chat hash inside the login query`, () => {
      const id = "purchase-123";
      const room = `/${locale}/trade-room/${id}`;
      for (const event of Object.keys(WHATSAPP_EVENT_TEMPLATES) as WhatsAppEventType[]) {
        for (const reason of ["trade_room_message", "trade_room_poke", "automatic_trade_action_reminder", undefined]) {
          const suffix = getTradeRoomButtonSuffix({ requestId: id, reason }, event, locale);
          const chat = event === "trade_room_message" || (event === "trade_room_reminder" && reason === "trade_room_poke");
          const target = chat ? `${room}?action=open-trade#chat` : room;
          expect(suffix).toBe(encodeURIComponent(target));
          const url = new URL(`https://www.alphatraders.co.il/${locale}/login?redirectTo=${suffix}`);
          expect(url.searchParams.get("redirectTo")).toBe(target);
          expect(url.hash).toBe("");
        }
      }
    });
  }

  it.each(["", ".", "..", "a/../b", "id?view=history", "id#chat", "%2E%2E", "id\\path", "a".repeat(129)])(
    "refuses a noncanonical room ID %j", requestId => {
      expect(getTradeRoomButtonSuffix({ requestId }, "trade_update", "en")).toBeNull();
    },
  );
});
