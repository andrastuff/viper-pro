import { defineConfig } from "@playwright/test";
const baseURL = `http://localhost:${process.env.E2E_OFFLINE_PORT ?? "3399"}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.offline.ts",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "list",
  outputDir: "e2e/results/offline",
  use: {
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    baseURL,
    screenshot: "only-on-failure",
    permissions: ["local-network-access"],
  },
  projects: [
    { name: "desktop-light", use: { viewport: { width: 1440, height: 900 }, colorScheme: "light" } },
    { name: "mobile-dark", use: { viewport: { width: 360, height: 740 }, colorScheme: "dark" } },
  ],
  webServer: {
    command: "node scripts/serve-embed-fixture.mjs",
    cwd: process.env.E2E_OFFLINE_BUILD_ROOT ?? process.cwd(),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
