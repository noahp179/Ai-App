import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// TeachAID web app. `npm run classroom:web-dev` serves it with hot reload and
// proxies /api to a classroom server on port 8080.
export default defineConfig({
  root: resolve(__dirname, 'classroom/web'),
  base: '/',
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'dist/classroom-web'),
    emptyOutDir: true,
    target: 'es2022',
    minify: process.env.TEACHAID_NOMINIFY ? false : 'esbuild',
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5174,
    proxy: { '/api': { target: 'http://127.0.0.1:8080', changeOrigin: false } },
  },
});
