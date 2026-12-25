import { defineConfig } from '@playwright/test';

const url = 'http://127.0.0.1:4181';

export default defineConfig({
  testDir: './test/browser',
  // Run one browser worker under CI to avoid competing software WebGL renderers.
  workers: process.env.CI ? 1 : undefined,
  use: {
    baseURL: url,
    channel: 'chromium',
    launchOptions: {
      args: ['--enable-unsafe-swiftshader'],
    },
  },
  webServer: {
    command: 'npm run dev -- --mode test --port 4181 --strictPort',
    url: `${url}/windward/`,
  },
});
