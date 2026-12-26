import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { fileParallelism: !process.env.TEST_DATABASE_URL, include: ['test/**/*.test.ts'], testTimeout: 20_000, hookTimeout: 60_000 } });
