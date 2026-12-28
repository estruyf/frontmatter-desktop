// `npm run local -- [folder]`: the desktop app's server without the window, for a browser.
// For working on the app and for the browser tests. Run `npm run desktop:build` first.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist-desktop/', import.meta.url));

/** @param {{ dataDir: string, folder?: string, port?: number, key?: string, aiTools?: object[], host?: object, env?: object, launch?: Function }} options */
export async function startLocalApp({ dataDir, folder, port, aiTools, host, env, launch, key = randomBytes(24).toString('hex') }) {
  const { startLocal } = await import(`${dist}server.mjs`);
  const local = await startLocal({ dataDir, ui: join(dist, 'ui'), key, port, aiTools, host, env, launch, version: JSON.parse(readFileSync(`${dist}package.json`, 'utf8')).version });
  const id = folder ? (await local.registry.add(resolve(folder))).id : null;
  return { ...local, id, url: id ? `${local.url}?repo=local/${id}` : local.url };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = await startLocalApp({ dataDir: process.env.FM_DATA_DIR ?? join(homedir(), '.frontmatter-desktop-dev'), folder: process.argv[2], port: Number(process.env.PORT) || 0 });
  console.log(`Front Matter is on ${local.url}`);
  const stop = () => void local.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
