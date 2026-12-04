import { defineConfig } from "@playwright/test";
import isolated from "./playwright.usdt-requests-offline.config";

// The trade fixtures create independent buyer and seller browser contexts.
// Direct their API clients to the same loopback server as the Playwright page.
const baseURL = isolated.use?.baseURL;
if (!baseURL) throw new Error("An isolated trade fixture URL is required.");
process.env.PLAYWRIGHT_PORT = new URL(baseURL).port;

export default defineConfig({
  ...isolated,
  testMatch: ["cardless-counter-offer.spec.ts", "seller-amount-adjustment.spec.ts", "trade-room-guided-flow-hardening.spec.ts"],
  grep: /@offline-trade/,
  outputDir: "test-results/guarded-trades",
});
