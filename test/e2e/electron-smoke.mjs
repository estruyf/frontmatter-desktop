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
  await page.getByLabel('Title *').waitFor();
  // A right-click: the menu itself belongs to the system, so what would be in it is kept here.
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      globalThis.menu = this;
    };
  });
  const menu = async (at) => {
    await app.evaluate(() => (globalThis.menu = null));
    await page.mouse.click(at.x, at.y, { button: 'right' });
    for (let i = 0; i < 30; i++) {
      const items = await app.evaluate(() => globalThis.menu?.items.filter((m) => m.type !== 'separator').map((m) => m.label));
      if (items) {
        return items;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return [];
  };
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\n\nEvery morning I recieve the mail. ');
  const word = () => page.evaluate(() => {
    const walk = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const from = walk.currentNode.data.indexOf('recieve');
      if (from >= 0) {
        const range = document.createRange();
        range.setStart(walk.currentNode, from);
        range.setEnd(walk.currentNode, from + 7);
        const box = range.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
    }
    return null;
  });
  // Spelling is checked when the typing stops, as it has by the time a hand is at the mouse.
  await new Promise((r) => setTimeout(r, 1500));
  const items = await menu(await word());
  assert.ok(items.includes('receive') && items.includes('Add to dictionary') && items.includes('Paste'), items.join(', '));
  await app.evaluate(() => globalThis.menu.items.find((m) => m.label === 'receive').click());
  await page.locator('.cm-content').getByText('Every morning I receive the mail.').waitFor({ timeout: 5000 });
  const heading = await page.getByRole('heading', { level: 1 }).first().boundingBox();
  await page.mouse.dblclick(heading.x + 15, heading.y + heading.height / 2);
  assert.deepEqual((await menu({ x: heading.x + 15, y: heading.y + heading.height / 2 })).length, 1, 'only Copy for text that can not be changed');
  console.log('✓ a right-click offers spelling, and puts the word in the text');
  // Only with an AI tool on this computer. Nothing is sent: it is only put in the chat.
  if (await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).count()) {
    const line = page.locator('.cm-line', { hasText: 'Every morning I receive' });
    const at = await line.boundingBox();
    const offered = await menu({ x: at.x + 30, y: at.y + at.height / 2 });
    assert.ok(offered.includes('Ask AI about this line') && offered.includes('Change this line with AI…'), offered.join(', '));
    await app.evaluate(() => globalThis.menu.items.find((m) => m.label.startsWith('Change this')).click());
    await page.getByLabel('What should change?').waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape');
    await menu({ x: at.x + 30, y: at.y + at.height / 2 });
    await app.evaluate(() => globalThis.menu.items.find((m) => m.label.startsWith('Ask AI')).click());
    await page.getByRole('list', { name: 'About' }).getByText('Every morning I receive the mail.').waitFor({ timeout: 5000 });
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Fields' }).click();
    console.log('✓ a right-click changes a line with AI, or puts it in the chat');
  } else {
    console.log('– no AI tool here, so asking about a line was not tried');
  }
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
} catch (e) {
  // The app can be waiting for an answer about unsaved changes, and nobody is there to give it.
  console.error(e);
  process.exitCode = 1;
  app.process().kill('SIGKILL');
} finally {
  await app.close().catch(() => {});
  rmSync(data, { recursive: true, force: true });
}
