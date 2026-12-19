import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  retries: 0,
  use: {
    baseURL: process.env.TEST_ORIGIN || "http://127.0.0.1:8000",
    channel: process.env.PW_CHANNEL,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
});
