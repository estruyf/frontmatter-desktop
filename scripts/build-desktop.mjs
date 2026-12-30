// Build the app into dist-desktop: the interface, the local server, and Electron's main file.
// `npm run dev` builds and starts it. FM_VERSION: another version than package.json says, for a release.

import { build as bundle } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
// Some packages are written for `require`; give the bundle one.
const banner = { js: "import { createRequire as __fmRequire } from 'node:module'; const require = __fmRequire(import.meta.url);" };
const node = { bundle: true, platform: 'node', format: 'esm', target: 'node22', mainFields: ['module', 'main'], banner, logLevel: 'warning' };

await build({ configFile: root('desktop/vite.config.mjs'), logLevel: 'warn' });
await bundle({ ...node, entryPoints: [root('src/local/server.ts')], outfile: root('dist-desktop/server.mjs') });
await bundle({ ...node, entryPoints: [root('desktop/main.ts')], outfile: root('dist-desktop/main.mjs'), external: ['electron'] });
writeFileSync(root('dist-desktop/package.json'), `${JSON.stringify({ name: 'front-matter', productName: 'Front Matter', version: process.env.FM_VERSION || JSON.parse(readFileSync(root('package.json'), 'utf8')).version, type: 'module', main: 'main.mjs' }, null, 2)}\n`);
console.log('Built dist-desktop.');
