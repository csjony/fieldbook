import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiSrc = path.join(here, '..', 'api', 'src') + path.sep;

/** Swaps the API's two Node-only modules for browser versions. */
function browserApi(): Plugin {
  return {
    name: 'fieldbook-browser-api',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === 'node:crypto') return path.join(here, 'src', 'crypto-shim.ts');
      if (importer?.startsWith(apiSrc) && source === './db.js') return path.join(here, 'src', 'db.ts');
      return null;
    },
  };
}

export default defineConfig({
  base: process.env.DEMO_BASE ?? '/',
  // The demo build turns on the banner and the one-click sign-in (see src/seed.ts for the token).
  define: {
    'import.meta.env.VITE_DEMO': JSON.stringify('1'),
    'import.meta.env.VITE_DEMO_TOKEN': JSON.stringify('fb_demo_northwind_dispatcher_2026'),
  },
  plugins: [browserApi(), vue()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { target: 'es2022' },
  worker: { format: 'es' },
  test: { environment: 'node', testTimeout: 30_000 },
});
