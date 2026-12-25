import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 20_000,
  fullyParallel: true,
  use: {
    baseURL: 'http://localhost:5181',
    viewport: { width: 1440, height: 860 },
    actionTimeout: 5_000,
    launchOptions: { executablePath: process.env.CHROME_PATH },
  },
  webServer: {
    command: 'npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port 5181 --strictPort',
    port: 5181,
    reuseExistingServer: true,
  },
});
