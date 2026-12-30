// Really updates an app: 0.0.1 finds 0.0.2 on a server here, downloads it, and restarts as it.
//   npm run build && npm run test:update
//
// Run it before a release when Electron, electron-updater or the packaging changed: people whose
// app can't update can't get the repair either. It needs the Developer ID certificate, as macOS only
// replaces an app by one of the same maker. The app has its own name, so yours is not touched.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { certificate } from '../../scripts/certificate.mjs';

const NAME = 'Front Matter Update Test';
const ID = 'dev.frontmatter.desktop.updatetest';
const root = resolve(import.meta.dirname, '../..');
const sign = certificate();
assert.ok(sign, 'There is no valid "Developer ID Application" certificate in the keychain.');
// The real path: the running app is found by it.
const base = realpathSync(mkdtempSync(join(tmpdir(), 'frontmatter-update-')));
const library = (path) => join(homedir(), 'Library', path);
const mine = [library(`Application Support/${NAME}`), library('Caches/front-matter-update-test-updater'), library(`Caches/${ID}`), library(`Caches/${ID}.ShipIt`), library(`HTTPStorages/${ID}`), library(`Preferences/${ID}.plist`), library(`Saved Application State/${ID}.savedState`)];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (what, check, seconds) => {
  for (let i = 0; i < seconds * 4; i++) {
    const found = await check();
    if (found) {
      return found;
    }
    await wait(250);
  }
  throw new Error(`Waited ${seconds} seconds for: ${what}`);
};
const app = join(base, '0.0.1/mac-arm64', `${NAME}.app`);
const program = `${app}/Contents/MacOS/${NAME}`;
const running = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 50_000_000 }).split('\n').filter((line) => line.includes(program)).map((line) => parseInt(line, 10));
const version = () => execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', `${app}/Contents/Info.plist`], { encoding: 'utf8' }).trim();

const server = createServer((req, res) => {
  const file = join(base, '0.0.2', decodeURIComponent(new URL(req.url, 'http://x').pathname).replaceAll('..', ''));
  if (!existsSync(file) || !statSync(file).isFile()) {
    return res.writeHead(404).end();
  }
  res.writeHead(200, { 'content-length': statSync(file).size });
  createReadStream(file).pipe(res);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
let browser;
try {
  mine.forEach((path) => rmSync(path, { recursive: true, force: true }));
  const url = `http://127.0.0.1:${server.address().port}`;
  // The same as a release, apart from the name and where it looks.
  const build = (v) => {
    const config = join(base, `${v}.mjs`);
    writeFileSync(config, `import release from ${JSON.stringify(join(root, 'desktop/release.mjs'))};
export default { ...release, appId: '${ID}', productName: '${NAME}', extraMetadata: { name: 'front-matter-update-test', productName: '${NAME}', version: '${v}' },
  directories: { ...release.directories, output: ${JSON.stringify(join(base, v))} }, publish: { provider: 'generic', url: '${url}' }, mac: { ...release.mac, target: ['zip'] } };`);
    return promisify(execFile)('npx', ['electron-builder', '--mac', '--arm64', '--publish', 'never', '--config', config], { cwd: root, maxBuffer: 50_000_000, env: { ...process.env, FM_SIGN_WITH: sign.hash, FM_NOTARIZE: 'no' } });
  };
  await Promise.all(['0.0.1', '0.0.2'].map(build));
  assert.equal(version(), '0.0.1');
  console.log('✓ made and signed two versions');

  mkdirSync(join(base, 'log'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(program, [`--remote-debugging-port=${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  child.stdout.on('data', (d) => (said += d));
  child.stderr.on('data', (d) => (said += d));
  browser = await until('the app', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null), 20);
  const page = await until('its window', () => browser.contexts()[0]?.pages().find((p) => p.url().includes('/app')), 20);
  const news = page.getByRole('complementary', { name: 'App update' });
  // It looks by itself.
  await news.getByText('Front Matter 0.0.2 is available').waitFor({ timeout: 30_000 });
  console.log('✓ it finds the new version by itself');
  await news.getByRole('button', { name: 'Download' }).click();
  await news.getByRole('button', { name: 'Restart to update' }).or(news.getByRole('alert')).waitFor({ timeout: 60_000 });
  assert.equal(await news.getByRole('alert').count(), 0, `${await news.innerText()}\n${said}`);
  console.log('✓ it downloads it');
  const before = child.pid;
  await news.getByRole('button', { name: 'Restart to update' }).click();
  await until('the old version to stop', () => child.exitCode !== null || child.signalCode !== null, 30).catch((e) => { throw new Error(`${e.message}\n${said}`); });
  await until('the new version', () => version() === '0.0.2' && running().some((pid) => pid !== before), 60);
  console.log('✓ it is replaced by the new version, and that is started');
  // What was written before the restart is read by the new one when it starts.
  await until('the new version to be ready', () => !existsSync(join(mine[0], 'update.json')) && existsSync(join(mine[0], 'Local Storage')), 20);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  console.log('✓ the new version runs, and its signature is right');
} catch (e) {
  console.error(`✗ ${e.stack}`);
  const log = library(`Caches/${ID}.ShipIt/ShipIt_stderr.log`);
  console.error(existsSync(log) ? readFileSync(log, 'utf8').slice(-2000) : '');
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  running().forEach((pid) => { try { process.kill(pid); } catch { /* It stopped with another one. */ } });
  await until('it to stop', () => running().length === 0, 15).catch(() => running().forEach((pid) => process.kill(pid, 'SIGKILL')));
  server.close();
  server.closeAllConnections();
  [base, ...mine].forEach((path) => rmSync(path, { recursive: true, force: true }));
}
