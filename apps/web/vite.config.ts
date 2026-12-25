import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

// `--mode single` baut eine einzige HTML-Datei, die sich per Doppelklick öffnen lässt.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === 'single' ? [viteSingleFile()] : [])],
  server: { port: 5180 },
  build: { outDir: mode === 'single' ? 'dist-single' : 'dist' },
  test: { include: ['src/**/*.test.ts'] },
}));
