// `npm run demo`: the app with a sample site and a fake GitHub, all on this computer.

import { fileURLToPath } from 'node:url';
import { createGitHub, serve } from '../test/e2e/fake-github.mjs';
import { files } from '../test/e2e/site.mjs';
import { startApp, untilStopped } from './app.mjs';

const github = await serve([createGitHub({ files })]);
const vars = { GITHUB_CLIENT_ID: 'demo', GITHUB_CLIENT_SECRET: 'not-a-secret', GITHUB_APP_SLUG: 'demo', GITHUB_API_URL: github.url, GITHUB_WEB_URL: github.url };
const app = await startApp({ vars, folder: fileURLToPath(new URL('../.workspaces/demo', import.meta.url)), port: Number(process.env.PORT ?? 4322) });
console.log(`\n  Demo running at ${app.url}\n  Nothing is sent to GitHub. Saves are kept until you stop it with Ctrl+C.\n`);
untilStopped(async () => {
  await app.stop();
  await github.close();
});
