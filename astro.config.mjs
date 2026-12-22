// @ts-check
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'server',
  // Images are served by /api/asset and the session is a cookie, so no bindings are needed.
  // The tests and the demo bring their own settings, away from .dev.vars.
  adapter: cloudflare({ imageService: 'passthrough', configPath: process.env.FM_WRANGLER_CONFIG }),
  session: false,
  outDir: process.env.FM_OUT_DIR,
  integrations: [react()],
  devToolbar: { enabled: false },
  vite: {
    // The Workers runtime has no MessageChannel, which React's default server build needs.
    resolve: { alias: { 'react-dom/server': 'react-dom/server.edge' } },
  },
});
