import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

/** Eigener Dienst mit leerer Datenbank, getrennt von den echten Daten */
const service = (port: number) => ({
  command: 'pnpm --filter @infradesk/api start',
  url: `http://127.0.0.1:${port}/api/state`,
  env: { PORT: String(port), INFRADESK_DATA: mkdtempSync(join(tmpdir(), 'infradesk-e2e-')), DATABASE_URL: '' },
  reuseExistingServer: false,
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5000 },
});

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  use: {
    baseURL: 'http://localhost:5181',
    viewport: { width: 1440, height: 860 },
    actionTimeout: 5_000,
    launchOptions: { executablePath: process.env.CHROME_PATH },
  },
  // Der zweite Dienst bleibt leer, damit der erste Start geprüft werden kann. Beim dritten und vierten ist die Anmeldung eingerichtet.
  webServer: [service(5181), service(5182), service(5183), service(5184)],
});
