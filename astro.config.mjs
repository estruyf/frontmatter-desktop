// @ts-check
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'server',
  // Images are served by /api/asset and the session is a cookie, so Astro needs no bindings.
  // The tests and the demo bring their own settings, away from .dev.vars.
  // Without a debugger, because two servers that start together pick the same port for it.
  adapter: cloudflare({ imageService: 'passthrough', inspectorPort: false, configPath: process.env.FM_WRANGLER_CONFIG }),
  session: false,
  outDir: process.env.FM_OUT_DIR,
  integrations: [react()],
  devToolbar: { enabled: false },
  vite: {
    define: { __BUILD__: JSON.stringify(Date.now().toString(36)) },
    // The Workers runtime has no MessageChannel, which React's default server build needs.
    resolve: { alias: { 'react-dom/server': 'react-dom/server.edge' } },
  },
});
