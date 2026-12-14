import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.SMART_TRADE_PORT ?? 3221);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid local test port.");
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "smart-trade-room.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  failOnFlakyTests: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["json", { outputFile: process.env.SMART_TRADE_REPORT ?? "test-results/smart-trade-room/results.json" }]],
  outputDir: "test-results/smart-trade-room",
  use: {
    baseURL, headless: true, trace: "retain-on-failure", screenshot: "only-on-failure",
    actionTimeout: 30_000, launchOptions: { args: ["--disable-gpu"] },
  },
  webServer: {
    command: `node scripts/smart-trade-room-offline.mjs --port ${port}`,
    url: `${baseURL}/__usdt-offline-health`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: "pipe", stderr: "pipe",
  },
  projects: [{ name: "smart-trade-room-chromium", use: { ...devices["Desktop Chrome"] } }],
});
