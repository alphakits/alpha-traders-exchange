import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    // Bundle next-intl so real middleware tests resolve Next's extensionless imports.
    server: { deps: { inline: ["next-intl"] } },
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/browser-network.ts"],
    include: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "src/**/*.spec.ts",
      "src/**/*.spec.tsx",
      "apps/mobile/src/**/*.test.ts",
      "apps/mobile/src/**/*.test.tsx",
    ],
    exclude: ["e2e/**", "node_modules/**"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@alpha-traders/contracts": path.resolve(__dirname, "./packages/contracts/src/index.ts"),
      "server-only": path.resolve(__dirname, "./src/test/server-only.ts"),
    },
  },
});
