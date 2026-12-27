// Opens the real desktop app once and checks that the window shows the first screen.
//   npm run desktop:build && node test/e2e/electron-smoke.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { _electron } from 'playwright-core';
import { files } from './site.mjs';

const data = mkdtempSync(join(tmpdir(), 'frontmatter-electron-'));
const app = await _electron.launch({ args: ['dist-desktop', `--user-data-dir=${data}`] });
try {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: /Open a folder/ }).waitFor({ timeout: 15000 });
  assert.match(page.url(), /^http:\/\/127\.0\.0\.1:\d+\/app/);
  // The page has no way to reach Node.
  assert.equal(await page.evaluate(() => typeof globalThis.require + typeof globalThis.process), 'undefinedundefined');
  await page.screenshot({ path: new URL('./output/electron.png', import.meta.url).pathname });
  console.log('✓ the desktop app opens', page.url().replace(/\d+/g, 'N'));

  // Quitting with unsaved changes asks first, and who stays can still save.
  const folder = join(data, 'site');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  const { id } = await page.evaluate((f) => fetch('/api/local/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder: f }) }).then((r) => r.json()), folder);
  await page.goto(`${new URL(page.url()).origin}/app?repo=local/${id}`);
  await page.getByRole('button', { name: /Our country loaf/ }).first().click();
  await page.getByLabel('Title *').click();
  await page.keyboard.type('X');
  await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
  await app.evaluate(({ app: a, dialog }) => {
    globalThis.asked = 0;
    dialog.showMessageBoxSync = () => (globalThis.asked++, globalThis.answer ?? 0);
    a.quit();
  });
  for (let i = 0; i < 50 && !(await app.evaluate(() => globalThis.asked)); i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(await app.evaluate(() => globalThis.asked), 1);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor({ timeout: 5000 });
  await page.getByLabel('Title *').click();
  await page.keyboard.type('Y');
  await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
  // The process itself waits for the debugger of this test, so its last word is what counts.
  const quit = new Promise((done, fail) => {
    app.process().stdout.on('data', (d) => /quit after asking 2 times/.test(String(d)) && done());
    setTimeout(() => fail(new Error('The app did not quit.')), 10000).unref();
  });
  await app.evaluate(({ app: a }) => {
    globalThis.answer = 1;
    a.on('quit', () => console.log(`quit after asking ${globalThis.asked} times`));
    setTimeout(() => a.quit(), 50);
  });
  await quit;
  console.log('✓ quitting with unsaved changes asks first');
} finally {
  await app.close().catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
