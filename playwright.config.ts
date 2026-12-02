import {defineConfig} from '@playwright/test';

const origin = 'http://127.0.0.1:4194';

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './outputs/playwright',
  use: {
    baseURL: origin,
    viewport: {width: 1440, height: 820},
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH},
  },
  webServer: [{
    command: 'npm run dev -- --port 4194 --strictPort',
    url: origin,
    env: {VITE_VISUAL_PREVIEW: '0'},
  }, {
    command: 'npm run dev -- --port 4195 --strictPort',
    url: 'http://127.0.0.1:4195',
    env: {VITE_VISUAL_PREVIEW:'1'},
  }],
});
