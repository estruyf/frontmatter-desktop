// `npm run dev`: the app with your own GitHub App and real repositories.

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { startApp, untilStopped } from './app.mjs';

const file = fileURLToPath(new URL('../.dev.vars', import.meta.url));
const vars = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
if (!vars.GITHUB_CLIENT_ID || !vars.GITHUB_CLIENT_SECRET) {
  console.error('\n  Fill in .dev.vars first; the README explains how. To look around without GitHub, use `npm run demo`.\n');
  process.exit(1);
}
const app = await startApp({ vars, folder: fileURLToPath(new URL('../.workspaces/dev', import.meta.url)), port: Number(process.env.PORT ?? 4330), show: true });
console.log(`\n  Running at ${app.url.replace('127.0.0.1', 'localhost')}\n  Sites you start run on this computer, in .workspaces/dev. Only start sites you trust.\n`);
untilStopped(app.stop);
