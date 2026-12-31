// @vitest-environment node

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import loadConfig from "next/dist/server/config";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { isNextExportCleanupRace } from "../../scripts/build-production.mjs";

it("watches source edits without rebuilding on emitted manifests or Exchange writes", async () => {
  const dir = process.cwd();
  const config = await loadConfig(PHASE_DEVELOPMENT_SERVER, dir, { customConfig: nextConfig, silent: true });
  const { watchOptions } = config.webpack!({
    context: dir, resolve: { alias: {} },
    watchOptions: Object.freeze({ ignored: /node_modules|\.next|\.git/ }),
  }, {
    config, dir, dev: true, isServer: false, buildId: "development",
    defaultLoaders: { babel: {} }, totalPages: 1, webpack: {},
  });
  const Watchpack = createRequire(import.meta.url)("next/dist/compiled/watchpack");
  const watcher = new Watchpack(watchOptions);
  try {
    const ignored = (path: string) => watcher.watcherOptions.ignored(join(dir, path));
    expect(ignored(".next-dev/server/next-font-manifest.json")).toBe(true);
    expect(ignored(".next/server/middleware-build-manifest.js")).toBe(true);
    expect(ignored("node_modules/next/package.json")).toBe(true);
    expect(ignored(".git/HEAD")).toBe(true);
    expect(ignored("data/alpha-exchange-db.json")).toBe(true);
    expect(ignored("data/alpha-exchange-db.json.write.tmp")).toBe(true);
    expect(ignored("data/alpha-exchange-evidence/receipt.png")).toBe(true);
    expect(ignored("tmp/marketplace-email-attempts.jsonl")).toBe(true);
    expect(ignored("tmp/marketplace-email-attempts-1-234.jsonl")).toBe(true);
    expect(ignored("src/app/globals.css")).toBe(false);
    expect(ignored("src/lib/alpha-exchange-store.ts")).toBe(false);
    expect(ignored("src/components/sections/trade-room/trade-room-page.tsx")).toBe(false);
  } finally {
    watcher.close();
  }
});

describe("production build configuration", () => {
  it("serializes Next static export workers to prevent late export writes", () => {
    const config = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");

    expect(config).toMatch(/experimental:\s*\{[\s\S]*?cpus:\s*1,/);
    expect(config).toContain(".next/export/500.html");
    expect(config).toContain("ENOTEMPTY");
  });

  it("runs production builds through the bounded export-cleanup guard", () => {
    const packageJson = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
    const wrapper = readFileSync(join(process.cwd(), "scripts/build-production.mjs"), "utf8");
    const preload = readFileSync(join(process.cwd(), "scripts/next-build-fs-retry.cjs"), "utf8");

    expect(packageJson.scripts.build).toContain("scripts/build-production.mjs");
    expect(wrapper).toContain("MAX_BUILD_ATTEMPTS = 2");
    expect(wrapper).toContain("next-build-fs-retry.cjs");
    expect(preload).toContain("maxRetries");
    expect(preload).toContain('path.resolve(process.cwd(), ".next", "export")');
  });

  it("retries only the known Next export cleanup race", () => {
    expect(
      isNextExportCleanupRace(
        "ENOTEMPTY: directory not empty, rmdir '/repo/.next/export/_next'",
      ),
    ).toBe(true);
    expect(
      isNextExportCleanupRace(
        "ENOTEMPTY: directory not empty, rmdir 'C:\\repo\\.next\\export'",
      ),
    ).toBe(true);
    expect(isNextExportCleanupRace("Type error: Property 'name' is missing")).toBe(false);
    expect(
      isNextExportCleanupRace("ENOTEMPTY: directory not empty, rmdir '/repo/.next/cache'"),
    ).toBe(false);
  });
});
