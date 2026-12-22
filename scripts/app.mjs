// Start the app together with a runner on this computer. Used by `npm run dev`,
// `npm run demo` and the browser tests.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { startRunner } from '../runner/server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** A free port, or an error when the wanted one is taken: Astro would quietly move on to
 *  the next, and leave us talking to someone else's server. */
const freePort = (wanted = 0) =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', () => reject(new Error(`Port ${wanted} is in use. Stop what runs there, or choose another one: PORT=${wanted + 1}`)));
    s.listen(wanted, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/**
 * @param {{ vars: Record<string, string>, folder: string, production?: boolean, port?: number, show?: boolean }} options
 *   `folder` is where the working copies of sites go.
 */
export async function startApp({ vars, folder, production = false, port, show = false }) {
  const chosen = await freePort(port);
  const work = `${ROOT}.wrangler/app-${chosen}`;
  const key = randomBytes(24).toString('hex');
  const runner = await startRunner({ folder, key });
  mkdirSync(work, { recursive: true });
  // Its own Wrangler config, so that the demo and the tests never see real credentials.
  writeFileSync(
    `${work}/wrangler.json`,
    JSON.stringify({ name: 'frontmatter-web-local', compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'], images: { binding: 'IMAGES' }, vars: { RUNNER_URL: runner.url, RUNNER_KEY: key, ...vars } }),
    { mode: 0o600 },
  );
  const env = { ...process.env, FM_WRANGLER_CONFIG: `${work}/wrangler.json`, FM_OUT_DIR: `${work}/dist`, ASTRO_TELEMETRY_DISABLED: '1' };
  let output = '';
  const astro = (...args) => {
    const child = spawn(process.execPath, ['node_modules/astro/bin/astro.mjs', ...args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (d) => {
        output += d;
        if (show) {
          process.stdout.write(d);
        }
      });
    }
    return child;
  };
  const clean = async () => {
    await runner.close();
    rmSync(work, { recursive: true, force: true });
  };
  if (production) {
    const code = await new Promise((resolve) => astro('build').once('exit', resolve));
    if (code !== 0) {
      await clean();
      throw new Error(`The build failed:\n${output}`);
    }
  }
  // Without --ignore-lock, Astro moves the server to the background when an AI agent runs
  // this, where `stop` can't reach it.
  const child = astro(production ? 'preview' : 'dev', '--ignore-lock', '--port', String(chosen), '--host', '127.0.0.1');
  const stop = async () => {
    if (child.exitCode === null) {
      await new Promise((resolve) => (child.once('exit', resolve), child.kill()));
    }
    await clean();
  };
  const url = `http://127.0.0.1:${chosen}`;
  for (let i = 0; i < 150 && child.exitCode === null; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) {
      return { url, runner: runner.url, stop, output: () => output };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await stop();
  throw new Error(`The app did not start:\n${output}`);
}

/** Keep running until Ctrl+C, then stop everything. */
export function untilStopped(stop) {
  let stopping = false;
  const end = async () => {
    if (!stopping) {
      stopping = true;
      await stop();
      process.exit(0);
    }
  };
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
}
