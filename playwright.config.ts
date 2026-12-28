import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3100",
    actionTimeout: 10000,
    trace: "on-first-retry"
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL } },
    {
      name: "phone",
      testMatch: /(?:responsive|core-flow|capture)\.spec\.ts/,
      use: { ...devices["iPhone 13"], browserName: "webkit" }
    },
    {
      name: "tablet",
      testMatch: /(?:responsive|core-flow|cook-mode)\.spec\.ts/,
      use: { ...devices["iPad Pro 11"], browserName: "webkit" }
    },
    {
      name: "android",
      testMatch: /(?:responsive|core-flow|menu-shopping)\.spec\.ts/,
      use: { ...devices["Pixel 5"], browserName: "chromium" }
    }
  ],
  webServer: process.env.E2E_BASE_URL
    ? []
    : [
        {
          command: "node e2e/mock-llm.mjs",
          port: 3999
        },
        {
          command: "node --import tsx e2e/api.ts",
          url: "http://127.0.0.1:3101/api/health",
          gracefulShutdown: { signal: "SIGTERM", timeout: 5000 }
        },
        {
          command: "npm run build -w @menu-today/web && npm run start -w @menu-today/web -- --hostname 127.0.0.1 --port 3100",
          env: { PLAYWRIGHT_TEST: "1", INTERNAL_API_URL: "http://127.0.0.1:3101", NEXT_PUBLIC_API_URL: "" },
          url: "http://127.0.0.1:3100",
          timeout: 60000
        }
      ]
});
