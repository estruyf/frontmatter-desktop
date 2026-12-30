import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

/** The interface of the desktop app, as plain files the local server hands out. */
export default defineConfig({
  root: here('.'),
  publicDir: here('../public'),
  plugins: [react()],
  define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
  build: { outDir: here('../dist-desktop/ui'), emptyOutDir: true, chunkSizeWarningLimit: 4000 },
});
