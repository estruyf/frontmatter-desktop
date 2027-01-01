// Opens the real app once and checks that the window shows the first screen.
//   npm run build && npm run test:window
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { _electron } from 'playwright-core';
import { files } from './site.mjs';

const data = mkdtempSync(join(tmpdir(), 'frontmatter-electron-'));
const app = await _electron.launch({ args: ['dist-desktop', `--user-data-dir=${data}`] });
try {
  const page = await app.firstWindow();
  // The first time, it looks at this computer first.
  await page.getByRole('region', { name: 'To keep versions and publish' }).waitFor({ timeout: 20000 });
  assert.equal(await page.getByRole('listitem', { name: 'Git', exact: true }).getByLabel('Ready').count(), 1);
  await page.screenshot({ path: new URL('./output/electron-needs.png', import.meta.url).pathname });
  await page.getByRole('button', { name: 'Continue' }).click();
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
  // First as it was: with a button to save. What saves by itself comes at the end.
  const autosave = (on) => page.evaluate((v) => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ autosave: v }) }), on ? 'on' : 'off');
  await autosave(false);
  await page.goto(`${new URL(page.url()).origin}/app?repo=local/${id}&view=content`);
  await page.getByRole('button', { name: /Our country loaf/ }).first().click();
  await page.getByLabel('Title *').waitFor();
  // The buttons of the window are over the sidebar on a Mac, and next to the tabs elsewhere: nothing of the page is under them.
  const area = await page.evaluate(() => { const { x, width, height } = navigator.windowControlsOverlay.getTitlebarAreaRect(); return { x, right: x + width, height }; });
  const site = await page.getByTitle('Choose another site').boundingBox();
  const plus = await page.getByRole('button', { name: 'Open a page' }).boundingBox();
  // On a Mac the title bar is higher than its buttons, which start at 18 (`trafficLightPosition`) and are 16 high at most.
  const under = process.platform === 'darwin' ? 18 + 16 : area.height;
  assert.ok(area.x === 0 || site.y >= under || site.x >= area.x, JSON.stringify({ area, site }));
  assert.ok(plus.x >= area.x && plus.x + plus.width <= area.right, JSON.stringify({ area, plus }));
  await page.screenshot({ path: new URL('./output/electron-editor.png', import.meta.url).pathname });
  // With only the icons at the side, the tabs keep clear of those buttons too.
  await page.getByRole('button', { name: 'Sidebar', exact: true }).click();
  const tab = await page.locator('.page-tab').first().boundingBox();
  assert.ok(tab.x >= area.x, JSON.stringify({ area, tab }));
  await page.screenshot({ path: new URL('./output/electron-rail.png', import.meta.url).pathname });
  await page.getByRole('button', { name: 'Sidebar', exact: true }).click();
  if (process.platform === 'darwin') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('enter-full-screen'));
    await page.waitForFunction(() => document.documentElement.classList.contains('full-screen'), null, { timeout: 5000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('leave-full-screen'));
    await page.waitForFunction(() => !document.documentElement.classList.contains('full-screen'), null, { timeout: 5000 });
  }
  console.log('✓ the header is the title bar');
  // Dark is for the whole app: the page, and the menus and dialogs of the system.
  // Without this, the test tool says light, whatever the window says.
  await page.emulateMedia({ colorScheme: null });
  const system = () => app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors]);
  await page.evaluate(() => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"theme":"dark"}' }));
  assert.deepEqual(await system(), ['dark', true]);
  assert.ok(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches));
  await page.evaluate(() => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"theme":"system"}' }));
  assert.equal((await system())[0], 'system');
  console.log('✓ dark mode is for the whole app');
  // Closing a menu during a press on something in it that is no button crashed the window.
  const dots = page.locator('.page-more');
  await dots.locator('summary').click();
  await dots.locator('.page-path').click();
  assert.equal(await dots.getAttribute('open'), '');
  await page.locator('.cm-content').click();
  assert.equal(await dots.getAttribute('open'), null);
  console.log('✓ a click on words in a menu leaves it open, and one outside closes it');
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
  // In English the app does it itself.
  const recieve = page.locator('.cm-proof').filter({ hasText: 'recieve' });
  await recieve.waitFor({ timeout: 15000 });
  const own = await menu(await word());
  assert.ok(own.includes('receive') && own.includes('Add to my words') && own.includes('Ignore this correction') && !own.includes('Add to dictionary'), own.join(', '));
  await app.evaluate(() => globalThis.menu.items.find((m) => m.label === 'receive').click());
  await page.locator('.cm-content').getByText('Every morning I receive the mail.').waitFor({ timeout: 5000 });
  // The page takes note of a change when it is drawn, which is sooner than a hand can undo it.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // Turned off, the computer does.
  await page.keyboard.press('ControlOrMeta+Z');
  await page.locator('.cm-content').getByText('Every morning I recieve the mail.').waitFor({ timeout: 5000 });
  await page.evaluate(() => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"proof":"off"}' }));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
  await page.reload();
  await page.locator('.cm-content').getByText('Every morning I recieve the mail.').waitFor({ timeout: 15000 });
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('So. ');
  // Spelling is checked when the typing stops, as it has by the time a hand is at the mouse.
  await new Promise((r) => setTimeout(r, 1500));
  const items = await menu(await word());
  assert.ok(items.includes('receive') && items.includes('Add to dictionary') && items.includes('Paste'), items.join(', '));
  await app.evaluate(() => globalThis.menu.items.find((m) => m.label === 'receive').click());
  await page.locator('.cm-content').getByText('Every morning I receive the mail.').waitFor({ timeout: 5000 });
  const heading = await page.locator('.publish-card strong').boundingBox();
  await page.mouse.dblclick(heading.x + 15, heading.y + heading.height / 2);
  assert.deepEqual((await menu({ x: heading.x + 15, y: heading.y + heading.height / 2 })).length, 1, 'only Copy for text that can not be changed');
  console.log('✓ a right-click offers spelling, and puts the word in the text');
  // Only with an AI tool on this computer. Nothing is sent: it is only put in the chat.
  if (await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).count()) {
    const line = page.locator('.cm-line', { hasText: 'Every morning I receive' });
    const at = await line.boundingBox();
    const offered = await menu({ x: at.x + 30, y: at.y + at.height / 2 });
    assert.ok(offered.includes('Ask AI about this line') && offered.includes('Change this line with AI…'), offered.join(', '));
    await app.evaluate(() => globalThis.menu.items.find((m) => m.label.startsWith('Change this')).click());
    await page.getByLabel('What should change?').waitFor({ timeout: 5000 });
    // The box takes the keyboard a moment after it shows.
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'What should change?', null, { timeout: 5000 });
    await page.keyboard.press('Escape');
    // The line can have moved by what was open.
    await page.getByLabel('What should change?').waitFor({ state: 'hidden', timeout: 5000 });
    const now = await line.boundingBox();
    const again = await menu({ x: now.x + 30, y: now.y + now.height / 2 });
    assert.ok(again.includes('Ask AI about this line'), again.join(', '));
    await app.evaluate(() => globalThis.menu.items.find((m) => m.label.startsWith('Ask AI')).click());
    await page.getByRole('list', { name: 'About' }).getByText('Every morning I receive the mail.').waitFor({ timeout: 5000 });
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Details' }).click();
    console.log('✓ a right-click changes a line with AI, or puts it in the chat');
  } else {
    console.log('– no AI tool here, so asking about a line was not tried');
  }
  // Cmd+W closes a tab first. What a hand presses comes through the window, not through the page.
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await page.locator('.pages').getByRole('button', { name: /Our country loaf/ }).click({ modifiers: ['ControlOrMeta'] });
  await page.locator('.pages').getByRole('button', { name: /Keeping a starter/ }).click({ modifiers: ['ControlOrMeta'] });
  await page.locator('.page-tab').getByRole('button', { name: /^Keeping/ }).click();
  await page.getByRole('heading', { level: 1, name: 'Keeping a starter alive' }).waitFor();
  assert.equal(await page.locator('.page-tab').count(), 2);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] }));
  await page.getByRole('heading', { level: 1, name: /Our country loaf/ }).waitFor({ timeout: 5000 });
  assert.equal(await page.locator('.page-tab').count(), 1, 'the page that is left keeps its tab');
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  console.log('✓ the shortcut to close closes a tab, not the window');
  // A page that saves itself: closing the window takes what was typed just now along, without a question.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor({ timeout: 5000 });
  await autosave(true);
  await page.reload();
  await page.getByLabel('Title *').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' at once');
  await page.evaluate(() => window.frontMatterSave());
  assert.match(readFileSync(join(folder, 'content/journal/country-loaf.md'), 'utf8'), /at once/);
  await autosave(false);
  await page.reload();
  console.log('✓ what is typed is written before the window closes');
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
