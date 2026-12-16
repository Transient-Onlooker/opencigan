import { defineConfig } from '@playwright/test';

// Focused local verification; never connects to production data.
export default defineConfig({
  testDir: './e2e',
  use: { baseURL: 'http://127.0.0.1:4179', browserName: 'chromium', launchOptions: { executablePath: process.env.OPENCIGAN_TEST_BROWSER } },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4179 --strictPort',
    url: 'http://127.0.0.1:4179',
  },
});
