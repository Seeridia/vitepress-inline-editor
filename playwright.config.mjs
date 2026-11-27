import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 45000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4827",
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  },
  webServer: {
    command: "pnpm exec vitepress dev playground --host 127.0.0.1 --port 4827 --strictPort",
    url: "http://127.0.0.1:4827/guide",
    reuseExistingServer: !process.env.CI,
    timeout: 60000,
  },
});
