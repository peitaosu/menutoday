import { defineConfig } from "@playwright/test";

const MOCK_LLM_PORT = 3999;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000",
    channel: process.env.PW_CHANNEL,
    trace: "on-first-retry"
  },
  webServer: process.env.E2E_BASE_URL
    ? []
    : [
        {
          command: `node e2e/mock-llm.mjs`,
          port: MOCK_LLM_PORT,
          reuseExistingServer: true
        },
        {
          command: `RATE_LIMIT_MAX=100000 ASSISTANT_API_URL=http://127.0.0.1:${MOCK_LLM_PORT}/v1/chat/completions ASSISTANT_API_KEY=e2e-stub ASSISTANT_MODEL=e2e-mock DATABASE_PATH="$PWD/data/menu_today.db" PHOTOS_DIR="$PWD/data/photos" npm run dev --workspace=@menu-today/api`,
          url: "http://127.0.0.1:3001/api/health",
          reuseExistingServer: true
        },
        {
          command: "npm run dev:web",
          url: "http://127.0.0.1:3000",
          reuseExistingServer: true
        }
      ]
});
