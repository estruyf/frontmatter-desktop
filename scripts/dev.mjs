// `npm run dev`: the app with your own GitHub App and real repositories. The first time, it
// helps you create that GitHub App.

import { fileURLToPath } from 'node:url';
import { startApp, untilStopped } from './app.mjs';
import { isComplete, readVars, setup } from './setup.mjs';

const file = process.env.FM_VARS_FILE ?? fileURLToPath(new URL('../.dev.vars', import.meta.url));
const port = Number(process.env.PORT ?? 4330);
try {
  const { GITHUB_CLIENT_ID: id, GITHUB_WEB_URL: web, GITHUB_API_URL: api } = readVars(file);
  if (!isComplete(readVars(file))) {
    if (id) {
      // Someone filled this in by hand; don't make a second app next to theirs.
      throw new Error('.dev.vars is not complete: it needs GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and GITHUB_APP_SLUG.');
    }
    await setup({ file, port, web, api, open: !process.env.FM_VARS_FILE });
  }
  const app = await startApp({ vars: readVars(file), folder: fileURLToPath(new URL('../.workspaces/dev', import.meta.url)), port, show: true });
  console.log(`\n  Running at ${app.url.replace('127.0.0.1', 'localhost')}\n  Sites you start run on this computer, in .workspaces/dev. Only start sites you trust.\n`);
  untilStopped(app.stop);
} catch (e) {
  console.error(`\n  ${e.message}\n`);
  process.exit(1);
}
