import { defineConfig, devices } from "@playwright/test";

// The site against a local server with no keys; the tests answer /api/state, /api/run and /api/job themselves
// from fixtures recorded on the testnet, so they send no transactions.
export default defineConfig({
  testDir: "web/e2e",
  timeout: 30_000,
  use: { baseURL: "http://127.0.0.1:8792" },
  webServer: {
    command: "npx tsx server/main.ts",
    url: "http://127.0.0.1:8792/healthz",
    env: { PORT: "8792", IMBANG_SECRETS: "/nonexistent/imbang-secrets.json", IMBANG_DATA: "test-results/data" },
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit-iphone13", use: { ...devices["iPhone 13"] } },
  ],
});
