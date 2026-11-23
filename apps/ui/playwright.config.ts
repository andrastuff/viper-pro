import { defineConfig } from "@playwright/test";

// U4-03: local end-to-end run against the real stack (workspace 3003 → embed.js → viper-ui 3100 → viper-host 4300 →
// gateway → services). Nothing is started here: run the stack first (docs/e2e.md). Each run calls the model.
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 180_000,
  expect: { timeout: 120_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/report" }]],
  outputDir: "e2e/results",
  use: {
    // Edge ships with Windows, so no Playwright browser download is needed. Override with E2E_BROWSER_CHANNEL=chrome.
    channel: process.env.E2E_BROWSER_CHANNEL ?? "msedge",
    baseURL: process.env.E2E_WORKSPACE_URL ?? "http://localhost:3003",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
