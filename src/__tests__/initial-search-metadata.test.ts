// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { shouldServeStreamingMetadata } from "next/dist/server/lib/streaming-metadata";

vi.mock("next-intl/plugin", () => ({ default: () => (config: unknown) => config }));
import config from "../../next.config";

describe("initial HTML metadata", () => {
  it.each([
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    "Googlebot/2.1",
    "Google-Site-Verification/1.0",
    "Google-InspectionTool/1.0",
    "bingbot/2.0",
    "WhatsApp/2.0",
    "TelegramBot",
    "meta-externalagent/1.1",
    "TikTokSpider",
  ])("keeps the canonical, language and verification tags in the head for %s", userAgent => {
    expect(config.htmlLimitedBots).toBeInstanceOf(RegExp);
    expect(shouldServeStreamingMetadata(userAgent, config.htmlLimitedBots?.source)).toBe(false);
  });
});
