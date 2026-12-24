/// <reference types="vitest" />
// The desktop app's UI: the common UI plus the large-screen parts. Dependencies come from
// waypointmu-ui-common (node_modules here is a link to its own).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const at = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const common = '../waypointmu-ui-common';

export default defineConfig({
  plugins: [react()],
  base: './',
  publicDir: at(`${common}/public`),
  resolve: {
    dedupe: ['react', 'react-dom', 'zustand'],
    alias: [
      { find: /^@common\//, replacement: at(`${common}/src/`) },
      { find: /^@packages\//, replacement: at(`${common}/packages/`) },
      { find: /^wp-screenreader$/, replacement: at(`${common}/packages/wp-screenreader/src/index.ts`) },
      { find: /^wp-screenreader\/(.+)$/, replacement: at(`${common}/packages/wp-screenreader/src/`) + '$1.ts' },
      { find: /^wp-mudart-render\/(.+)$/, replacement: at(`${common}/packages/wp-mudart-render/src/`) + '$1.ts' },
    ],
  },
  server: { fs: { allow: [at('..')] } },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 600 },
  test: { testTimeout: 30000, hookTimeout: 30000, environment: 'jsdom', globals: true, setupFiles: ['tests/setup.ts'], include: ['tests/**/*.test.{ts,tsx}'] },
});
