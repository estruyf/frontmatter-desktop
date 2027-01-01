// Browser tests of the app's server: a site in a folder on this computer, in the
// installed Chrome. Each scenario has its own copy of the sample site and its own server.
//   npm run build && npm run test:e2e            all scenarios
//   npm run test:e2e -- save                              only scenarios with "save" in their name; "a|b" for either

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { chromium } from 'playwright-core';
import { startLocalApp } from '../../scripts/local.mjs';
import { fakeGitHub, fakeGitHubs } from './github.mjs';
import { easier, easierOptions } from './easier.mjs';
import { fields, fieldsOptions } from './fields.mjs';
import { diskOf, editing, editingOptions } from './editing.mjs';
import { onlySeen } from './seen.mjs';
import { files } from './site.mjs';

const OUT = new URL('./output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const LOAF = 'content/journal/country-loaf.md';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
const identify = (folder) => (git(folder, 'config', 'user.name', 'Test'), git(folder, 'config', 'user.email', 'test@localhost'), git(folder, 'config', 'commit.gpgsign', 'false'));
const write = (folder, list) => {
  for (const [path, text] of list) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
};
const start = (folder) => (git(folder, 'init', '-q', '-b', 'main'), identify(folder), git(folder, 'add', '-A'), git(folder, 'commit', '-q', '-m', 'Start'));
const bare = (folder, at) => {
  git(dirname(at), 'init', '-q', '--bare', '-b', 'main', at);
  git(folder, 'remote', 'add', 'origin', at);
  git(folder, 'push', '-q', '-u', 'origin', 'main');
};
/** Put the sample site in a folder, as a Git repository with one commit.
 *  `remote`: with a repository next to it to publish to. `submodule`: the pages are a
 *  repository of their own inside the site, as on a blog that keeps content apart. */
function makeSite(folder, { withGit = true, without = [], only, remote = false, github = false, submodule = false, more = {}, patch } = {}) {
  const all = Object.entries({ ...(only ?? files), ...more, ...(patch ? { 'frontmatter.json': patch(files['frontmatter.json']) } : {}) }).filter(([path]) => !without.includes(path));
  const inContent = ([path]) => path.startsWith('content/');
  write(folder, submodule ? all.filter((f) => !inContent(f)) : all);
  if (!withGit) {
    return;
  }
  start(folder);
  if (submodule) {
    const source = join(folder, '..', 'content-source');
    write(source, all.filter(inContent).map(([path, text]) => [path.slice(8), text]));
    start(source);
    bare(source, join(folder, '..', 'content.git'));
    git(folder, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', '-b', 'main', join(folder, '..', 'content.git'), 'content');
    identify(join(folder, 'content'));
    git(folder, 'commit', '-q', '-m', 'Content');
    // As after a fresh clone: the content folder is on no branch.
    git(join(folder, 'content'), 'checkout', '-q', '--detach');
  }
  if (remote || github || submodule) {
    bare(folder, join(folder, '..', 'site.git'));
  }
}
/** The settings of the site ask for reviews. */
const reviewed = (text) => text.replace('{', '{\n  "frontMatter.git.review": true,');
/** Someone else publishes a change to a repository. */
function elsewhere(remote, change) {
  const copy = `${remote}-other-${Math.random().toString(36).slice(2, 8)}`;
  git(dirname(remote), 'clone', '-q', remote, copy);
  identify(copy);
  change(copy);
  git(copy, 'add', '-A');
  git(copy, 'commit', '-q', '-m', 'From someone else');
  git(copy, 'push', '-q');
}
const lines = (a, b) => {
  const [x, y] = [String(a).split('\n'), String(b).split('\n')];
  return { gone: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};

const openLoaf = async ({ page }) => {
  await page.getByRole('button', { name: /Our country loaf/i }).first().click();
  await page.getByLabel('Title *').waitFor();
};
const templateOf = (path) => path.split('/').at(-1).replace(/\.md$/, '');
const saved = ({ page }) => page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
const save = async (t) => {
  await t.page.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(t);
};
/** In the window to choose an image: go to a folder, and use a file in it. */
const pickFile = async (dialog, name, folder = /^images/) => {
  const crumbs = dialog.getByRole('navigation', { name: 'Folder' }).getByRole('button');
  await crumbs.first().waitFor();
  if ((await crumbs.count()) > 1) {
    await crumbs.first().click();
  }
  if (folder) {
    await dialog.getByRole('list', { name: 'Folders' }).getByRole('button', { name: folder }).click();
  }
  await dialog.locator('.grid').getByRole('button', { name }).dblclick();
};
const append = async ({ page }, text) => {
  await page.locator('.sheet .cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text);
};
const tab = async ({ page }, name) => {
  // In a narrow window it is behind a button.
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menu.isVisible()) {
    await menu.click();
  }
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
};
/** What is not in the header of a page itself. */
const more = async ({ page }, name) => {
  await page.locator('.tab-page:not([hidden]) .page-more > summary').click();
  await page.locator('.tab-page:not([hidden]) .page-more').getByRole('button', { name }).click();
};
const view = ({ page }, name) => page.locator('.tab-page:not([hidden])').getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click();
const filters = ({ page }) => page.getByRole('button', { name: 'Filter and sort' }).click();
/** To the screen to publish; what it gives is the part with the list and the button. */
const publishing = async ({ page }) => {
  await page.getByRole('button', { name: /^Review and/ }).click();
  return page.getByRole('form', { name: 'Publish' });
};
const part = ({ page }, name) => page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name }).click();
const openMedia = ({ page }, name) => page.getByRole('list', { name: 'Folders' }).getByRole('button', { name }).click();
const read = (t, path) => readFileSync(join(t.folder, path), 'utf8');
/** A request as another program on this computer could make it. */
const raw = (origin, path, headers = {}) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(origin);
    request({ hostname, port, path, headers }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject).end();
  });

const scenarios = {
  async 'first time: looks at this computer, and helps with what is missing'(t) {
    const { page } = t;
    const start = t.app.url.replace(/\?.*$/, '');
    await page.goto(start);
    await page.getByRole('button', { name: /^site/ }).waitFor();
    // With sites in the list it does not get in the way, but says what is missing.
    await page.getByText('Git is not on this computer').waitFor();
    await page.getByLabel('Remove site from this list').click();
    await page.getByRole('heading', { name: 'How do you want to begin?' }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Welcome to Front Matter' }).waitFor();
    const row = (name) => page.getByRole('listitem', { name, exact: true });
    assert.equal(await row('Git').getByLabel('Missing').count(), 1);
    assert.equal(await row('Node.js').getByLabel('Optional').count(), 1);
    await row('Git').getByText('Without it you can write and save').waitFor();
    await row('Node.js').getByText('your own scripts still work').waitFor();
    assert.equal(await row('Your name').count(), 0, 'nothing about a name while there is no Git');
    await page.screenshot({ path: `${OUT}local-needs-missing.png` });
    // Someone installs them.
    t.install();
    await page.getByRole('button', { name: 'Check again' }).click();
    await row('Git').getByLabel('Ready').waitFor();
    await row('Git').getByText('2.50.1').waitFor();
    await row('Node.js').getByText('A new Astro site needs').waitFor();
    await row('Your name').getByLabel('Name').fill('Ann Baker');
    await row('Your name').getByLabel('Email').fill('ann@example.com');
    await row('Your name').getByRole('button', { name: 'Save' }).click();
    await row('Your name').getByText('Ann Baker (ann@example.com)').waitFor();
    await row('GitHub').getByRole('button', { name: 'Sign in to GitHub' }).click();
    await row('GitHub').getByText('AB12-CD34').waitFor();
    assert.equal(await row('GitHub').getByRole('link', { name: 'Open GitHub' }).getAttribute('href'), 'https://github.com/login/device');
    // What to do next is in view, however much there is above it.
    assert.ok(await page.getByRole('button', { name: 'Continue' }).evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight), 'Continue is in view');
    await page.screenshot({ path: `${OUT}local-needs.png` });
    t.approve();
    await row('GitHub').getByText('Git can sign in there.').waitFor();
    // What Git signs in with stays on the server's side.
    assert.ok(!(await page.evaluate(() => fetch('/api/local/needs').then((r) => r.text()))).includes('very-secret'));
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('heading', { name: 'How do you want to begin?' }).waitFor();
    // Only once by itself, and always there to look again.
    await page.reload();
    await page.getByRole('heading', { name: 'How do you want to begin?' }).waitFor();
    await page.getByRole('button', { name: 'Check this computer' }).click();
    await page.getByRole('heading', { name: 'Check this computer' }).waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('heading', { name: 'How do you want to begin?' }).waitFor();
  },

  async 'start: a site can open by itself'(t) {
    const { page } = t;
    const start = t.app.url.replace(/\?.*$/, '');
    await page.goto(start);
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    await page.getByText(`version: ${version}`).waitFor();
    const icon = page.locator('.site-icon img');
    await icon.waitFor();
    assert.ok(await icon.evaluate((i) => i.decode().then(() => i.naturalWidth > 0)), 'the icon of the site itself');
    // The logo is never cut off: at the size the app opens with, and in other windows.
    const usual = page.viewportSize();
    for (const [width, height] of [[1360, 860], [1360, 600], [900, 700], [1920, 1200], [480, 700]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(800);
      const cut = await page.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const [side, logo, meta] = [box('.masthead'), box('.masthead svg g'), box('.masthead-meta')];
        const apart = logo.bottom <= meta.top || logo.right <= meta.left;
        return logo.left < side.left || logo.top < side.top || logo.right > side.right || meta.bottom > side.bottom || meta.right > side.right || !apart || logo.height < 80;
      });
      assert.ok(!cut, `the logo fits at ${width} × ${height}`);
      await page.screenshot({ path: `${OUT}local-start-${width}x${height}.png` });
    }
    await page.setViewportSize(usual);
    const choice = page.getByLabel('When the app starts, open');
    const kept = page.waitForResponse(/start-with/);
    await choice.selectOption({ label: 'site' });
    await kept;
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(700);
      await page.screenshot({ path: `${OUT}local-start-${scheme}.png` });
    }
    await page.goto(start);
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    // Going back to the first screen still works, and it says what is chosen.
    await page.getByTitle('Choose another site').click();
    await page.getByRole('heading', { name: 'Which site do you want to work on?' }).waitFor();
    assert.equal(await choice.inputValue(), t.app.id);
    // Off again, from the site itself.
    await page.getByRole('button', { name: /^site/ }).click();
    await page.getByRole('button', { name: 'Folder of this site' }).click();
    const box = page.getByLabel('Open this site when the app starts');
    // What was remembered of the site can be from before the choice, until it is read again.
    await page.getByRole('checkbox', { name: 'Open this site when the app starts', checked: true }).waitFor();
    const off = page.waitForResponse(/start-with/);
    await box.uncheck();
    await off;
    await page.goto(start);
    await page.getByRole('heading', { name: 'Which site do you want to work on?' }).waitFor();
    // A folder that is gone gives the first screen, not an error.
    await choice.selectOption({ label: 'site' });
    renameSync(t.folder, `${t.folder}-moved`);
    await page.goto(start);
    await page.getByRole('heading', { name: 'How do you want to begin?' }).or(page.getByRole('heading', { name: 'Welcome to Front Matter' })).first().waitFor();
  },

  async 'folder: shown in Finder, and a terminal in it'(t) {
    const { page } = t;
    const root = realpathSync(t.folder);
    await page.getByRole('button', { name: 'Folder of this site' }).click();
    const menu = page.getByRole('group', { name: 'Folder of this site' });
    await page.screenshot({ path: `${OUT}local-folder-menu.png` });
    await menu.getByRole('button', { name: /^Show in/ }).click();
    await menu.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Folder of this site' }).click();
    await menu.getByRole('button', { name: /^Open in/ }).first().click();
    await menu.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Actions' }).first().click();
    await page.getByRole('button', { name: /^Show in/ }).click();
    await page.waitForFunction(() => !document.querySelector('.page-menu:popover-open'));
    assert.equal(t.launched.length, 3);
    assert.ok(t.launched.every((l) => l.cwd === root), JSON.stringify(t.launched));
    if (process.platform === 'darwin') {
      assert.deepEqual(t.launched.slice(0, 2).map((l) => [l.program, ...l.args]), [['open', '-a', 'Finder', root], ['open', '-a', 'Terminal', root]]);
      assert.match(t.launched[2].args.join(' '), /^-R .*\/content\/.*\.md$/);
    }
    // Not outside the folder, and not another program.
    const ask = (route, body) => page.evaluate(([r, b]) => fetch(`/api/local/${r}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((x) => x.status), [route, { repo: t.app.id, ...body }]);
    assert.equal(await ask('show', { path: '../data/projects.json' }), 404);
    await ask('terminal', { app: 'Calculator' });
    assert.ok(!JSON.stringify(t.launched).includes('Calculator'));
  },

  async 'files: look at any file, and copy its path'(t) {
    const { page, context } = t;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    await tab(t, 'Files');
    const tree = page.getByRole('tree', { name: 'Files of this site' });
    const row = (name) => tree.getByRole('treeitem', { name, exact: true });
    await row('scripts').click();
    await row('count.mjs').click();
    const shown = page.getByRole('region', { name: 'count.mjs' });
    await shown.locator('.cm-content').waitFor();
    assert.ok(read(t, 'scripts/count.mjs').startsWith(await shown.locator('.cm-line').first().innerText()));
    // To read only.
    await shown.locator('.cm-content').click();
    await page.keyboard.type('nothing');
    assert.deepEqual(t.disk.changed(), []);
    assert.ok(!(await shown.locator('.cm-content').innerText()).includes('nothing'));
    await page.screenshot({ path: `${OUT}files.png` });
    await shown.getByRole('button', { name: 'Copy path' }).click();
    await page.getByText('Copied the path.').waitFor();
    assert.equal(await copied(), 'scripts/count.mjs');
    await shown.getByRole('button', { name: 'Copy full path' }).click();
    await page.getByText('Copied the full path.').waitFor();
    assert.equal(realpathSync(await copied()), realpathSync(join(t.folder, 'scripts/count.mjs')));
    // A folder has a path too.
    await row('content').click({ button: 'right' });
    const menu = page.getByRole('group', { name: 'Actions for content' });
    await page.screenshot({ path: `${OUT}files-menu.png` });
    await menu.getByRole('button', { name: 'Copy path' }).click();
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await copied(), 'content');
    // With the keyboard: open the folder, and close it again.
    await row('content').focus();
    await page.keyboard.press('ArrowRight');
    await row('journal').waitFor();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'journal');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await row('journal').waitFor({ state: 'detached' });
    // A change by another program shows when someone comes back to the window.
    writeFileSync(join(t.folder, 'scripts/count.mjs'), '// Changed elsewhere\n');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await shown.getByText('// Changed elsewhere').waitFor();
    // The address keeps the file, and the tree shows where it is.
    await page.reload();
    await shown.getByText('// Changed elsewhere').waitFor();
    assert.equal(await row('count.mjs').getAttribute('aria-selected'), 'true');
    await page.getByLabel('Find a file').fill('country loaf');
    await row('country-loaf.md').click();
    await page.screenshot({ path: `${OUT}files-page.png` });
    await page.getByRole('button', { name: 'Open to write' }).first().click();
    await page.getByLabel('Title *').waitFor();
  },

  async "fields: the site's own scripts fill in a field"(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Not saved yet');
    await page.getByRole('button', { name: 'Shout the title' }).click();
    // It gets the page as it is on the screen, and there is nothing to click away after it.
    await page.waitForFunction(() => [...document.querySelectorAll('.title-input')].some((i) => i.value === 'NOT SAVED YET'));
    await page.waitForFunction(() => !document.querySelector('dialog[open]'));
    await page.screenshot({ path: `${OUT}local-field-actions.png` });
    // They are on one row with what AI does, which says what that is.
    const rows = await Promise.all(['Suggest titles with AI', 'Shout the title', 'Suggest titles'].map((name) => page.getByRole('button', { name, exact: true }).boundingBox()));
    assert.ok(rows.every((b, i) => Math.abs(b.y + b.height / 2 - rows[0].y - rows[0].height / 2) < 2 && (i === 0 || rows[i - 1].x + rows[i - 1].width <= b.x)), JSON.stringify(rows));
    // A long title is seen whole, and stays one line in the file.
    const title = page.getByLabel('Title *');
    const low = (await title.boundingBox()).height;
    await title.fill('Reflecting on a year of bread: the year I stopped opening the oven too early');
    await title.press('Enter');
    assert.ok(!(await title.inputValue()).includes('\n'));
    assert.ok((await title.boundingBox()).height > low * 1.8 && await title.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth));
    await page.screenshot({ path: `${OUT}local-long-title.png` });
    await page.getByRole('button', { name: 'Suggest titles', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Suggest titles' });
    await dialog.getByLabel('Choose the best title').selectOption('Second one');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.title-input')].some((i) => i.value === 'Second one'));
    // A script that breaks says so, and leaves the field alone.
    await page.getByRole('button', { name: 'Broken one' }).click();
    await page.getByRole('dialog').getByText('No model is running').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Second one');
    await save(t);
    assert.match(read(t, LOAF), /^title: "?Second one"?$/m);
  },

  async 'placeholders: a script fills in a new page once the folder is trusted'(t) {
    const { page } = t;
    const create = async (title) => {
      await page.getByRole('button', { name: 'New page' }).click();
      await page.getByRole('dialog').getByLabel('What is it called?').fill(title);
    };
    await create('First');
    await page.getByText('Trust this folder to let that run.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Card *').waitFor();
    assert.equal(await page.getByLabel('Card *').inputValue(), '');
    assert.equal(await page.getByLabel('Signed').inputValue(), 'By the bakers');
    assert.ok(!existsSync(join(t.folder, 'public/social')), 'no script ran');
    await save(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await page.getByRole('button', { name: 'Trust this folder' }).waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    await create('Rye & "salt"');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Card *').waitFor();
    assert.equal(await page.getByLabel('Card *').inputValue(), '/social/card.svg');
    assert.equal(read(t, 'public/social/card.svg'), '<svg>Rye & "salt"</svg>');
    await save(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await create('Fail please');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await page.getByRole('dialog').getByText('The oven is off').waitFor();
    await page.screenshot({ path: `${OUT}local-placeholder-failed.png` });
    await page.getByRole('dialog').getByRole('button', { name: 'Create without it' }).click();
    await page.getByLabel('Card *').waitFor();
    assert.equal(await page.getByLabel('Card *').inputValue(), '');
  },

  async "list: the site's own filters"(t) {
    const { page } = t;
    const all = await page.locator('.pages > li').count();
    assert.equal(await page.getByLabel('Tag', { exact: true }).count(), 0, 'the site leaves tags out');
    await filters(t);
    await page.getByLabel('Content Type').selectOption('post');
    const posts = await page.locator('.pages > li').count();
    assert.ok(posts > 0 && posts <= all);
    await page.getByLabel('Featured').selectOption('true');
    await page.waitForFunction((n) => document.querySelectorAll('.pages > li').length < n, posts);
    await page.screenshot({ path: `${OUT}local-filters.png` });
    // It is part of the address, so it is still there after opening a page.
    await page.locator('.pages > li button').first().click();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await filters(t);
    assert.equal(await page.getByLabel('Featured', { exact: true }).inputValue(), 'true');
  },

  async 'open: a folder from the first screen, and it is remembered'(t) {
    const { page } = t;
    await page.goto(t.app.url.replace(/\?.*$/, ''));
    await page.getByRole('button', { name: /^site/ }).waitFor();
    // The name and path get the row; the remove button only its own width. Also in a small window.
    for (const width of [1360, 600, 390]) {
      await page.setViewportSize({ width, height: 860 });
      const [row, open, remove] = await Promise.all([page.locator('.repos li'), page.getByRole('button', { name: /^site/ }), page.getByLabel('Remove site from this list')].map((l) => l.boundingBox()));
      assert.ok(remove.width < 60 && open.width > row.width - 70, `${width}: ${open.width} and ${remove.width} of ${row.width}`);
      assert.ok(row.height < 130, `${width}: the row is ${row.height} high`);
      await page.screenshot({ path: `${OUT}local-picker-${width}.png` });
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    await page.getByLabel('Remove site from this list').click();
    await page.getByRole('button', { name: /^Open a folder/ }).click();
    await page.getByLabel('Folder', { exact: true }).fill(t.folder);
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('button', { name: /Our country loaf/ }).first().waitFor();
    assert.equal(await page.getByTitle('Choose another site').locator('strong').innerText(), 'site');
    // No GitHub in sight: no sign out, no draft, no branch to publish to.
    assert.equal(await page.getByLabel('Sign out').count(), 0);
    await openLoaf(t);
    assert.equal(await page.getByRole('button', { name: 'Save draft' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Publish…' }).count(), 0);
    await page.screenshot({ path: `${OUT}local-editor.png` });
    await page.getByTitle('Choose another site').click();
    await page.getByRole('button', { name: /^site/ }).waitFor();
    await page.screenshot({ path: `${OUT}local-picker.png` });
  },

  async 'save: writes the file, and only the lines that changed'(t) {
    const { page } = t;
    const before = read(t, LOAF);
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Our best country loaf');
    await append(t, '\n\nBake it hot.');
    assert.equal(read(t, LOAF), before, 'nothing is written before Save');
    await save(t);
    const after = read(t, LOAF);
    const { gone, added } = lines(before, after);
    assert.deepEqual(gone.filter((l) => !/^lastmod:/.test(l)), [lines(before, after).gone.find((l) => /^title:/.test(l))]);
    assert.ok(added.some((l) => /^title: "?Our best country loaf"?$/.test(l)) && added.includes('Bake it hot.'), added.join('|'));
    // Git sees one changed file and nothing else: no temporary files left behind.
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${LOAF}`);
    await page.reload();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Our best country loaf');
  },

  async 'save: with the keyboard'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Shortcut loaf');
    await page.keyboard.press('ControlOrMeta+s');
    await saved(t);
    assert.match(read(t, LOAF), /^title: "?Shortcut loaf"?$/m);
  },

  async 'save: a change on disk to another field is combined'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^description: .*$/m, 'description: Changed in another program'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved, together/ }).waitFor();
    const after = read(t, LOAF);
    assert.match(after, /^title: "?Mine"?$/m);
    assert.match(after, /^description: Changed in another program$/m);
  },

  async 'save: a change on disk to the same field asks'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^title: .*$/m, 'title: Theirs'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.match(read(t, LOAF), /^title: Theirs$/m, 'their version is not overwritten');
    await page.screenshot({ path: `${OUT}local-clash.png` });
  },

  async 'publish: saved changes go to the repository'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Published loaf');
    await save(t);
    const dialog = await publishing(t);
    await page.getByRole('region', { name: LOAF }).getByText('Published').first().waitFor();
    await page.screenshot({ path: `${OUT}local-publish.png` });
    await dialog.getByLabel(/What did you change/).fill('A better title');
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 1 change.' }).waitFor();
    assert.equal(git(remote, 'log', '-1', '--format=%s', 'main').trim(), 'A better title');
    assert.match(git(remote, 'show', `main:${LOAF}`), /Published loaf/);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    // Nothing left to send: the dialog says so.
    await dialog.getByText('Nothing has changed since the last time.').waitFor();
  },

  async 'publish: look at each change, leave one out, undo one'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const others = git(t.folder, 'ls-files', 'content').trim().split('\n').filter((f) => f.endsWith('.md') && f !== LOAF);
    const [left, undone] = others;
    const original = read(t, undone);
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^title: .*$/m, 'title: Our better loaf'));
    writeFileSync(join(t.folder, left), `${read(t, left)}\nNot finished.\n`);
    writeFileSync(join(t.folder, undone), `${original}\nA mistake.\n`);
    writeFileSync(join(t.folder, 'fresh.png'), PNG);
    await page.reload();
    const dialog = await publishing(t);
    const file = (path) => page.getByRole('region', { name: path, exact: true });
    const show = (path) => dialog.getByTitle(path, { exact: true }).click();
    await dialog.getByText('4 of 4 chosen').waitFor();
    await show(LOAF);
    // In words first: which detail, and what is new in it. The lines of the file are one click away.
    await file(LOAF).getByRole('heading', { name: 'Title' }).waitFor();
    await file(LOAF).locator('ins', { hasText: 'better' }).waitFor();
    await page.screenshot({ path: `${OUT}local-readable.png` });
    await file(LOAF).getByRole('button', { name: 'Show the changed lines in the file' }).click();
    const changes = page.getByRole('group', { name: 'Changes' });
    await changes.locator('mark', { hasText: 'better' }).waitFor();
    await page.screenshot({ path: `${OUT}local-review.png` });
    await show('fresh.png');
    await page.waitForFunction(() => document.querySelector('.review-image')?.naturalWidth === 1);
    assert.equal(await file('fresh.png').getByRole('button', { name: /^Undo/ }).count(), 0, 'a new file has nothing to go back to');
    await show(undone);
    await file(undone).getByRole('button', { name: /^Undo/ }).click();
    const sure = page.getByRole('dialog', { name: /^Undo your changes/ });
    await page.screenshot({ path: `${OUT}local-review-undo.png` });
    assert.match(read(t, undone), /A mistake/, 'nothing happens before the answer');
    await sure.getByRole('button', { name: 'Undo changes' }).click();
    await dialog.getByText('3 of 3 chosen').waitFor();
    assert.equal(read(t, undone), original);
    await dialog.getByRole('checkbox', { name: /^3 of 3/ }).uncheck();
    assert.ok(await dialog.getByRole('button', { name: /^Publish/ }).isDisabled());
    await dialog.getByRole('checkbox', { name: /^0 of 3/ }).check();
    await dialog.getByLabel(`Include ${left}`).uncheck();
    for (const width of [600, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `it fits at ${width}`);
      await page.screenshot({ path: `${OUT}local-review-${width}.png` });
    }
    await dialog.getByRole('button', { name: 'Publish 2 changes' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 2 changes.' }).waitFor();
    assert.match(git(remote, 'show', `main:${LOAF}`), /Our better loaf/);
    assert.doesNotMatch(git(remote, 'show', `main:${left}`), /Not finished/);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${left}`);
  },

  async 'tabs: more pages open at once, each as it was left'(t) {
    const { page } = t;
    const bar = page.getByRole('navigation', { name: 'Open pages' });
    const tabs = () => bar.locator('.page-tab-name').allInnerTexts();
    const text = page.locator('.tab-page:not([hidden]) .cm-content');
    const card = (name) => page.locator('.pages').getByRole('button', { name });
    const back = () => page.getByRole('button', { name: 'Pages', exact: true }).click();
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const long = Array.from({ length: 120 }, (_, i) => `Line ${i} of the starter.`).join('\n\n');
    writeFileSync(join(t.folder, 'content/journal/keeping-a-starter.md'), `${read(t, 'content/journal/keeping-a-starter.md')}\n${long}\n`);
    await page.reload();
    // Nothing is open yet. From the first page on there is a tab, which stays in the list.
    await card(/Our country loaf/).waitFor();
    assert.equal(await bar.count(), 0);
    await card(/About the bakery/).click();
    await text.waitFor();
    assert.deepEqual(await tabs(), ['About the bakery']);
    await page.screenshot({ path: `${OUT}local-tabs-one.png` });
    await back();
    assert.deepEqual(await tabs(), ['About the bakery']);
    await bar.getByRole('button', { name: 'Close About the bakery' }).click();
    await bar.waitFor({ state: 'detached' });
    // Several from the list, which stays.
    await card(/Our country loaf/).click({ modifiers: [mod] });
    await bar.waitFor();
    assert.deepEqual(await tabs(), ['Our country loaf, step by step']);
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    await page.locator('.pages > li', { hasText: 'Keeping a starter' }).getByRole('button', { name: 'Actions' }).click();
    await page.locator('.page-menu').getByRole('button', { name: 'Open in new tab' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.page-tab').length === 2);
    // Each keeps its text, what can be undone, and where it was scrolled to.
    await bar.getByRole('button', { name: /^Our country loaf/ }).click();
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' Typed here.');
    await bar.getByLabel('Unsaved changes').waitFor();
    assert.equal(await bar.getByLabel('Unsaved changes').count(), 1);
    await page.keyboard.press('Control+Tab');
    await page.getByRole('heading', { level: 1, name: 'Keeping a starter alive' }).waitFor();
    assert.ok(await page.evaluate(() => document.querySelectorAll('.cm-content').length) > 1, 'the others stay as they are');
    await page.evaluate(() => scrollTo(0, 1500));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}local-tabs.png` });
    await page.keyboard.press('Control+Tab');
    await page.getByRole('heading', { level: 1, name: /^Our country loaf/ }).waitFor();
    assert.ok(await page.evaluate(() => document.activeElement.matches('.cm-content')), 'the cursor is back in the text');
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(() => !document.querySelector('.tab-page:not([hidden]) .cm-content').textContent.includes('Typed here.'));
    await bar.getByRole('button', { name: /^Keeping/ }).click();
    await page.waitForTimeout(200);
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - 1500) < 5, 'where it was scrolled to');
    // The list is still there, and a normal click takes nothing away.
    await back();
    await card(/We open earlier/).click();
    await text.waitFor();
    assert.equal((await tabs()).length, 3);
    await page.keyboard.press('ControlOrMeta+p');
    const go = page.getByRole('dialog', { name: 'Go to' });
    await go.getByRole('combobox').fill('About the bakery');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: 'About the bakery' }).waitFor();
    assert.equal((await tabs()).length, 4);
    // With the button after the tabs: the other pages, and one that is open is only shown.
    const more = page.getByRole('dialog', { name: 'Open a page' });
    await bar.getByRole('button', { name: 'Open a page' }).click();
    assert.equal(await more.getByRole('option', { name: /About the bakery/ }).count(), 0, 'not the page itself');
    await more.getByRole('combobox').fill('We open earlier');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { level: 1, name: /^We open earlier/ }).waitFor();
    assert.equal((await tabs()).length, 4);
    await page.evaluate(() => window.frontMatterTabs.close());
    await page.waitForFunction(() => document.querySelectorAll('.page-tab').length === 3);
    // Another start has the same tabs.
    const before = await tabs();
    await page.reload();
    await bar.waitFor();
    await text.waitFor();
    assert.deepEqual(await tabs(), before);
    assert.equal(await page.evaluate(() => document.querySelectorAll('.cm-content').length), 1, 'only the one that is shown is read');
    // Closing: what was not saved stays, and the next one is shown.
    await bar.getByRole('button', { name: /^Our country loaf/ }).click();
    await page.getByLabel('Title *').fill('Not saved');
    assert.equal(await page.evaluate(() => window.frontMatterTabs.close()), true);
    await page.getByRole('heading', { level: 1, name: 'Keeping a starter alive' }).waitFor();
    assert.equal((await tabs()).length, 2);
    await page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Save 1 change' }).waitFor();
    await bar.getByRole('button', { name: 'Close Keeping a starter alive' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.page-tab').length === 1);
    // The last one closes to the list, and after that it is for the window.
    assert.equal(await page.evaluate(() => window.frontMatterTabs.close()), true);
    await bar.waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.evaluate(() => window.frontMatterTabs.close()), false);
    // A tab follows its page to another name, and goes when the page is deleted.
    await card(/We open earlier/).click({ modifiers: [mod] });
    await card(/Keeping a starter/).click({ modifiers: [mod] });
    await page.waitForFunction(() => document.querySelectorAll('.page-tab').length === 2);
    const row = page.locator('.pages > li', { hasText: 'Keeping a starter' });
    const act = async (name) => {
      await row.getByRole('button', { name: 'Actions', exact: true }).click();
      await page.locator('.page-menu:popover-open').getByRole('button', { name }).click();
    };
    const dialog = page.getByRole('dialog');
    await act('Rename…');
    await dialog.getByLabel('File name').fill('starter');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal((await tabs()).length, 2);
    await bar.getByRole('button', { name: /^Keeping/ }).click();
    await page.waitForFunction(() => new URLSearchParams(location.search).get('file') === 'content/journal/starter.md');
    await back();
    await act('Delete…');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelectorAll('.page-tab').length < 2);
    assert.deepEqual(await tabs(), ['We open earlier this summer']);
    await card(/About the bakery/).click();
    await text.waitFor();
    assert.equal((await tabs()).length, 2);
    for (const width of [900, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `it fits at ${width}`);
    }
  },

  async 'tabs: a second page to read next to the one that is written'(t) {
    const { page } = t;
    await openLoaf(t);
    const side = page.getByRole('complementary', { name: 'Second page' });
    const choose = async (typed) => {
      await more(t, /^Read another page/);
      const list = page.getByRole('dialog', { name: 'Open beside' });
      await list.getByRole('combobox').fill(typed);
      assert.equal(await list.getByRole('option', { name: /country-loaf/ }).count(), 0, 'not the page itself');
      await page.keyboard.press('Enter');
    };
    await choose('starter');
    await side.getByRole('heading', { name: 'Keeping a starter alive' }).waitFor();
    await side.getByText('A starter is hard to kill').waitFor();
    assert.equal(await page.locator('.page-tab').count(), 1, 'it has no tab of its own');
    await append(t, ' Written next to it.');
    await page.screenshot({ path: `${OUT}local-beside.png` });
    // The fields come back when it closes, with what was typed.
    await side.getByRole('button', { name: 'Close the second page' }).click();
    await page.getByLabel('Title *').waitFor();
    await page.locator('.cm-content').getByText('Written next to it.').waitFor();
    // To change it: a tab, and this page keeps its own.
    await choose('starter');
    await side.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('heading', { level: 1, name: 'Keeping a starter alive' }).waitFor();
    assert.equal(await page.locator('.page-tab').count(), 2);
    assert.equal(await side.count(), 0, 'not next to itself');
    // What is changed in one is read in the other.
    await page.locator('.tab-page:not([hidden]) .cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' Fresh words.');
    await page.keyboard.press('Control+Tab');
    await side.getByText('Fresh words.').waitFor();
    for (const [width, scheme] of [[1360, 'dark'], [390, 'light']]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `it fits at ${width}`);
      await page.screenshot({ path: `${OUT}local-beside-${width}.png` });
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    // Another view is for its own preview.
    await view(t, 'With preview');
    await side.waitFor({ state: 'detached' });
  },

  async 'changes: all of them on a page, for when there are many'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const others = git(t.folder, 'ls-files', 'content').trim().split('\n').filter((f) => f.endsWith('.md') && f !== LOAF);
    const [left, undone] = others;
    const original = read(t, undone);
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^title: .*$/m, 'title: Our better loaf'));
    writeFileSync(join(t.folder, left), `${read(t, left)}\nNot finished.\n`);
    writeFileSync(join(t.folder, undone), `${original}\nA mistake.\n`);
    const many = Array.from({ length: 30 }, (_, i) => `content/journal/many-${String(i).padStart(2, '0')}.md`);
    many.forEach((p, i) => writeFileSync(join(t.folder, p), `---\ntitle: Many ${i}\ndescription: One of many.\ndate: 2026-12-01\n---\n\n${`Line of ${i}.\n\n`.repeat(12)}`));
    await page.reload();
    const asked = [];
    page.on('request', (r) => r.url().includes('/api/git/change?') && asked.push(new URL(r.url()).searchParams.get('path')));
    const side = await publishing(t);
    const file = (path) => page.getByRole('region', { name: path, exact: true });
    const show = (path) => side.getByTitle(path, { exact: true }).click();
    await side.getByLabel(`Include ${left}`).uncheck();
    await side.getByLabel(/What did you change/).fill('Many pages');
    await side.getByText('32 of 33 chosen').waitFor();
    await page.locator('.readable').first().waitFor();
    assert.equal(new Set(asked).size, 1, 'only the one that is shown is read');
    const inView = () => side.getByRole('button', { name: 'Publish 32 changes' }).evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight);
    assert.ok(await inView(), 'the button to publish is in view');
    await page.screenshot({ path: `${OUT}local-changes.png` });
    // Far down in the list, with the button to publish still in view.
    const last = many[25];
    await side.getByRole('button', { name: /^Many 25/ }).click();
    await file(last).getByText('Line of 25.').first().waitFor();
    assert.equal(await side.locator('[aria-current]').getAttribute('title'), last);
    assert.ok(await inView());
    // With the arrow keys to the next one.
    await page.keyboard.press('ArrowDown');
    await file(many[26]).getByText('Line of 26.').first().waitFor();
    await show(undone);
    await file(undone).getByRole('button', { name: /^Undo/ }).click();
    await page.getByRole('dialog', { name: /^Undo your changes/ }).getByRole('button', { name: 'Undo changes' }).click();
    await side.getByText('31 of 32 chosen').waitFor();
    assert.equal(read(t, undone), original);
    // Another program writes a file: after coming back this shows what will be published.
    await show(LOAF);
    await file(LOAF).locator('ins', { hasText: 'better' }).waitFor();
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^title: .*$/m, 'title: Our best loaf'));
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await file(LOAF).locator('ins', { hasText: 'best' }).waitFor();
    // To a page and back, with the same choice.
    await file(LOAF).getByRole('button', { name: /^Open/ }).click();
    await page.getByLabel('Title *').waitFor();
    await page.getByRole('button', { name: 'Changes', exact: true }).click();
    await side.getByText('31 of 32 chosen').waitFor();
    assert.equal(await side.getByLabel(/What did you change/).inputValue(), 'Many pages');
    for (const [scheme, width] of [['dark', 1360], ['light', 1000], ['light', 600], ['light', 390]]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 860 });
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `it fits at ${width}`);
      await page.screenshot({ path: `${OUT}local-changes-${width}-${scheme}.png` });
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    await side.getByRole('button', { name: 'Publish 31 changes' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 31 changes.' }).waitFor();
    assert.equal(git(remote, 'log', '-1', '--format=%s', 'main').trim(), 'Many pages');
    assert.match(git(remote, 'show', `main:${LOAF}`), /Our best loaf/);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${left}`);
    // What was left out is what is left.
    await file(left).waitFor();
    assert.equal(await side.getByRole('listitem').count(), 1);
    await tab(t, 'Pages');
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
  },

  async 'history: see what changed, and go back'(t) {
    const { page } = t;
    const first = read(t, LOAF);
    writeFileSync(join(t.folder, LOAF), first.replace(/^title: .*$/m, 'title: Second title'));
    git(t.folder, 'commit', '-qam', 'A second title');
    writeFileSync(join(t.folder, LOAF), `${read(t, LOAF)}\nThird version.\n`);
    git(t.folder, 'commit', '-qam', 'More text');
    await page.reload();
    await page.getByRole('button', { name: /Second title/ }).first().click();
    await page.getByLabel('Title *').waitFor();
    await more(t, 'Earlier versions');
    const dialog = page.getByRole('dialog', { name: 'Page history' });
    const versions = dialog.getByRole('list', { name: 'Versions' }).getByRole('button');
    await versions.first().waitFor();
    assert.equal(await versions.count(), 3);
    const changes = dialog.getByRole('group', { name: 'Changes' });
    await changes.getByText('Third version.').waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Go back to this version' }).isDisabled(), 'it is this version already');
    await versions.nth(1).click();
    await changes.locator('.came', { hasText: 'Second title' }).waitFor();
    await page.screenshot({ path: `${OUT}local-history.png` });
    await versions.nth(2).click();
    await dialog.getByRole('button', { name: 'Compared with now' }).click();
    await changes.locator('.came', { hasText: 'Third version.' }).waitFor();
    for (const width of [600, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth), `the dialog fits at ${width}`);
      await page.screenshot({ path: `${OUT}local-history-${width}.png` });
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    const now = read(t, LOAF);
    await dialog.getByRole('button', { name: 'Go back to this version' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.doesNotMatch(await page.getByLabel('Title *').inputValue(), /Second title/);
    assert.equal(await page.locator('.cm-content').getByText('Third version.').count(), 0);
    assert.equal(read(t, LOAF), now, 'the file changes only with Save');
    await save(t);
    // The title is written again, so its quotes can differ.
    const plain = (text) => text.replace(/"/g, '');
    assert.deepEqual(lines(plain(first), plain(read(t, LOAF))).gone.filter((l) => !/^lastmod:/.test(l)), []);
  },

  async 'history: what is not published yet is at the top'(t) {
    const { page } = t;
    await openLoaf(t);
    const dialog = page.getByRole('dialog', { name: 'Page history' });
    const versions = dialog.getByRole('list', { name: 'Versions' }).getByRole('button');
    const changes = dialog.getByRole('group', { name: 'Changes' });
    const look = () => more(t, 'Earlier versions');
    await look();
    await versions.first().waitFor();
    assert.equal(await versions.count(), 1, 'nothing changed, so there is no entry for it');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await append(t, '\n\nNot in Git yet.');
    await look();
    await versions.filter({ hasText: 'With changes you did not save yet' }).waitFor();
    await changes.locator('.came', { hasText: 'Not in Git yet.' }).waitFor();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await save(t);
    await look();
    const top = versions.filter({ hasText: 'Saved, not published yet' });
    await top.waitFor();
    assert.equal(await top.getAttribute('aria-pressed'), 'true');
    await changes.locator('.came', { hasText: 'Not in Git yet.' }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Go back to this version' }).count(), 0);
    await page.screenshot({ path: `${OUT}local-history-now.png` });
    await versions.nth(1).click();
    await dialog.getByRole('button', { name: 'Go back to this version' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.cm-content').getByText('Not in Git yet.').count(), 0);
  },

  async 'publish: brings in what others published'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    elsewhere(remote, (copy) => writeFileSync(join(copy, 'content/journal/from-afar.md'), '---\ntitle: From afar\ndate: 2026-12-01\n---\n\nHello.\n'));
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine too');
    await save(t);
    const dialog = await publishing(t);
    await page.getByText('1 change from others will be brought in first.').waitFor();
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: /Published 1 change\. Received 1 change from others\./ }).waitFor();
    assert.ok(existsSync(join(t.folder, 'content/journal/from-afar.md')));
    assert.match(git(remote, 'show', `main:${LOAF}`), /Mine too/);
    await tab(t, 'Pages');
    await page.getByRole('button', { name: /From afar/ }).waitFor();
  },

  async 'combine: two versions of a page are made into one, and published'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const paragraph = read(t, LOAF).split('---\n').at(-1).trim().split('\n')[0];
    elsewhere(remote, (copy) => {
      writeFileSync(join(copy, LOAF), readFileSync(join(copy, LOAF), 'utf8').replace(/^title: .*$/m, 'title: The bakery loaf').replace(/^description: .*$/m, 'description: Told by them').replace(paragraph, `${paragraph} Theirs goes on.`));
    });
    await openLoaf(t);
    await page.getByLabel('Title *').fill('My own loaf');
    await append(t, '\n\nA last paragraph of mine.');
    await save(t);
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(paragraph, `${paragraph} Mine goes on.`));
    const form = await publishing(t);
    await form.getByRole('button', { name: /^Publish/ }).click();
    await form.getByRole('button', { name: 'Combine the two versions' }).click();
    await page.getByRole('heading', { name: 'Combine two versions' }).waitFor();
    // The description was changed by one, so it is not asked.
    await page.getByRole('group', { name: 'Title' }).waitFor();
    assert.equal(await page.locator('.clash').count(), 2);
    const combine = page.getByRole('button', { name: 'Combine', exact: true });
    assert.equal(await combine.isDisabled(), true);
    await page.getByRole('group', { name: 'Title' }).getByRole('radio', { name: /Theirs/ }).check();
    await page.getByRole('radio', { name: 'Keep both' }).check();
    await page.screenshot({ path: `${OUT}local-combine.png` });
    await page.getByRole('radio', { name: 'Write it myself' }).last().check();
    await page.getByRole('textbox', { name: /Your own version/ }).fill(`${paragraph} Both go on.`);
    await combine.click();
    await page.getByRole('status').filter({ hasText: 'Combined.' }).waitFor();
    const text = read(t, LOAF);
    assert.match(text, /^title: The bakery loaf$/m);
    assert.match(text, /^description: Told by them$/m);
    assert.ok(text.includes(`${paragraph} Both go on.`) && text.includes('A last paragraph of mine.') && !text.includes('Mine goes on'));
    await page.getByRole('form', { name: 'Publish' }).getByRole('button', { name: /^Publish/ }).click();
    await page.getByRole('status').filter({ hasText: /^Published/ }).waitFor();
    assert.equal(git(remote, 'show', `main:${LOAF}`), text);
    // The same when only getting the latest, and with a page that is gone there.
    elsewhere(remote, (copy) => rmSync(join(copy, LOAF)));
    writeFileSync(join(t.folder, LOAF), `${text}\nAnd more.\n`);
    await page.getByRole('button', { name: /^(Get latest|Bring in)/ }).click();
    await page.getByRole('alert').getByRole('button', { name: 'Combine the two versions' }).click();
    await page.getByText('Someone else deleted this file, and you changed it.').waitFor();
    await page.getByRole('radio', { name: 'Keep this file, as it was changed' }).check();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.screenshot({ path: `${OUT}local-combine-small.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await combine.click();
    await page.getByRole('status').filter({ hasText: 'Combined.' }).waitFor();
    assert.match(read(t, LOAF), /And more\./);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `?? ${LOAF}`);
    t.expected = /422/;
  },

  async 'combine: a page that changed on disk while I was writing'(t) {
    const { page } = t;
    const paragraph = read(t, LOAF).split('---\n').at(-1).trim().split('\n')[0];
    await openLoaf(t);
    // Another paragraph on each side: nothing to ask.
    await append(t, '\n\nMine at the end.');
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(paragraph, `Before. ${paragraph}`));
    await save(t);
    assert.ok(read(t, LOAF).includes(`Before. ${paragraph}`) && read(t, LOAF).includes('Mine at the end.'));
    await page.locator('.cm-content').getByText('Before.').waitFor();
    await append(t, ' And on.');
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace('Mine at the end.', 'Changed at the end.'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Combine the two…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Combine two versions' });
    await dialog.getByRole('radio', { name: 'Keep both' }).check();
    await page.screenshot({ path: `${OUT}local-combine-dialog.png` });
    await dialog.getByRole('button', { name: 'Combine', exact: true }).click();
    await page.locator('.cm-content').getByText('Changed at the end.').waitFor();
    await save(t);
    assert.match(read(t, LOAF), /Mine at the end\. And on\.\n\nChanged at the end\./);
  },

  async 'publish: the same page changed elsewhere is not overwritten'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    elsewhere(remote, (copy) => writeFileSync(join(copy, LOAF), readFileSync(join(copy, LOAF), 'utf8').replace(/^title: .*$/m, 'title: Theirs')));
    const theirs = git(remote, 'rev-parse', 'main').trim();
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await save(t);
    const dialog = await publishing(t);
    await dialog.getByRole('button', { name: /^Publish/ }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Someone else changed the same file' }).waitFor();
    await page.screenshot({ path: `${OUT}local-publish-clash.png` });
    // Theirs is still what is published; mine is kept here, and Git is not left half way.
    assert.equal(git(remote, 'rev-parse', 'main').trim(), theirs);
    assert.match(read(t, LOAF), /^title: "?Mine"?$/m);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.ok(!existsSync(join(t.folder, '.git', 'rebase-merge')));
    t.expected = /422/;
  },

  async 'publish: content in a submodule goes first, then the site'(t) {
    const { page } = t;
    const [content, site] = [join(t.folder, '..', 'content.git'), join(t.folder, '..', 'site.git')];
    await page.getByRole('button', { name: /Our country loaf/ }).click();
    await page.getByLabel('Title *').fill('Loaf in a submodule');
    await save(t);
    const dialog = await publishing(t);
    await page.getByRole('region', { name: 'content/journal/country-loaf.md' }).waitFor();
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: /^Published/ }).waitFor();
    assert.match(git(content, 'show', 'main:journal/country-loaf.md'), /Loaf in a submodule/);
    // The site points at the version of the content that was just published.
    const pointer = git(site, 'ls-tree', 'main', 'content').split(/\s+/)[2];
    assert.equal(pointer, git(content, 'rev-parse', 'main').trim());
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.equal(git(join(t.folder, 'content'), 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
  },

  async 'publish: without a repository elsewhere, a version is kept here'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Kept loaf');
    await save(t);
    const dialog = await publishing(t);
    await dialog.getByRole('button', { name: 'Keep a version' }).click();
    await page.getByRole('status').filter({ hasText: 'Kept a version of 1 change on this computer.' }).waitFor();
    assert.equal(git(t.folder, 'log', '--oneline').trim().split('\n').length, 2);
    assert.equal(git(t.folder, 'log', '-1', '--format=%s').trim(), 'Synced by Front Matter');
  },

  async 'trust: the site\'s own settings code runs only after the person says so'(t) {
    const { page } = t;
    const marker = join(t.folder, '..', 'ran.txt');
    assert.ok(!existsSync(marker), 'nothing of the site ran when it was opened');
    const banner = page.getByRole('note', { name: 'Trust this folder' });
    await banner.getByText(/frontmatter\.config\.js/).waitFor();
    await tab(t, 'Site settings');
    await page.getByText(/That runs once you trust this folder/).first().waitFor().catch(() => {});
    await tab(t, 'Pages');
    await banner.getByRole('button', { name: 'Trust this folder' }).click();
    await banner.waitFor({ state: 'detached' });
    assert.ok(existsSync(marker), 'the function ran');
    // The function renamed a content type's folder title; the list shows what it returned.
    const site = await (await fetch(`${t.app.origin}/api/site`, { method: 'POST', headers: { cookie: t.cookie, origin: t.app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ owner: 'local', repo: t.app.id }) })).json();
    assert.equal(site.config.websiteHost, 'https://from-code.example');
    assert.equal(site.local.trusted, true);
    assert.deepEqual(site.config.notices.filter((n) => /code/.test(n)), []);
    // And it is remembered for the next time.
    await page.reload();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await banner.count(), 0);
  },

  async 'settings: every setting, saved to the file it is in'(t) {
    const { page } = t;
    const extended = '.frontmatter/configuration/site.json';
    await tab(t, 'Site settings');
    await part(t, 'All settings');
    await page.getByRole('status').filter({ hasText: /\d+ settings, and \d+ only for VS Code/ }).waitFor();
    // One that is in the extended file, one that is nowhere yet, and one of an older version.
    const host = page.getByRole('group', { name: 'frontMatter.website.host' });
    await host.getByText(`in ${extended}`).waitFor();
    await host.getByRole('textbox').fill('https://changed.example');
    await page.getByLabel('Search the settings').fill('preserve casing');
    await page.getByRole('group', { name: 'frontMatter.file.preserveCasing' }).getByRole('switch').check();
    await page.getByLabel('Search the settings').fill('');
    await page.getByRole('group', { name: 'frontMatter.sponsors.ai.enabled' }).getByText(`in ${extended}`).waitFor();
    await page.screenshot({ path: `${OUT}local-all-settings.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save the settings' });
    await dialog.getByText('“Address of the site” goes from').waitFor();
    await dialog.getByText('Show details').click();
    await dialog.getByText(extended).waitFor();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    await page.getByRole('group', { name: 'Show the settings as' }).getByRole('button', { name: 'JSON' }).click();
    await page.getByLabel('File', { exact: true }).selectOption(extended);
    await page.getByRole('textbox', { name: `JSON of ${extended}` }).getByText('https://changed.example').waitFor();
    const [main, other] = [read(t, 'frontmatter.json'), read(t, extended)];
    assert.match(main, /"frontMatter\.content\.autoUpdateDate": true/);
    assert.ok(!main.includes('changed.example'), 'the address stays in the file it was in');
    assert.match(other, /"frontMatter\.website\.host": "https:\/\/changed\.example"/);
    assert.match(other, /"frontMatter\.sponsors\.ai\.enabled": true/, 'an unknown setting is kept');
    assert.ok(other.includes('// Kept apart'), 'comments are kept');
    assert.ok(main.includes('// Shared with the VS Code extension'));
    const site = await (await fetch(`${t.app.origin}/api/site`, { method: 'POST', headers: { cookie: t.cookie, origin: t.app.origin, 'content-type': 'application/json' }, body: JSON.stringify({ owner: 'local', repo: t.app.id }) })).json();
    assert.equal(site.config.websiteHost, 'https://changed.example');
    assert.equal(site.config.naming.preserveCasing, true);
  },

  async 'cards: other fields, a button, and a script of my own that draws a part'(t) {
    const { page } = t;
    await page.getByRole('button', { name: 'Cards', exact: true }).click();
    const card = page.locator('.cards > li', { hasText: 'Our country loaf' });
    await card.locator('.card-tag', { hasText: 'sourdough' }).waitFor();
    await tab(t, 'Site settings');
    await part(t, 'Cards');
    const example = page.getByRole('complementary', { name: 'Example' });
    await example.locator('time').waitFor();
    // The example follows before anything is saved.
    await page.getByLabel('Text under it').selectOption('Nothing');
    await example.locator('.page-text').waitFor({ state: 'detached' });
    await page.getByLabel('Tags', { exact: true }).selectOption('Nothing');
    await page.getByLabel('Show the date').uncheck();
    await page.getByLabel('Show the status').uncheck();
    assert.equal(await example.locator('time, .state, .card-tag').count(), 0);
    const buttons = page.getByRole('region', { name: 'Buttons' });
    const name = await buttons.locator('.switch span').first().innerText();
    await buttons.getByRole('switch').first().check();
    await example.locator('.card-scripts', { hasText: name }).waitFor();
    await page.screenshot({ path: `${OUT}local-cards-settings.png`, fullPage: true });
    // A script that draws the line under the card, made here.
    const own = page.getByRole('region', { name: 'Draw it yourself' });
    await own.getByRole('button', { name: 'Add a script' }).click();
    await own.getByRole('button', { name: 'Make cards.js' }).click();
    await own.getByText('Saved the script.').waitFor();
    await own.getByLabel('What to draw').selectOption('The title');
    await own.getByRole('button', { name: 'Add to the script' }).click();
    assert.match(await own.getByLabel('Code').inputValue(), /getCardFooter[\s\S]*getCardTitle/);
    await own.getByRole('button', { name: 'Already in the script' }).waitFor();
    await own.getByRole('button', { name: 'Save the script' }).click();
    await own.getByText('Saved the script.').waitFor();
    await own.screenshot({ path: `${OUT}local-cards-script.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const settings = parseJsonc(read(t, 'frontmatter.json'));
    assert.deepEqual(['card.fields.description', 'cardTags', 'card.fields.date', 'card.fields.state', 'card.fields.title'].map((k) => settings[`frontMatter.dashboard.content.${k}`]), [null, null, false, false, undefined]);
    assert.deepEqual(settings['frontMatter.extensibility.scripts'], ['[[workspace]]/.frontmatter/ui/cards.js']);
    // It only runs once the folder is trusted.
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await tab(t, 'Pages');
    await card.locator('.external-title strong').waitFor();
    assert.match(await card.locator('.external-footer').innerText(), /loaf/);
    assert.equal(await card.locator('.page-text, .card-tag, time').count(), 0);
    await page.screenshot({ path: `${OUT}local-cards.png` });
    await card.getByRole('group', { name: /^Scripts for/ }).getByRole('button', { name }).click();
    await page.getByRole('dialog').getByText(name).first().waitFor();
    // The button follows when the script gets another name.
    await page.getByRole('dialog').getByRole('button', { name: /^(Close|Done|Cancel)$/ }).first().click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await tab(t, 'Site settings');
    await part(t, 'Scripts');
    await page.getByLabel('Name', { exact: true }).fill('');
    await page.getByLabel('Name', { exact: true }).fill('Another name');
    await part(t, 'Cards');
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await tab(t, 'Pages');
    await card.getByRole('group', { name: /^Scripts for/ }).getByRole('button', { name: 'Another name' }).waitFor();
  },

  async 'extensibility: also when the site is chosen on the first screen, and after a failed download'(t) {
    const { page, context, app } = t;
    await app.registry.trust(app.id, true);
    // The building blocks the site's script gets from the internet. The first time it fails.
    let asked = 0;
    let down = false;
    await context.route('https://blocks.example/**', (route) => (asked++ === 0 || down ? route.abort() : route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: "export const footer = (t) => '<div class=\"ext-footer\">' + t + '</div>';" })));
    t.expected = /ERR_FAILED|404/;
    await page.goto(app.origin + '/app');
    await page.getByRole('button', { name: /^site/ }).first().click();
    await tab(t, 'Pages');
    await page.locator('.ext-footer').first().waitFor();
    assert.equal(asked, 2);
    const note = page.getByRole('note', { name: 'This site’s own cards and fields' });
    assert.equal(await note.count(), 0);
    // Nothing of it stays behind for another site.
    await page.getByTitle('Choose another site').click();
    await page.getByRole('heading', { name: 'Which site do you want to work on?' }).waitFor();
    assert.equal(await page.evaluate(() => typeof window.fmExternal), 'undefined');
    // Without the internet it is said, and can be tried again.
    down = true;
    await page.getByRole('button', { name: /^site/ }).first().click();
    await note.getByText(/could not be loaded/).waitFor();
    down = false;
    await note.getByRole('button', { name: 'Try again' }).click();
    await tab(t, 'Pages');
    await page.locator('.ext-footer').first().waitFor();
    // Another version of the script is not mixed with the one that runs.
    writeFileSync(join(t.folder, '.frontmatter/ui/external.js'), readFileSync(join(t.folder, '.frontmatter/ui/external.js'), 'utf8') + '\n// Changed\n');
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Our loaf');
    await save(t);
  },

  async 'extensibility: the site\'s scripts draw cards, a panel and a field once trusted'(t) {
    const { page } = t;
    const banner = page.getByRole('note', { name: 'Trust this folder' });
    await banner.getByText(/adds its own fields and views/).waitFor();
    assert.equal(await page.locator('.ext-footer').count(), 0, 'nothing of the site ran yet');
    assert.equal(await page.evaluate(() => typeof window.fmExternal), 'undefined');
    await banner.getByRole('button', { name: 'Trust this folder' }).click();
    // Cards: a footer under every card, with what the script was given.
    await page.locator('.ext-footer').first().waitFor();
    await page.getByRole('button', { name: 'Cards', exact: true }).click();
    const footer = page.locator('li', { hasText: 'Our country loaf' }).locator('.ext-footer');
    assert.equal(await footer.innerText(), 'country-loaf.md · Our country loaf, step by step · post');
    assert.equal(await page.locator('li', { hasText: 'Our country loaf' }).locator('.ext-title').innerText(), 'OUR COUNTRY LOAF, STEP BY STEP');
    // The footer is part of its card, not between the rows.
    for (const card of await page.locator('.cards > li').all()) {
      const [outer, inner] = [await card.boundingBox(), await card.locator('.ext-footer').boundingBox()];
      assert.ok(inner.y >= outer.y && inner.y + inner.height <= outer.y + outer.height && inner.x > outer.x, JSON.stringify({ outer, inner }));
    }
    // A page without a slug of its own gets the one Front Matter would give it, and a redraw
    // of the list does not run the site's scripts again.
    const calls = await page.evaluate(() => window.footerCalls);
    assert.ok(calls.length > 0 && calls.every((c) => c.slug && c.slug !== 'undefined'), JSON.stringify(calls));
    await filters(t);
    await page.getByLabel('Sort', { exact: true }).selectOption('title');
    await page.getByLabel('Sort', { exact: true }).selectOption('date');
    // Nor does the app asking every four seconds how the site is doing: nothing is drawn again.
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      window.redrawn = 0;
      new MutationObserver((m) => (window.redrawn += m.length)).observe(document.querySelector('.cards'), { childList: true, subtree: true, characterData: true, attributes: true });
    });
    await page.waitForResponse((r) => r.url().includes('/api/workspace/status'));
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.redrawn), 0);
    assert.equal(await page.evaluate(() => window.footerCalls.length), calls.length);
    await page.screenshot({ path: `${OUT}local-extensibility-cards.png` });
    // The panel next to the fields, and a field the site draws itself.
    await openLoaf(t);
    await page.locator('.panel-view').getByText('Words in the title: 6').waitFor();
    await page.getByLabel('Title *').fill('Our very best country loaf');
    await page.locator('.panel-view').getByText('Words in the title: 5').waitFor();
    await page.locator('.ext-field button').click();
    await page.locator('.ext-field', { hasText: 'Rating: 1' }).waitFor();
    // A script remembers the page it drew last. With more tabs that has to be the one in sight.
    const bar = page.getByRole('navigation', { name: 'Open pages' });
    await bar.getByRole('button', { name: 'Open a page' }).click();
    await page.getByRole('dialog', { name: 'Open a page' }).getByRole('combobox').fill('Keeping a starter');
    await page.keyboard.press('Enter');
    await page.locator('.ext-field', { hasText: 'Rating: 0' }).waitFor();
    await bar.locator('.page-tab-name').first().click();
    await page.locator('.ext-field', { hasText: 'Rating: 1' }).waitFor();
    await page.locator('.ext-field button').click();
    await page.locator('.ext-field', { hasText: 'Rating: 2' }).waitFor();
    await bar.locator('.page-tab-name').nth(1).click();
    await page.locator('.ext-field', { hasText: 'Rating: 0' }).waitFor();
    assert.equal(await bar.getByLabel('Unsaved changes').count(), 1, 'only the page in sight was changed');
    await bar.getByRole('button', { name: /^Close Keeping/ }).click();
    await page.locator('.ext-field', { hasText: 'Rating: 2' }).waitFor();
    await page.screenshot({ path: `${OUT}local-extensibility-panel.png` });
    await save(t);
    assert.match(read(t, LOAF), /^rating: 2$/m);
    // A script from the folder that the settings don't name is not served.
    const other = await fetch(`${t.app.origin}/api/local/ext?repo=${t.app.id}&path=scripts/count.mjs`, { headers: { cookie: t.cookie } });
    assert.equal(other.status, 404);
    t.expected = /404/;
  },

  async 'fields: relationship, data file, blocks, JSON and file can be edited'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Related').selectOption({ label: 'Rye starter, day by day' }).catch(async () => page.getByLabel('Related').selectOption({ index: 1 }));
    await page.getByLabel('Open on').selectOption({ index: 1 });
    await page.getByLabel('Extra').fill('{ "oven": 240, "steam": true }');
    await page.getByLabel('Recipe card').fill('/files/loaf.pdf');
    await page.getByLabel('Recipe card').press('Enter');
    const sections = page.getByRole('group', { name: 'Sections', exact: true });
    const add = async (name) => {
      await sections.getByText('Add a block').click();
      await sections.getByRole('button', { name, exact: true }).click();
    };
    await add('Quote');
    await page.getByRole('group', { name: 'Sections 1' }).getByLabel('Text').fill('Crust first.');
    await add('Step');
    await page.getByRole('group', { name: 'Sections 2' }).getByLabel('Minutes').fill('20');
    await page.getByRole('group', { name: 'Sections 2' }).getByRole('button', { name: 'Move up' }).click();
    await page.screenshot({ path: `${OUT}local-fields.png`, fullPage: true });
    await save(t);
    const { parse } = await import('yaml');
    const data = parse(read(t, LOAF).split('---')[1]);
    assert.equal(typeof data.related, 'string');
    assert.ok(['rye-starter', 'starter', 'opening-day'].includes(data.related) || /^[a-z0-9-]+$/.test(data.related), data.related);
    assert.equal(typeof data.openOn, 'string');
    assert.deepEqual(data.extra, { oven: 240, steam: true });
    assert.equal(data.recipeCard, '/files/loaf.pdf');
    assert.deepEqual(data.sections, [{ fieldGroup: 'step', minutes: 20 }, { fieldGroup: 'quote', text: 'Crust first.' }]);
    // Open it again: what was saved is shown, and nothing is locked.
    await page.reload();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByText('This field can only be edited in VS Code for now.').count(), 0);
    await page.getByRole('group', { name: 'Sections 2' }).getByText('Crust first.').waitFor();
  },

  async 'ai: suggestions and a chat that proposes a change to the page'(t) {
    const { page } = t;
    // Which tool: the one found on this computer, here a stand-in.
    await tab(t, 'Site settings');
    await part(t, 'AI assistant');
    await page.getByRole('radio', { name: /Test tool/ }).waitFor();
    assert.equal(await page.getByRole('radio', { name: /Test tool/ }).isChecked(), true);
    // Each tool is a tidy row: the button in front, the name right after it.
    for (const label of await page.getByRole('radiogroup', { name: 'Tool' }).locator('label').all()) {
      const [row, radio, name] = await Promise.all([label.boundingBox(), label.locator('input').boundingBox(), label.locator('strong').boundingBox()]);
      assert.ok(radio.width < 30 && radio.x - row.x < 30 && name.x - radio.x - radio.width < 20 && row.height < 60, JSON.stringify({ row, radio, name }));
    }
    assert.equal(await page.getByLabel('The settings of this site are in').count(), 0);
    await page.screenshot({ path: `${OUT}local-ai-settings.png` });
    await tab(t, 'Pages');
    await openLoaf(t);
    // A suggestion for the title is only in the page once it is picked.
    const title = page.locator('.field', { has: page.getByLabel('Title *') });
    await title.getByRole('button', { name: 'Suggest titles with AI' }).click();
    const offered = title.getByRole('group', { name: 'Suggestions' });
    await offered.getByRole('button', { name: 'Hello, world.' }).waitFor();
    await page.screenshot({ path: `${OUT}local-ai-suggestions.png` });
    await offered.getByRole('button', { name: 'Close the suggestions' }).click();
    await offered.waitFor({ state: 'detached' });
    await title.getByRole('button', { name: 'Suggest titles with AI' }).click();
    // There is one title, so the others go away with the pick.
    await offered.getByRole('button', { name: 'Hello, world.' }).click();
    await offered.waitFor({ state: 'detached' });
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Hello, world.');
    // Of tags there can be more, so the others stay.
    await page.getByRole('button', { name: 'Suggest tags with AI' }).click();
    const tags = page.getByRole('group', { name: 'Suggestions' });
    await tags.getByRole('button', { name: 'Second one' }).click();
    await tags.getByRole('button', { name: 'Second one' }).waitFor({ state: 'detached' });
    assert.equal(await tags.getByRole('button', { name: 'Third one' }).count(), 1);
    await tags.getByRole('button', { name: 'Close the suggestions' }).click();
    await tags.waitFor({ state: 'detached' });
    // The chat reads the page as it is in the editor, not as it is on disk.
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill(`read:${LOAF}`);
    await chat.getByRole('button', { name: 'Send' }).click();
    await chat.getByText(/\[read: ---[\s\S]*title: "?Hello, world\."?/).waitFor();
    // What can be chosen and the button are on one line in the box, also in a narrow panel.
    assert.equal(await chat.getByLabel('Message').getAttribute('placeholder'), 'Ask Test tool for a change…');
    for (const width of [1360, 940, 390]) {
      await page.setViewportSize({ width, height: 860 });
      const [box, ...line] = await Promise.all([chat.locator('.chat-box'), ...['Model', 'Thinking', 'Mode'].map((l) => chat.getByLabel(l, { exact: true })), chat.getByRole('button', { name: 'Send' })].map((l) => l.boundingBox()));
      const button = line.at(-1);
      const seen = `${width}: ${JSON.stringify({ box, line })}`;
      assert.ok(line.every((l, i) => l.width > 30 && Math.abs(l.y + l.height / 2 - button.y - button.height / 2) < 2 && (i === 0 || line[i - 1].x + line[i - 1].width <= l.x)), seen);
      assert.ok(box.x + box.width <= width && Math.abs(box.x + box.width - button.x - button.width - 7) < 2 && button.y + button.height < box.y + box.height, seen);
      await chat.locator('.chat-ask').screenshot({ path: `${OUT}local-chat-row-${width}.png` });
    }
    await page.setViewportSize({ width: 1360, height: 860 });
    // A change comes back as a proposal: the file is not touched, the editor only when taken.
    const before = read(t, LOAF);
    await chat.getByLabel('Message').fill(`write:${LOAF}`);
    await chat.getByRole('button', { name: 'Send' }).click();
    const card = chat.getByRole('group', { name: `Change to ${LOAF}` });
    await card.getByText('new text').first().waitFor();
    await page.screenshot({ path: `${OUT}local-chat.png` });
    assert.equal(read(t, LOAF), before);
    await card.getByRole('button', { name: 'Use this' }).click();
    await page.locator('.cm-content').getByText('new text').waitFor();
    assert.equal(read(t, LOAF), before, 'still only in the editor');
    // The conversation stays where it is, to go on with.
    await card.getByText('In the page now.').waitFor();
    // The message box stays in view however long the conversation gets; the page stays put.
    const ask = await chat.getByLabel('Message').boundingBox();
    const tabs = await page.getByRole('group', { name: 'Side' }).boundingBox();
    assert.ok(ask.y + ask.height < 860 && tabs.y < 260, JSON.stringify({ ask, tabs }));
    assert.ok(await chat.getByRole('log').evaluate((e) => e.scrollHeight > e.clientHeight && e.scrollTop > 0), 'the conversation scrolls by itself');
    await page.screenshot({ path: `${OUT}local-chat-long.png` });
    // At the very end of a long page the tabs are still there.
    await page.setViewportSize({ width: 1360, height: 500 });
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => scrollY > 50 && innerHeight + scrollY >= document.documentElement.scrollHeight - 1);
    const [head, end] = [await page.locator('.editor-head').boundingBox(), await page.getByRole('group', { name: 'Side' }).boundingBox()];
    assert.ok(end.y >= head.y + head.height - 1, JSON.stringify({ head, end }));
    await page.screenshot({ path: `${OUT}local-chat-end.png` });
    await page.setViewportSize({ width: 1360, height: 860 });
    // What the tool wants to run is asked first.
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    await chat.getByLabel('Message').fill('permission');
    await chat.getByRole('button', { name: 'Send' }).click();
    await chat.getByRole('group', { name: 'Permission' }).getByRole('button', { name: 'Reject' }).click();
    await chat.getByText('[permission: no]').waitFor();
  },

  async 'ai: an answer in the chat is shown without its Markdown'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    const asked = [];
    page.on('request', (r) => r.url().includes('example.com') && asked.push(r.url()));
    await chat.getByLabel('Message').fill('Some **markdown** as I type it: markdown');
    await chat.getByRole('button', { name: 'Send' }).click();
    const answer = chat.locator('.chat-tool-text');
    await answer.getByText('Second line').waitFor();
    await chat.getByRole('button', { name: 'Send' }).waitFor();
    assert.equal(await answer.count(), 1);
    assert.deepEqual(await answer.locator('strong').allInnerTexts(), ['Sections to finish', 'The training canvas', 'On my phone']);
    assert.equal(await answer.locator('ol > li').count(), 2);
    assert.equal(await answer.locator('ul ul code').innerText(), 'tags');
    await answer.getByRole('heading', { name: 'Before you publish' }).waitFor();
    assert.equal(await answer.getByRole('cell').count(), 3);
    const text = await answer.innerText();
    assert.ok(!/\*\*|```|\]\(/.test(text), text);
    // What looks like HTML is not lost, and a new line stays one.
    assert.match(text, /A <Picture> of it/);
    assert.match(text, /First line\nSecond line/);
    // A link opens in the browser. One to a file of the site is only words, and a picture is not loaded.
    assert.deepEqual(await answer.getByRole('link').evaluateAll((all) => all.map((a) => `${a.textContent} ${a.href} ${a.target}`)), ['December post https://example.com/december _blank', 'Chart https://example.com/chart.png _blank']);
    assert.deepEqual(asked, []);
    // What I typed is as I typed it.
    assert.match(await chat.locator('.chat-me').innerText(), /Some \*\*markdown\*\*/);
    // Nothing is wider than the panel: code and tables scroll by themselves.
    assert.ok(await chat.getByRole('log').evaluate((e) => e.scrollWidth <= e.clientWidth), 'it fits');
    await chat.getByRole('log').evaluate((e) => (e.scrollTop = 0));
    await page.screenshot({ path: `${OUT}local-chat-markdown.png` });
    await chat.getByRole('log').evaluate((e) => (e.scrollTop = e.scrollHeight));
    await page.screenshot({ path: `${OUT}local-chat-markdown-end.png` });
  },

  async 'ai: words selected in the chat are quoted in the next message'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill('markdown');
    await chat.getByRole('button', { name: 'Send' }).click();
    const answer = chat.locator('.chat-tool-text');
    await answer.getByText('Second line').waitFor();
    await chat.getByRole('button', { name: 'Send' }).waitFor();
    const quote = chat.getByRole('button', { name: 'Quote', exact: true });
    const about = chat.getByRole('list', { name: 'About' });
    assert.equal(await quote.count(), 0);
    // With the mouse, over the whole line.
    const drag = async (words) => {
      await words.scrollIntoViewIfNeeded();
      const box = await words.boundingBox();
      await page.mouse.move(box.x + 1, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      assert.equal(await quote.count(), 0, 'not in the way of the selecting');
      await page.mouse.move(box.x + box.width + 3, box.y + box.height / 2);
      await page.mouse.up();
      return box;
    };
    const heading = answer.locator('strong', { hasText: 'Sections to finish' });
    const words = await drag(heading);
    await quote.waitFor();
    const at = await quote.boundingBox();
    assert.ok(at.y + at.height <= words.y + 1 || at.y >= words.y + words.height - 1, JSON.stringify({ at, words }));
    await page.screenshot({ path: `${OUT}local-chat-quote.png` });
    await quote.click();
    await about.getByText('Sections to finish').waitFor();
    assert.equal(await quote.count(), 0);
    assert.equal(await chat.getByLabel('Message').evaluate((e) => e === document.activeElement), true);
    // A second one, from the menu of a right-click. The same one twice is once.
    await drag(answer.getByRole('heading', { name: 'Before you publish' }));
    await quote.waitFor();
    const labels = await answer.getByRole('heading', { name: 'Before you publish' }).evaluate((e) => {
      e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      const found = window.frontMatterMenu.labels();
      window.frontMatterMenu.run(found.indexOf('Quote in my message'));
      return found;
    });
    assert.deepEqual(labels, ['Quote in my message']);
    await about.getByRole('listitem').nth(1).waitFor();
    await drag(heading);
    await quote.click();
    assert.equal(await about.getByRole('listitem').count(), 2);
    await page.screenshot({ path: `${OUT}local-chat-quoted.png` });
    await about.getByRole('button', { name: 'Leave this out' }).nth(1).click();
    // A click somewhere else takes the button away, and words outside the chat have none.
    await drag(heading);
    await quote.waitFor();
    await chat.getByLabel('Message').click();
    await quote.waitFor({ state: 'detached' });
    await page.locator('.cm-content').getByText('Mix flour').dblclick();
    assert.equal(await quote.count(), 0);
    const sent = page.waitForRequest((r) => r.method() === 'POST' && (r.postData() ?? '').includes('What about this'));
    await chat.getByLabel('Message').fill('What about this?');
    await chat.getByRole('button', { name: 'Send' }).click();
    const text = (await sent).postData();
    assert.ok(text.includes(JSON.stringify('My message is about this part of our conversation:\n\n<part>\nSections to finish\n</part>\n\nWhat about this?').slice(1, -1)), text.slice(0, 900));
    assert.equal(await about.count(), 0);
    assert.equal(await chat.locator('.chat-me blockquote').innerText(), 'Sections to finish');
  },

  async 'ai: a chat from before is opened again, and goes on'(t) {
    const { page } = t;
    const assistant = async () => {
      await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
      await chat.waitFor();
    };
    const chat = page.getByRole('group', { name: 'Chat', exact: true });
    const list = page.getByRole('group', { name: 'Earlier chats' });
    const say = async (words, answer) => {
      await chat.getByLabel('Message').fill(words);
      await chat.getByRole('button', { name: 'Send', exact: true }).click();
      await chat.locator('.chat-tool-text').filter({ hasText: answer }).last().waitFor();
      await chat.getByRole('button', { name: 'Send', exact: true }).waitFor();
    };
    const earlier = chat.getByRole('button', { name: 'Earlier chats' });
    await openLoaf(t);
    await assistant();
    assert.equal(await chat.getByRole('button', { name: 'New chat' }).isDisabled(), true);
    await earlier.click();
    await list.getByText('No chats yet.').waitFor();
    await list.getByRole('button', { name: 'Back' }).click();
    // The ring around a button with the focus is not cut off at the side of the panel.
    const room = await earlier.evaluate((e) => e.getBoundingClientRect().left - e.closest('.side-body').getBoundingClientRect().left);
    assert.ok(room >= 4, `${room}`);
    await earlier.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await page.screenshot({ path: `${OUT}local-chat-head.png` });
    await say(`Make the crust better write:${LOAF}`, 'written');
    await chat.getByRole('button', { name: 'New chat' }).click();
    assert.equal(await chat.locator('.chat-me').count(), 0);
    await say('Another question', 'Hello');
    // The app is started again: nothing is left in the window.
    await page.reload();
    await assistant();
    assert.equal(await chat.locator('.chat-me').count(), 0);
    await earlier.click();
    const items = list.getByRole('region', { name: 'This page' }).getByRole('listitem');
    await items.nth(1).waitFor();
    assert.match(await items.nth(0).innerText(), /Another question\s+just now · Test tool/);
    assert.match(await items.nth(1).innerText(), /Make the crust better/);
    await page.screenshot({ path: `${OUT}local-chat-earlier.png` });
    await items.nth(1).getByRole('button').first().click();
    await chat.locator('.chat-me').getByText('Make the crust better').waitFor();
    await page.screenshot({ path: `${OUT}local-chat-again.png` });
    // The tool can not load a conversation, so it gets to read it, and the same chat grows.
    const sent = page.waitForResponse((r) => r.url().endsWith('/api/ai/chat/open'));
    await say('And now, as you said earlier', '[earlier: Me: Make the crust better');
    assert.equal((await sent).status(), 200);
    assert.equal(await chat.locator('.chat-me').count(), 2);
    // A change it proposed before can still be used.
    await chat.getByRole('button', { name: 'Use this' }).first().click();
    await chat.getByText('In the page now. Save to keep it.').waitFor();
    await earlier.click();
    assert.match(await items.nth(0).innerText(), /Make the crust better[^]*Open now/);
    assert.equal(await items.count(), 2);
    // Delete the other one, and then the one that is open.
    for (const title of ['Another question', 'Make the crust better']) {
      await list.getByRole('button', { name: `Delete “${title}` }).click();
      const ask = page.getByRole('dialog', { name: 'Delete this chat?' });
      await ask.getByRole('button', { name: 'Delete' }).click();
      await ask.waitFor({ state: 'detached' });
      await list.getByText(title).waitFor({ state: 'detached' });
    }
    await list.getByText('No chats yet.').waitFor();
    await list.getByRole('button', { name: 'Back' }).click();
    assert.equal(await chat.locator('.chat-me').count(), 0);
  },

  async 'ai: Claude Code, through its own command line'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'AI assistant');
    await page.getByRole('radio', { name: /Claude Code/ }).check();
    await tab(t, 'Pages');
    await openLoaf(t);
    const before = read(t, LOAF);
    const title = page.locator('.field', { has: page.getByLabel('Title *') });
    await title.getByRole('button', { name: 'Suggest titles with AI' }).click();
    await title.getByRole('group', { name: 'Suggestions' }).getByRole('button', { name: 'Not saved yet' }).click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill(`edit ${LOAF}: Not saved yet => Better title`);
    await chat.getByRole('button', { name: 'Send' }).click();
    const card = chat.getByRole('group', { name: `Change to ${LOAF}` });
    await card.getByRole('button', { name: 'Use this' }).click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Details' }).click();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Better title');
    assert.equal(read(t, LOAF), before, 'nothing is written to disk');
    // After the app was closed, Claude Code goes on with the same conversation.
    await page.reload();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    await chat.getByRole('button', { name: 'Earlier chats' }).click();
    await page.getByRole('region', { name: 'This page' }).getByRole('button', { name: /^edit / }).click();
    await chat.getByLabel('Message').fill('count');
    await chat.getByRole('button', { name: 'Send', exact: true }).click();
    await chat.getByText('message 2').waitFor();
  },

  async 'get latest: brings changes in, and leaves mine alone and unsent'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const latest = page.getByRole('button', { name: /^Get latest/ });
    await latest.click();
    await page.getByRole('status').filter({ hasText: 'You have the latest.' }).waitFor();
    // Mine: one page saved, one edited but not saved.
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Saved here');
    await save(t);
    const mine = read(t, LOAF);
    await page.getByLabel('Title *').fill('Still typing');
    elsewhere(remote, (copy) => writeFileSync(join(copy, 'content/journal/from-afar.md'), '---\ntitle: From afar\ndate: 2026-12-01\n---\n\nHello.\n'));
    const published = git(remote, 'rev-parse', 'main').trim();
    await latest.click();
    await page.getByRole('status').filter({ hasText: 'Got the latest: 1 file updated.' }).waitFor();
    assert.equal(git(t.folder, 'rev-parse', 'HEAD').trim(), published, 'no version was made of my change');
    assert.equal(git(remote, 'rev-parse', 'main').trim(), published, 'and nothing was sent');
    assert.equal(read(t, LOAF), mine);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${LOAF}`);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Still typing');
    // The same page changed elsewhere: nothing at all is brought in, and it says which.
    elsewhere(remote, (copy) => {
      writeFileSync(join(copy, LOAF), readFileSync(join(copy, LOAF), 'utf8').replace(/^title: .*$/m, 'title: Theirs'));
      writeFileSync(join(copy, 'content/journal/second.md'), '---\ntitle: Second\n---\n');
    });
    await latest.click();
    await page.getByRole('alert').filter({ hasText: LOAF }).waitFor();
    await page.screenshot({ path: `${OUT}local-latest-clash.png` });
    assert.equal(git(t.folder, 'rev-parse', 'HEAD').trim(), published);
    assert.equal(read(t, LOAF), mine);
    assert.ok(!existsSync(join(t.folder, 'content/journal/second.md')));
    assert.equal(git(t.folder, 'stash', 'list').trim(), '');
  },

  async 'get latest: content in a submodule'(t) {
    const { page } = t;
    const [content, site] = [join(t.folder, '..', 'content.git'), join(t.folder, '..', 'site.git')];
    elsewhere(content, (copy) => writeFileSync(join(copy, 'journal/from-afar.md'), '---\ntitle: From afar\ndate: 2026-12-01\n---\n\nHello.\n'));
    // As when someone publishes from this app: the site points at the new content too.
    const tip = git(content, 'rev-parse', 'main').trim();
    elsewhere(site, (copy) => (git(copy, 'update-index', '--cacheinfo', `160000,${tip},content`), writeFileSync(join(copy, 'data/note.json'), '{}')));
    writeFileSync(join(t.folder, 'content/journal/mine.md'), '---\ntitle: Mine\n---\n');
    await page.getByRole('button', { name: /^Get latest/ }).click();
    await page.getByRole('status').filter({ hasText: 'Got the latest: 2 files updated.' }).waitFor();
    await page.getByRole('button', { name: /From afar/ }).waitFor();
    assert.equal(git(join(t.folder, 'content'), 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main');
    assert.equal(git(join(t.folder, 'content'), 'rev-parse', 'HEAD').trim(), tip);
    assert.equal(git(join(t.folder, 'content'), 'status', '--porcelain').trim(), '?? journal/mine.md');
    assert.equal(git(t.folder, 'rev-parse', 'HEAD').trim(), git(site, 'rev-parse', 'main').trim());
  },

  async 'get latest: with a version of my own that was not sent yet'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    writeFileSync(join(t.folder, 'content/journal/mine.md'), '---\ntitle: Mine\n---\n');
    git(t.folder, 'add', '-A');
    git(t.folder, 'commit', '-q', '-m', 'Mine');
    writeFileSync(join(t.folder, LOAF), `${read(t, LOAF)}\nMore.\n`);
    const loaf = read(t, LOAF);
    elsewhere(remote, (copy) => writeFileSync(join(copy, 'content/journal/from-afar.md'), '---\ntitle: From afar\n---\n'));
    await page.getByRole('button', { name: /^Get latest/ }).click();
    await page.getByRole('status').filter({ hasText: 'Got the latest: 1 file updated.' }).waitFor();
    assert.deepEqual(git(t.folder, 'log', '-2', '--format=%s').trim().split('\n'), ['Mine', 'From someone else']);
    assert.equal(read(t, LOAF), loaf);
    assert.equal(git(t.folder, 'stash', 'list').trim(), '');
  },

  async 'layout: the panel next to the text closes and opens'(t) {
    const { page } = t;
    await openLoaf(t);
    const panel = page.locator('.tab-page:not([hidden]) .panes > .fields');
    const toggle = page.getByRole('button', { name: 'Details panel' });
    const wide = () => page.locator('.tab-page:not([hidden]) .panes > .sheet').evaluate((e) => e.getBoundingClientRect().width);
    const at = () => toggle.evaluate((e) => Math.round(e.getBoundingClientRect().right));
    /** How far the line under the toolbar is from what is on its right: the bar, or the end of the window. */
    const gap = () => page.evaluate(() => {
      const tab = document.querySelector('.tab-page:not([hidden])');
      const divider = tab.querySelector('.divider');
      const end = divider.checkVisibility() ? divider.getBoundingClientRect().left + 13 : tab.querySelector('.editor').getBoundingClientRect().right;
      return Math.abs(end - tab.querySelector('.markdown-head').getBoundingClientRect().right);
    });
    const [before, place] = [await wide(), await at()];
    await panel.waitFor();
    assert.ok(await gap() < 1);
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await gap() < 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize(size);
    await toggle.click();
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(await wide() > before + 250);
    assert.equal(await at(), place);
    assert.ok(await gap() < 1);
    await page.screenshot({ path: `${OUT}local-panel-closed.png` });
    // A view with a preview has its panel, and after it this one is still closed.
    await view(t, 'With preview');
    await panel.waitFor();
    assert.equal(await toggle.count(), 0);
    await view(t, 'Write');
    await panel.waitFor({ state: 'hidden' });
    // Also after a restart.
    await page.reload();
    await toggle.waitFor({ timeout: 20000 });
    assert.equal(await panel.isVisible(), false);
    // With the keyboard, while writing: the cursor stays in the text.
    const keys = await page.evaluate(() => /Mac/.test(navigator.platform)) ? 'Alt+Meta+KeyB' : 'Control+Alt+KeyB';
    await page.locator('.tab-page:not([hidden]) .writing .cm-content').click();
    await page.keyboard.press(keys);
    await panel.waitFor();
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('.cm-content')), true);
    await page.screenshot({ path: `${OUT}local-panel-open.png` });
    // From a field, the cursor would be lost.
    await panel.locator('.side-body:not([hidden]) :is(input, textarea)').first().focus();
    await page.keyboard.press(keys);
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await toggle.evaluate((e) => e === document.activeElement), true);
    // An undo of a change in a field shows that field.
    await page.keyboard.press(keys);
    const field = panel.locator('[data-field="description"] :is(input, textarea)').first();
    const was = await field.inputValue();
    await field.fill('Something else');
    await toggle.click();
    await panel.waitFor({ state: 'hidden' });
    await page.keyboard.press('ControlOrMeta+z');
    await panel.waitFor();
    assert.equal(await field.inputValue(), was);
  },

  async 'layout: my widths are kept, also after a restart'(t) {
    const { page } = t;
    await page.setViewportSize({ width: 1900, height: 860 });
    await openLoaf(t);
    const width = (selector) => page.locator(selector).evaluate((e) => Math.round(e.getBoundingClientRect().width));
    const drag = async (by) => {
      const bar = await page.getByRole('separator', { name: 'Width of the panel' }).boundingBox();
      const [x, y] = [bar.x + bar.width / 2, bar.y + 100];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + by / 2, y, { steps: 4 });
      await page.mouse.move(x + by, y, { steps: 4 });
      await page.mouse.up();
    };
    const near = (a, b) => assert.ok(Math.abs(a - b) <= 2, `${a} is not ${b}`);
    near(await width('.panes > .fields'), 340);
    // The text has a width that is easy to read, until someone wants all of it.
    near(await width('.writing'), 760);
    await more(t, 'Use the full width');
    assert.ok((await width('.writing')) > 1100);
    // Going to another tab moves nothing: not the panel, and not the text next to it.
    const side = page.getByRole('group', { name: 'Side' });
    const same = async () => {
      const at = () => page.locator('.panes').evaluate((e) => [...e.children].map((c) => { const { left, top, width: w } = c.getBoundingClientRect(); return [left, top, w]; }));
      const before = await at();
      await side.getByRole('button', { name: /^Check/ }).click();
      assert.deepEqual(await at(), before);
      await side.getByRole('button', { name: 'Details' }).click();
      assert.deepEqual(await at(), before);
    };
    await same();
    await drag(-560);
    near(await width('.panes > .fields'), 900);
    await same();
    await page.screenshot({ path: `${OUT}local-layout.png` });
    // Neither side can be pushed away.
    await drag(-3000);
    assert.ok((await width('.panes > .sheet')) >= 358);
    await drag(3000);
    near(await width('.panes > .fields'), 300);
    await page.getByRole('separator').dblclick();
    near(await width('.panes > .fields'), 340);
    await drag(-40);
    await page.getByRole('separator').press('ArrowRight');
    near(await width('.panes > .fields'), 356);
    // An edit that is not saved survives a restart of the app, just as the widths.
    await page.getByLabel('Title *').fill('Not saved yet');
    await page.getByText('Saved on this device').waitFor();
    await page.goto('about:blank');
    await t.app.close();
    const again = await startLocalApp({ dataDir: t.dataDir, folder: t.folder });
    try {
      assert.equal(again.origin, t.app.origin);
      await page.goto(again.url);
      await page.getByRole('button', { name: 'Restore local edits' }).click();
      await page.getByLabel('Title *').waitFor();
      assert.equal(await page.getByLabel('Title *').inputValue(), 'Not saved yet');
      assert.ok((await width('.writing')) > 1000);
      near(await width('.panes > .fields'), 356);
      // Someone else has the port: the app still starts.
      const other = await startLocalApp({ dataDir: t.dataDir, folder: t.folder });
      assert.notEqual(other.origin, again.origin);
      await other.close();
    } finally {
      await page.goto('about:blank');
      await again.close();
    }
  },

  async 'views: focus, writing preview and site preview'(t) {
    const { page } = t;
    await openLoaf(t);
    const menu = page.locator('.page-more');
    const fields = page.getByLabel('Description *');
    const text = page.locator('.cm-content');
    const width = (selector) => page.locator(selector).evaluate((e) => Math.round(e.getBoundingClientRect().width));
    await menu.locator('summary').click();
    await page.screenshot({ path: `${OUT}local-view-menu.png` });
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate((e) => e.open), false);

    // The markdown, and how it reads, which follows while typing and scrolling.
    await append(t, `\n\n${Array.from({ length: 40 }, (_, i) => `## Part ${i + 1}\n\nSome text for part ${i + 1}.`).join('\n\n')}`);
    await view(t, 'With preview');
    const preview = page.getByRole('article', { name: 'Preview' });
    await preview.getByRole('heading', { name: 'Part 40' }).waitFor();
    assert.equal(await fields.isVisible(), false);
    assert.ok(Math.abs((await width('.panes > .sheet')) - (await width('.panes > .fields'))) <= 2);
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForFunction(() => document.querySelector('.fields > .preview').scrollTop === 0);
    await page.screenshot({ path: `${OUT}local-view-preview.png` });
    // The part at the top of the text is at the top of the preview too.
    await page.evaluate(() => scrollTo(0, 1500));
    await page.waitForFunction(() => document.querySelector('.fields > .preview').scrollTop > 100);
    await page.waitForTimeout(150);
    const parts = await page.evaluate(() => {
      const first = (list, top) => Number(/Part (\d+)/.exec(list.find((e) => /Part \d+/.test(e.textContent) && e.getBoundingClientRect().top >= top)?.textContent)?.[1]);
      const box = document.querySelector('.fields > .preview');
      return [first([...document.querySelectorAll('.cm-line')], document.querySelector('.markdown-head').getBoundingClientRect().bottom), first([...box.querySelectorAll('h2')], box.getBoundingClientRect().top)];
    });
    assert.ok(Math.abs(parts[0] - parts[1]) <= 1, `${parts}`);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => { const e = document.querySelector('.fields > .preview'); return e.scrollTop + e.clientHeight >= e.scrollHeight - 2; });
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' Brand new');
    await preview.getByText('Brand new').waitFor();
    // It has a width of its own.
    await page.getByRole('separator').press('ArrowRight');
    const own = await width('.panes > .fields');

    // Only the text. Escape goes back to the view of before.
    await view(t, 'Focus');
    assert.equal(await page.locator('.header').isVisible(), false);
    assert.equal(await page.locator('.panes > .fields').isVisible(), false);
    await page.screenshot({ path: `${OUT}local-view-focus.png` });
    // As on a typewriter: the line that is written stays in the middle, the rest fades.
    await page.getByRole('button', { name: 'Typewriter mode' }).click();
    const place = () => page.evaluate(() => { const e = document.querySelector('.cm-now').getBoundingClientRect(); return (e.top + e.bottom) / 2 / innerHeight; });
    await page.keyboard.press('ControlOrMeta+End');
    for (const line of ['\n\nOne more', '\n\nAnd another', '\n\nThe last']) {
      await page.keyboard.type(line);
      await page.waitForTimeout(100);
      const at = await place();
      assert.ok(at > 0.35 && at < 0.65, `the line is at ${at}`);
    }
    assert.deepEqual(await page.locator('.cm-now').allInnerTexts(), ['The last']);
    await page.waitForTimeout(250);
    assert.ok(Number(await page.locator('.cm-line').filter({ hasText: 'And another' }).evaluate((e) => getComputedStyle(e).opacity)) < 0.5);
    await page.screenshot({ path: `${OUT}local-view-typewriter.png` });
    await page.keyboard.press('ControlOrMeta+Home');
    await page.waitForTimeout(150);
    const first = await place();
    assert.ok(first > 0.3 && first < 0.65, `the first line is at ${first}`);
    await page.keyboard.press('Escape');
    await preview.waitFor();
    assert.equal(await page.locator('.cm-now').count(), 0);
    assert.equal(await page.locator('.header').isVisible(), true);
    assert.equal(await width('.panes > .fields'), own);

    // The site next to the text, from the folder: a change shows once it is saved. The view stays for the next page.
    await page.getByRole('group', { name: 'Preview' }).getByRole('button', { name: 'Your site' }).click();
    await page.getByRole('button', { name: 'Start the site' }).click();
    await page.frameLocator('iframe[title="Your site"]').getByText(/country loaf/i).first().waitFor({ timeout: 20000 });
    await page.getByText('Save to see your changes').waitFor();
    assert.ok((await width('.panes > .fields')) > (await width('.panes > .sheet')));
    await save(t);
    await page.frameLocator('iframe[title="Your site"]').getByText('Brand new').waitFor({ timeout: 10000 });
    assert.equal(await page.getByText('Save to see your changes').count(), 0);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `${OUT}local-view-site.png` });
    // As wide as a phone. The site is not loaded again, and it stays like that.
    const frame = page.locator('iframe[title="Your site"]');
    await page.frameLocator('iframe[title="Your site"]').locator('body').evaluate((e) => (e.dataset.same = 'yes'));
    await page.getByRole('button', { name: 'Phone width' }).click();
    assert.equal((await frame.boundingBox()).width, 390);
    assert.equal(await page.frameLocator('iframe[title="Your site"]').locator('body').evaluate((e) => `${innerWidth} ${e.dataset.same}`), '390 yes');
    await page.screenshot({ path: `${OUT}local-view-site-phone.png` });
    await page.reload();
    await frame.waitFor({ timeout: 20000 });
    assert.equal((await frame.boundingBox()).width, 390);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: /Keeping a starter alive/ }).first().click();
    await page.locator('iframe[title="Your site"]').waitFor();

    // With the keyboard, and back to how it was.
    const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
    await page.keyboard.press(mac ? 'Control+Meta+Digit2' : 'Alt+Digit2');
    await page.locator('.view-focus').waitFor();
    await page.keyboard.press(mac ? 'Control+Meta+Digit1' : 'Alt+Digit1');
    await fields.waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    // It comes back with the preview that was used last.
    await view(t, 'With preview');
    await page.getByRole('group', { name: 'Preview' }).getByRole('button', { name: 'How it reads' }).click();
    await preview.waitFor();
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
    await menu.locator('summary').click();
    const box = await menu.locator('div').first().boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
    await page.screenshot({ path: `${OUT}local-view-phone.png` });
  },

  async 'new page: is a file after Save'(t) {
    const { page } = t;
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Fresh soup');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await append(t, 'Lunch.');
    const path = new URL(page.url()).searchParams.get('file');
    assert.ok(!existsSync(join(t.folder, path)));
    await save(t);
    assert.match(read(t, path), /title: Fresh soup/);
    assert.match(read(t, path), /Lunch\./);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: /Fresh soup/ }).waitFor();
  },

  async 'image: pasted into the text, saved next to the others'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.evaluate(([b64]) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'crumb.png', { type: 'image/png' }));
      document.querySelector('.tab-page:not([hidden]) .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [PNG.toString('base64')]);
    await page.getByRole('button', { name: 'Plain image' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await save(t);
    const image = /!\[[^\]]*\]\(([^)]+crumb\.png)\)/.exec(read(t, LOAF))?.[1];
    assert.ok(image, 'the image is in the text');
    assert.deepEqual(readFileSync(join(t.folder, 'public', image)), PNG);
    await tab(t, 'Media').catch(() => page.getByRole('button', { name: 'Pages', exact: true }).click().then(() => tab(t, 'Media')));
    await page.getByPlaceholder('Search by name or folder').fill('crumb');
    await page.getByText('crumb.png').first().waitFor();
  },

  async 'usual: starts without Markdown marks, and remembers when someone wants them'(t) {
    const { page } = t;
    await openLoaf(t);
    const toggle = page.getByRole('button', { name: 'Markdown', exact: true });
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.ok(!(await page.locator('.cm-content').innerText()).includes('**two days**'));
    await page.screenshot({ path: `${OUT}local-usual.png` });
    await toggle.click();
    assert.ok((await page.locator('.cm-content').innerText()).includes('**two days**'));
    await page.reload();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  },

  async 'usual: an address is typed between its brackets, and hidden when it is done'(t) {
    const { page } = t;
    await openLoaf(t);
    const text = page.locator('.sheet .cm-content');
    const last = async () => (await page.evaluate(() => document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view.state.doc.toString())).split('\n').at(-1);
    const typed = async (before, back, inside) => {
      // Not with a click: in the middle of the text is an image, with a field in it.
      await text.focus();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(`\n${before}`);
      for (let i = 0; i < back; i++) {
        await page.keyboard.press('ArrowLeft');
      }
      await page.keyboard.type(inside);
      return last();
    };
    // The brackets first, then the address in them.
    assert.equal(await typed('[Seshboard]()', 1, 'https://example.com/a'), '[Seshboard](https://example.com/a)');
    assert.ok((await text.innerText()).includes('[Seshboard](https://example.com/a)'), 'it can be seen while it is typed');
    assert.equal(await page.getByRole('group', { name: 'Link', exact: true }).count(), 0);
    await page.screenshot({ path: `${OUT}local-usual-address.png` });
    await page.keyboard.press('Backspace');
    await page.keyboard.type('b');
    assert.equal(await last(), '[Seshboard](https://example.com/b)');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !document.querySelector('.tab-page:not([hidden]) .cm-content').innerText.includes('example.com/b'));
    await page.keyboard.type(' and more');
    assert.equal(await last(), '[Seshboard](https://example.com/b) and more');
    // From the front to the end it is a link at once.
    assert.equal(await typed('[Other](https://example.com/c)', 0, ' yes'), '[Other](https://example.com/c) yes');
    assert.ok(!(await text.innerText()).includes('example.com/c'));
    // The same for an image and a block of the site.
    assert.equal(await typed('![A loaf]()', 1, '/images/loaf.svg'), '![A loaf](/images/loaf.svg)');
    await page.keyboard.press('ArrowRight');
    await page.locator('.sheet .cm-card img[alt="A loaf"]').waitFor();
    assert.equal(await typed('{{<  >}}', 4, 'youtube abc'), '{{< youtube abc >}}');
    await page.keyboard.press('End');
    await page.locator('.cm-card', { hasText: 'youtube' }).waitFor();
  },

  async 'usual: Enter at a link or in bold keeps it whole, also in a list'(t) {
    const { page } = t;
    await openLoaf(t);
    /** Press the keys with the cursor at the bar, and give what is in the text then. */
    const press = async (given, ...keys) => {
      await page.evaluate((text) => {
        const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text.replace('|', '') }, selection: { anchor: text.indexOf('|') } });
        view.focus();
      }, given);
      for (const key of keys) {
        await page.keyboard.press(key);
      }
      return page.evaluate(() => {
        const { state } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view;
        const { head } = state.selection.main;
        return `${state.sliceDoc(0, head)}|${state.sliceDoc(head)}`;
      });
    };
    const LINK = '[Garmin key](https://example.com/a)';
    const wrong = [];
    for (const [given, wanted, ...keys] of [
      ['[Garmin key|](https://example.com/a)', `${LINK}\n\n|`],
      [`${LINK}|`, `${LINK}\n\n|`],
      ['[Garmin key|](https://example.com/a) and more', `${LINK}\n\n| and more`],
      ['- [Garmin key|](https://example.com/a)', `- ${LINK}\n- |`],
      ['- One\n- [Garmin| key](https://example.com/a)', `- One\n- ${LINK}\n- |`],
      ['1. [Garmin key|](https://example.com/a)', `1. ${LINK}\n2. |`],
      ['> [Garmin key|](https://example.com/a)', `> ${LINK}\n> |`],
      ['- [Garmin key|](https://example.com/a)\n- Two', `- ${LINK}\n- |\n- Two`],
      ['- **[Garmin key|](https://example.com/a)**', `- **${LINK}**\n- |`],
      ['- **bold|**', '- **bold**\n- |'],
      ['- **bo|ld**', '- **bo**\n- |**ld**'],
      ['- |[Garmin key](https://example.com/a)', `-\n- |${LINK}`],
      // Still in the address.
      ['[Garmin key](https://example.com/a|)', `${LINK}\n\n|`],
      ['- [Garmin key](https://example.com/a|)', `- ${LINK}\n- |`],
      ['[Garmin key|](https://example.com/a)', `${LINK}  \n|`, 'Shift+Enter'],
      ['- [Garmin key|](https://example.com/a)', `- ${LINK}`.concat('  \n|'), 'Shift+Enter'],
    ]) {
      const got = await press(given, ...(keys.length ? keys : ['Enter']));
      if (got !== wanted) {
        wrong.push([given, got, wanted]);
      }
    }
    assert.deepEqual(wrong, []);
  },

  async 'usual: Tab and Shift+Tab change the level in a list'(t) {
    const { page } = t;
    await openLoaf(t);
    const text = () => page.evaluate(() => document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view.state.doc.toString());
    await page.evaluate(() => {
      const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '- One' }, selection: { anchor: 5 } });
      view.focus();
    });
    // The first item has nothing to go under, and the cursor stays in the text.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Two');
    assert.equal(await text(), '- One\n  - Two');
    assert.equal(await page.locator('.tab-page:not([hidden]) .cm-item-2').count(), 1);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('Three');
    assert.equal(await text(), '- One\n  - Two\n- Three');
    // Escape and then Tab leaves the text.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    assert.equal(await text(), '- One\n  - Two\n- Three');
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')), false);
  },

  async 'paste: text with its looks, links and videos'(t) {
    const { page } = t;
    await openLoaf(t);
    const kept = () => page.evaluate(() => document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view.state.doc.toString());
    /** Start with this text, with the part between the bars selected, and paste. */
    const paste = async (before, data, keys) => {
      await page.evaluate((given) => {
        const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
        const [a, b] = [given.indexOf('|'), given.lastIndexOf('|')];
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: given.replaceAll('¦', '') .split('|').join('') }, selection: { anchor: a, head: a === b ? a : b - 1 } });
        view.focus();
      }, before);
      await page.evaluate(([given, shift]) => {
        const el = document.querySelector('.tab-page:not([hidden]) .cm-content');
        const transfer = new DataTransfer();
        Object.entries(given).forEach(([type, text]) => transfer.setData(type, text));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: shift ? 'V' : 'v', metaKey: true, shiftKey: !!shift, bubbles: true }));
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
      }, [data, keys]);
      return kept();
    };
    const html = (text, more = {}) => ({ 'text/plain': 'plain text', 'text/html': text, ...more });

    // Google Docs: all of it in a <b> that is not bold, and lists right inside lists.
    const docs = html(`<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1 dir="ltr"><span style="font-weight:400">Our bread</span></h1><p dir="ltr"><span style="font-weight:400">It is </span><span style="font-weight:700">very </span><span style="font-weight:700;font-style:italic">good</span><span style="font-weight:400">, see </span><a href="https://www.google.com/url?q=https://example.com/a&amp;sa=D"><span>this</span></a><span>.</span></p><ul><li dir="ltr"><p><span>One</span></p></li><ul><li><p><span>Inside</span></p></li></ul><li><p><span>Two</span></p></li></ul></b>`);
    assert.equal(await paste('|', docs), '## Our bread\n\nIt is **very** _**good**_, see [this](https://example.com/a).\n\n- One\n  - Inside\n- Two'.replace('_**good**_', '**_good_**'));
    // Word: lists are paragraphs, and it brings a picture of the text.
    const word = html(`<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p {margin:0}</style></head><body><!--StartFragment--><p class=MsoNormal>Dear <b>baker</b>,<o:p></o:p></p><p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp; </span></span><![endif]>Flour</p><p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>2.<span>&nbsp; </span></span><![endif]>Water</p><table><tr><td><p>Bread</p></td><td><p>Time</p></td></tr><tr><td><p>Rye</p></td><td><p>1|2 days</p></td></tr></table><!--EndFragment--></body></html>`);
    assert.equal(await paste('Above\n\n|', word), 'Above\n\nDear **baker**,\n\n1. Flour\n1. Water\n\n| Bread | Time |\n| --- | --- |\n| Rye | 1\\|2 days |');
    // In the middle of a line, what is one line stays in it. Text that looks like Markdown is not.
    assert.equal(await paste('Some | here', html('a <em>nice</em> 2*3 &lt;b&gt; word')), 'Some a _nice_ 2\\*3 \\<b> word here');
    assert.equal(await paste('- |', html('<ul><li>a</li><li>b</li></ul>')), '- a\n- b');
    // Nothing to keep, or meant as it is.
    assert.equal(await paste('|', html('<span style="color:red">plain text</span>')), 'plain text');
    assert.equal(await paste('|', html('<div><b>x</b></div>', { 'vscode-editor-data': '{}' })), 'plain text');
    assert.equal(await paste('|', html('<b>x</b>'), true), 'plain text');
    assert.equal(await paste('```\n|\n```', html('<b>x</b>')), '```\nplain text\n```');
    // Nothing of a script comes along, and no address that runs one.
    assert.equal(await paste('|', html('<p>a <a href="javascript:alert(1)">b</a></p><script>alert(1)</script><p>c</p>')), 'a b\n\nc');

    // An address on words makes a link of them.
    assert.equal(await paste('Read |this| now', { 'text/plain': 'https://example.com/a_(b)' }), 'Read [this](https://example.com/a_%28b%29) now');
    assert.equal(await paste('See |', { 'text/plain': 'https://youtu.be/dQw4w9WgXcQ' }), 'See https://youtu.be/dQw4w9WgXcQ');
    // A video on a line of its own is a player, unless it is pasted as text.
    assert.match(await paste('Look:\n\n|\n\nNice.', { 'text/plain': 'https://youtu.be/dQw4w9WgXcQ?t=10' }), /^Look:\n\n<iframe [^\n]*embed\/dQw4w9WgXcQ\?start=10"[^\n]*<\/iframe>\n\nNice\.$/);
    assert.equal(await paste('|', { 'text/plain': 'https://youtu.be/dQw4w9WgXcQ' }, true), 'https://youtu.be/dQw4w9WgXcQ');
  },

  async 'images: made smaller and WebP when they are added'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Images');
    await page.getByLabel('Not wider than, in pixels').fill('600');
    await page.getByLabel('Save it as WebP').click();
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: /^Save/ }).click();
    await page.getByText(/^Saved.*\.$/).first().waitFor();
    assert.deepEqual(parseJsonc(read(t, 'frontmatter.json'), [], { allowTrailingComma: true })['frontMatter.media.optimize'], { maxWidth: 600, format: 'webp' });
    await page.screenshot({ path: `${OUT}local-image-rules.png`, fullPage: true });
    await tab(t, 'Media');
    const big = Buffer.from(await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 });
      const context = canvas.getContext('2d');
      for (let i = 0; i < 400; i++) {
        context.fillStyle = `hsl(${i * 7} 70% 50%)`;
        context.fillRect((i * 97) % 1200, (i * 61) % 800, 90, 70);
      }
      return canvas.toDataURL('image/png').split(',')[1];
    }), 'base64');
    await page.locator('input[type="file"]').setInputFiles([{ name: 'Big one.png', mimeType: 'image/png', buffer: big }]);
    await page.getByText(/Added .*\.webp, made smaller: from/).waitFor();
    const { execFileSync: run } = await import('node:child_process');
    const file = run('find', [join(t.folder, 'public'), '-name', '*.webp'], { encoding: 'utf8' }).trim();
    const bytes = readFileSync(file);
    assert.equal(bytes.toString('latin1', 8, 12), 'WEBP');
    assert.ok(bytes.length < big.length);
    // Its header says the size, less one.
    assert.equal(bytes.toString('latin1', 12, 16), 'VP8X');
    assert.deepEqual([bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1], [600, 400]);
  },

  async 'media: opens where it was left, and goes to the start with one click'(t) {
    const { page } = t;
    const crumbs = page.getByRole('navigation', { name: 'Folder' });
    const here = async (name) => assert.equal((await crumbs.locator('[aria-current]').innerText()).trim(), name);
    await tab(t, 'Media');
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    await page.getByLabel('Search media').fill('loaf');
    // To a page, and back.
    await tab(t, 'Pages');
    await openLoaf(t);
    await tab(t, 'Media');
    await page.getByRole('button', { name: 'loaf.svg' }).waitFor();
    await here('images');
    assert.equal(await page.getByLabel('Search media').inputValue(), 'loaf');
    // One click to the start, without the search.
    await crumbs.getByRole('button').first().click();
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).waitFor();
    await here('public');
    assert.equal(await page.getByLabel('Search media').inputValue(), '');
    // The same with Media in the sidebar, when it is open already.
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    await here('images');
    await page.screenshot({ path: `${OUT}local-media-home.png` });
    await tab(t, 'Media');
    await page.getByRole('list', { name: 'Folders' }).waitFor();
    await here('public');
    // Also after the app was closed. A folder that is gone is not opened.
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^videos/ }).click();
    await here('videos');
    await tab(t, 'Pages');
    await page.reload();
    await tab(t, 'Media');
    await page.getByRole('button', { name: 'oven.mp4' }).waitFor();
    await here('videos');
    await tab(t, 'Pages');
    rmSync(join(t.folder, 'public/videos'), { recursive: true });
    await page.reload();
    await page.locator('.pages li').first().waitFor();
    await tab(t, 'Media');
    await page.getByRole('list', { name: 'Folders' }).or(page.getByRole('button', { name: 'loaf.svg' })).first().waitFor();
    assert.equal(await crumbs.getByText('videos').count(), 0);
  },

  async 'media: sorted by when it changed, and as someone chooses'(t) {
    const { page } = t;
    const day = (n) => new Date(Date.UTC(2026, 0, n));
    for (const [name, n] of [['loaf.svg', 3], ['starter.svg', 1], ['morning.svg', 2]]) {
      utimesSync(join(t.folder, 'public/images', name), day(n), day(n));
    }
    await page.reload();
    await tab(t, 'Media');
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    const names = async () => (await page.locator('.grid.large .tile > button:first-child').allInnerTexts()).map((s) => s.trim());
    const order = page.getByLabel('Sort');
    await order.waitFor();
    assert.equal(await order.inputValue(), 'modified');
    assert.deepEqual(await names(), ['loaf.svg', 'morning.svg', 'starter.svg']);
    // What is added now is the first.
    await page.locator('input[type=file]').setInputFiles({ name: 'crust.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOsr6//DwAGgAKA0J3VgwAAAABJRU5ErkJggg==', 'base64') });
    await page.getByRole('button', { name: 'crust.png' }).waitFor();
    assert.deepEqual(await names(), ['crust.png', 'loaf.svg', 'morning.svg', 'starter.svg']);
    await page.screenshot({ path: `${OUT}local-media-sort.png` });
    await order.selectOption('Name, Z to A');
    assert.deepEqual(await names(), ['starter.svg', 'morning.svg', 'loaf.svg', 'crust.png']);
    // It is kept.
    await page.reload();
    await order.waitFor();
    assert.equal(await order.inputValue(), 'name-down');
  },

  async 'images: chosen from the folders, or dropped in, named, described and run through a script first'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\n\n');
    const window = page.getByRole('dialog', { name: 'Choose an image or another file' });
    const open = () => page.getByRole('button', { name: 'Insert image' }).click();
    const crumbs = window.getByRole('navigation', { name: 'Folder' });
    await open();
    await window.getByRole('list', { name: 'Folders' }).waitFor();
    await page.screenshot({ path: `${OUT}local-picker-start.png` });
    await window.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    await window.getByRole('button', { name: 'loaf.svg' }).waitFor();
    // Dropped in the folder that is open.
    const png = (await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 80, height: 60 });
      c.getContext('2d').fillRect(0, 0, 80, 60);
      return c.toDataURL('image/png').split(',')[1];
    }));
    await window.locator('.list').evaluate((el, b64) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'IMG 0001.png', { type: 'image/png' }));
      for (const type of ['dragover', 'drop']) {
        el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
      }
    }, png);
    const side = window.getByRole('complementary');
    await side.getByRole('heading', { name: 'IMG-0001.png' }).waitFor();
    // Another name first, then its details, and a script of the site.
    await side.getByRole('button', { name: 'Rename' }).click();
    const rename = page.getByRole('dialog', { name: /^Rename/ });
    await rename.getByLabel('Name').fill('our-oven');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await side.getByRole('heading', { name: 'our-oven.png' }).waitFor();
    await side.getByRole('button', { name: 'Copy image' }).click();
    await window.getByRole('button', { name: 'our-oven-copy.png' }).waitFor();
    assert.ok(existsSync(join(t.folder, 'public/images/our-oven-copy.png')));
    const script = page.getByRole('dialog', { name: 'Copy image' });
    await script.getByRole('button', { name: 'Keep' }).click();
    await script.waitFor({ state: 'detached' });
    await side.getByLabel('What is in the picture?').fill('The oven in the morning');
    await page.screenshot({ path: `${OUT}local-picker.png` });
    // The main button does not cover the field, and it all fits in a small window.
    const [field, main] = [await side.getByLabel('What is in the picture?').boundingBox(), await side.getByRole('button', { name: 'Use this image' }).boundingBox()];
    assert.ok(field.y >= main.y + main.height || field.y + field.height <= main.y, 'the field can be seen');
    await page.setViewportSize({ width: 800, height: 700 });
    await page.screenshot({ path: `${OUT}local-picker-small.png` });
    assert.ok(await window.evaluate((d) => d.scrollWidth <= d.clientWidth), 'it fits');
    await page.setViewportSize({ width: 1360, height: 860 });
    // The details are saved with it, and are in the page.
    await side.getByRole('button', { name: 'Use this image' }).click();
    await window.waitFor({ state: 'detached' });
    const add = page.getByRole('dialog');
    await page.screenshot({ path: `${OUT}local-picker-after.png` });
    await add.getByRole('button', { name: 'Plain image' }).click();
    await add.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.locator('.sheet .cm-content').getByText('![The oven in the morning](/images/our-oven.png)').waitFor();
    // The next time it opens in the same folder. Escape closes the details first, and then the window.
    await open();
    await crumbs.getByRole('button', { name: 'images' }).waitFor();
    await window.getByRole('button', { name: 'loaf.svg' }).click();
    await side.waitFor();
    await page.keyboard.press('Escape');
    await side.waitFor({ state: 'detached' });
    assert.equal(await window.count(), 1);
    await page.keyboard.press('Escape');
    await window.waitFor({ state: 'detached' });
  },

  async 'images: a field with its own size, and the writer chooses the part to keep'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('button', { name: 'post', exact: true }).click();
    await page.getByRole('button', { name: /^Cover/ }).click();
    await page.getByLabel('Width, in pixels').fill('1200');
    await page.getByLabel('Height, in pixels').fill('630');
    await page.getByLabel('Height, in pixels').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-field-size-settings.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: /^Save/ }).click();
    await page.getByText(/^Saved.*\.$/).first().waitFor();
    const type = parseJsonc(read(t, 'frontmatter.json'), [], { allowTrailingComma: true })['frontMatter.taxonomy.contentTypes'].find((c) => c.name === 'post');
    assert.deepEqual(type.fields.find((f) => f.name === 'cover').imageSize, { width: 1200, height: 630 });

    // Red above, green in the middle and blue below.
    const picture = async (name, width, height) => ({ name, mimeType: 'image/png', buffer: Buffer.from(await page.evaluate(([w, h]) => {
      const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const x = c.getContext('2d');
      ['#f00', '#0f0', '#00f'].forEach((colour, i) => { x.fillStyle = colour; x.fillRect(0, (i * h) / 3, w, h / 3 + 1); });
      return c.toDataURL('image/png').split(',')[1];
    }, [width, height]), 'base64') });
    const size = (path) => { const b = readFileSync(join(t.folder, path)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
    const file = () => join('public', /cover: (\S+)/.exec(read(t, LOAF))[1]);
    const choose = page.getByRole('dialog', { name: 'Choose an image' });
    const cut = page.getByRole('dialog', { name: 'Choose the part to keep' });
    const takeIt = () => choose.getByRole('button', { name: 'Use this image' }).click();
    const add = async (given) => {
      await page.getByRole('button', { name: 'Replace', exact: true }).click();
      await choose.getByText('This field asks for 1200 × 630.').waitFor();
      await choose.locator('input[type=file]').setInputFiles(given);
    };
    const figure = (name) => page.locator('.images figure').filter({ hasText: name });
    await tab(t, 'Pages');
    await openLoaf(t);

    await add(await picture('tall.png', 1600, 2400));
    await cut.getByText('1200 × 630', { exact: true }).waitFor();
    const box = await cut.locator('.crop-box').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - box.height * 3, { steps: 5 });
    await page.mouse.up();
    await page.screenshot({ path: `${OUT}local-field-size-cut.png` });
    await cut.getByRole('button', { name: 'Back' }).click();
    await choose.locator('input[type=file]').setInputFiles(await picture('tall.png', 1600, 2400));
    await cut.locator('.crop-box').focus();
    for (let i = 0; i < 70; i++) {
      await page.keyboard.press('ArrowUp');
    }
    await cut.getByRole('button', { name: 'Use this part' }).click();
    await takeIt();
    await figure('tall.png').waitFor();
    await save(t);
    assert.deepEqual(size(file()), [1200, 630]);
    const colours = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 630 });
      c.getContext('2d').drawImage(image, 0, 0);
      return [5, 560].map((y) => [...c.getContext('2d').getImageData(600, y, 1, 1).data]);
    }, readFileSync(join(t.folder, file())).toString('base64'));
    assert.deepEqual(colours, [[255, 0, 0, 255], [255, 0, 0, 255]]);
    assert.equal(await page.locator('.image-size').count(), 0);

    // In the right shape there is nothing to ask.
    await add(await picture('same.png', 2400, 1260));
    await takeIt();
    await figure('same.png').waitFor();
    await save(t);
    assert.deepEqual(size(file()), [1200, 630]);

    // Too small: it is not made larger, and that is said.
    await add(await picture('small.png', 600, 600));
    await cut.getByText('600 × 315: this part is too small for 1200 × 630, and an image is not made larger.').waitFor();
    await cut.getByRole('button', { name: 'Use this part' }).click();
    await takeIt();
    await page.getByText('This image is 600 × 315. This field asks for 1200 × 630.').waitFor();
    await page.screenshot({ path: `${OUT}local-field-size-note.png` });
    await save(t);
    assert.deepEqual(size(file()), [600, 315]);
  },

  async 'blocks: dragged to another place, with names people read'(t) {
    const { page } = t;
    await openLoaf(t);
    const sections = page.getByRole('group', { name: 'Sections', exact: true });
    for (const name of ['Pull quote', 'Baking step', 'Pull quote']) {
      await sections.getByText('Add a block').click();
      // All of it can be seen, also at the end of the panel.
      await page.waitForFunction(() => {
        const menu = document.querySelector('.block-picker[open] > div');
        return menu && menu.getBoundingClientRect().bottom < innerHeight + 1;
      });
      await page.screenshot({ path: `${OUT}local-blocks-picker.png` });
      await sections.locator('.block-picker').getByRole('button', { name, exact: true }).click();
    }
    const nth = (n) => page.getByRole('group', { name: `Sections ${n}`, exact: true });
    await nth(3).getByLabel('Text').fill('Last');
    // The one that is open stays open where it goes.
    await nth(3).locator('.block-handle').dragTo(nth(1), { targetPosition: { x: 60, y: 3 } });
    assert.equal(await nth(1).getByLabel('Text').inputValue(), 'Last');
    await nth(1).locator('.block-handle').dragTo(nth(2), { targetPosition: { x: 60, y: 30 } });
    await nth(1).locator('.block-name').waitFor();
    await save(t);
    const { parse } = await import('yaml');
    assert.deepEqual(parse(read(t, LOAF).split('---')[1]).sections, [{ fieldGroup: 'pull_quote' }, { fieldGroup: 'pull_quote', text: 'Last' }, { fieldGroup: 'bakingStep' }]);
  },

  async 'preview: a click on the site goes to that place in the text'(t) {
    const { page } = t;
    await openLoaf(t);
    const state = () => page.evaluate(() => {
      const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
      const { head, empty } = view.state.selection.main;
      return { line: view.state.doc.lineAt(head).text, empty, focus: view.hasFocus };
    });
    /** The cursor goes there a moment later, and the person can go on typing. */
    const goes = async (line) => {
      await page.waitForFunction((want) => {
        const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
        return view.state.doc.lineAt(view.state.selection.main.head).text.startsWith(want);
      }, line);
      const now = await state();
      assert.deepEqual([now.empty, now.focus], [true, true]);
    };
    // How it reads.
    await view(t, 'With preview');
    const reading = page.getByLabel('Preview', { exact: true }).locator('article').or(page.locator('article.preview')).first();
    await reading.getByText('Add the starter and salt before bed').click();
    await goes('- Add the starter and salt before bed');
    await reading.getByRole('heading', { name: 'In the morning' }).click();
    await goes('## In the morning');
    await reading.locator('img').click();
    await goes('![A round loaf');

    // The site itself.
    await page.getByRole('group', { name: 'Preview' }).getByRole('button', { name: 'Your site' }).click();
    await page.getByRole('button', { name: 'Start the site' }).click();
    const site = page.frameLocator('iframe[title="Your site"]');
    await site.getByRole('heading', { name: 'The evening before' }).click({ timeout: 20000 });
    await goes('## The evening before');
    await page.screenshot({ path: `${OUT}local-click-to-edit.png` });
    await site.getByText('Feed your starter at six').click();
    await goes('- Feed your starter at six');
    await site.getByRole('heading', { level: 1 }).click();
    await page.waitForFunction(() => document.activeElement?.closest('[data-field="title"]'));
    // Something that is not of this page. The link does not go anywhere either.
    await site.getByText('The corner bakery').click();
    await page.getByText('That is not in the text or the details of this page').waitFor();
    await site.getByRole('heading', { name: 'The evening before' }).waitFor();
    // Turned off, the site works as it always does.
    await page.getByRole('button', { name: 'Click to edit' }).click();
    await site.getByText('The corner bakery').first().click();
    await site.getByRole('heading', { name: 'Our country loaf, step by step' }).waitFor();
    await page.getByRole('button', { name: 'Click to edit' }).click();
    await page.getByRole('button', { name: 'Reload' }).click();
    // The description is with the details, so those come back.
    await page.waitForTimeout(500);
    await page.locator('iframe[title="Your site"]').evaluate((f) => f.setAttribute('src', f.getAttribute('src')));
    await site.getByText('The bread we have baked every morning').first().click();
    await page.waitForFunction(() => document.activeElement?.closest('[data-field="description"]'));

    // Opened by itself, nothing is added to the site.
    const { preview } = await page.evaluate(async (id) => (await fetch(`/api/workspace/status?repo=local/${id}`)).json(), t.app.id).catch(() => ({}));
    if (preview) {
      assert.ok(!(await (await fetch(preview)).text()).includes('__frontmatter'));
      assert.ok((await (await fetch(preview, { headers: { 'sec-fetch-dest': 'iframe' } })).text()).endsWith('<script src="/__frontmatter/edit.js"></script>'));
    }
  },

  async 'delete: removes the file'(t) {
    const { page } = t;
    await openLoaf(t);
    await more(t, /^Delete page/);
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: /starter/i }).first().waitFor();
    assert.ok(!existsSync(join(t.folder, LOAF)));
  },

  async 'settings: saved to frontmatter.json, comments kept'(t) {
    const { page } = t;
    const before = read(t, 'frontmatter.json');
    await tab(t, 'Site settings');
    await part(t, 'Basics');
    await page.getByLabel('Address of the site').fill('https://bakery.example');
    await page.getByRole('button', { name: /Save/ }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: /Save/ }).click();
    await page.getByRole('status').filter({ hasText: /Saved/ }).waitFor();
    const after = read(t, 'frontmatter.json');
    assert.ok(after.includes('https://bakery.example'), after);
    assert.ok(after.includes('// Shared with the VS Code extension'));
    assert.equal(lines(before, after).gone.length <= 1, true);
  },

  async 'script: runs in the folder itself, without starting the site'(t) {
    const { page } = t;
    await openLoaf(t);
    await more(t, 'Write a description');
    await page.getByRole('dialog').getByText(/description/i).first().waitFor();
    await page.screenshot({ path: `${OUT}local-script.png` });
    // The folder is the person's own: the run leaves nothing behind in it.
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.ok(existsSync(join(t.folder, '.git', 'HEAD')));
  },

  async 'site: runs from the folder and shows the page'(t) {
    const { page } = t;
    const head = git(t.folder, 'rev-parse', 'HEAD').trim();
    await tab(t, 'Preview');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await page.locator('iframe').waitFor({ timeout: 20000 });
    await page.frameLocator('iframe[title="Your site"]').getByText(/country loaf/i).first().waitFor({ timeout: 20000 });
    await page.screenshot({ path: `${OUT}local-site.png` });
    // Nothing was downloaded over it, and the history is the person's own.
    assert.equal(git(t.folder, 'rev-parse', 'HEAD').trim(), head);
    assert.equal(git(t.folder, 'log', '--oneline').trim().split('\n').length, 1);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
  },

  async 'without git: a plain folder works too'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('No Git here');
    await save(t);
    assert.match(read(t, LOAF), /^title: "?No Git here"?$/m);
    assert.ok(!existsSync(join(t.folder, '.git')));
  },

  async 'setup: a folder without settings gets the setup screen'(t) {
    const { page } = t;
    await page.getByRole('heading', { name: /set up|Set up|settings/i }).first().waitFor();
    await page.getByText('Looking at what is there').waitFor({ state: 'detached' });
    await page.screenshot({ path: `${OUT}local-setup.png` });
    await page.getByRole('heading', { name: 'We looked at your site. Is this right?' }).waitFor();
    await page.getByRole('checkbox', { name: /Journal/ }).check();
    await page.screenshot({ path: `${OUT}local-setup-pages.png`, fullPage: true });
    await page.getByRole('button', { name: 'Looks good, start writing' }).click();
    // The first thing after that is the home screen, with what to do next.
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    assert.ok(existsSync(join(t.folder, 'frontmatter.json')));
    // What to do next is told once, and can be put away.
    const guide = page.getByRole('region', { name: 'Getting started' });
    await guide.getByRole('button', { name: 'Open a page' }).click();
    await page.getByLabel(/^Title/).first().waitFor();
    await tab(t, 'Home');
    await guide.getByText('Done:').or(guide.getByLabel('Done:')).first().waitFor();
    await page.screenshot({ path: `${OUT}local-guide.png` });
    await guide.getByRole('button', { name: 'Hide' }).click();
    await page.reload();
    await page.getByRole('button', { name: /Our country loaf/ }).first().waitFor();
    assert.equal(await guide.count(), 0);
  },

  async 'setup: a new Hugo site is set up from what it has, without AI'(t) {
    const { page } = t;
    await page.getByRole('heading', { name: 'We looked at your site. Is this right?' }).waitFor();
    await page.getByText('From what Hugo puts in a new page').first().waitFor();
    assert.equal(await page.getByRole('region', { name: 'Help from AI' }).count(), 0, 'no tool, so nothing about AI');
    assert.equal(await page.getByLabel('Address of your site').inputValue(), 'https://bakery.dev');
    assert.equal(await page.getByLabel('Folder with images').inputValue(), 'static');
    await page.screenshot({ path: `${OUT}local-setup-hugo.png`, fullPage: true });
    await page.getByRole('button', { name: 'Looks good, start writing' }).click();
    await page.getByRole('heading', { name: 'Welcome' }).waitFor();
    const settings = JSON.parse(read(t, 'frontmatter.json'));
    assert.deepEqual(settings['frontMatter.content.pageFolders'], [{ title: 'Posts', path: '[[workspace]]/content/posts', contentTypes: ['posts'] }]);
    // And the first page can be made right away.
    await page.getByRole('button', { name: 'New page' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('What is it called?').fill('First loaf');
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Title *').waitFor();
    await save(t);
    const made = git(t.folder, 'status', '--porcelain', '-uall', 'content').trim().split('\n');
    assert.equal(made.length, 1);
    // The date in front of the name is what Front Matter does when nothing is set.
    assert.match(made[0], /content\/posts\/\d{4}-\d\d-\d\d-first-loaf\.md$/);
    assert.match(read(t, made[0].slice(3)), /^title: First loaf$/m);
  },

  async 'ai: the model, how long it thinks and the mode are chosen where AI helps'(t) {
    const { page } = t;
    const prefs = () => JSON.parse(readFileSync(join(t.dataDir, 'ai.json'), 'utf8'));
    const until = async (test) => {
      // Read while it is written, the file is not whole yet.
      const passes = () => {
        try {
          return test();
        } catch {
          return false;
        }
      };
      for (let i = 0; i < 50 && !passes(); i++) {
        await page.waitForTimeout(100);
      }
      assert.ok(test());
    };
    // With the suggestions for the settings.
    await tab(t, 'Site settings');
    await part(t, 'Improve with AI');
    const picker = page.getByRole('group', { name: 'AI tool and model' });
    await picker.getByLabel('Thinking').waitFor();
    assert.deepEqual(await picker.getByLabel('Thinking').locator('option').allInnerTexts(), ['Low', 'High']);
    await picker.getByLabel('Model').selectOption('Large');
    // The large model can think longer.
    await picker.getByLabel('Thinking').locator('option', { hasText: 'Max' }).waitFor({ state: 'attached' });
    await picker.getByLabel('Thinking').selectOption('Max');
    assert.equal(await picker.getByLabel('Mode', { exact: true }).count(), 0, 'it only answers here');
    await until(() => prefs().chosen?.test?.level === 'max');
    await page.screenshot({ path: `${OUT}local-ai-picker.png` });
    // Another tool has its own, and the first one keeps what was chosen.
    await picker.getByLabel('AI tool').selectOption('Claude Code');
    await picker.getByLabel('Model').locator('option', { hasText: 'Opus' }).waitFor({ state: 'attached' });
    await picker.getByLabel('AI tool').selectOption('Test tool');
    await picker.getByLabel('Model').locator('option', { hasText: 'Large' }).waitFor({ state: 'attached' });
    assert.equal(await picker.getByLabel('Model').inputValue(), 'large');
    // The chat has them before the first message.
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    const say = async (answer) => {
      await chat.getByLabel('Message').fill('which-model');
      await chat.getByRole('button', { name: 'Send' }).click();
      await chat.getByText(answer).waitFor();
      await chat.getByRole('button', { name: 'Send' }).waitFor();
    };
    const warning = chat.getByText('without asking you first');
    assert.equal(await chat.getByLabel('Model').inputValue(), 'large');
    await chat.getByLabel('Mode', { exact: true }).selectOption('Do it');
    await warning.waitFor();
    await page.screenshot({ path: `${OUT}local-chat-mode.png` });
    await say('model=large mode=auto level=max');
    // And during it.
    await chat.getByLabel('Thinking').selectOption('High');
    await chat.getByLabel('Mode', { exact: true }).selectOption('Ask first');
    await warning.waitFor({ state: 'detached' });
    await say('model=large mode=ask level=high');
    // Working without asking is not remembered.
    await chat.getByLabel('Mode', { exact: true }).selectOption('Do it');
    await warning.waitFor();
    await until(() => prefs().chosen.test.level === 'high');
    assert.equal(prefs().chosen.test.mode, 'ask');
    await page.reload();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    await chat.getByLabel('Mode', { exact: true }).waitFor();
    assert.equal(await chat.getByLabel('Mode', { exact: true }).inputValue(), 'ask');
    // In the settings, only the modes that ask.
    await tab(t, 'Site settings');
    await part(t, 'AI assistant');
    await picker.getByLabel('Model').waitFor();
    assert.equal(await picker.getByLabel('Mode', { exact: true }).count(), 0, 'one calm mode is no choice');
    await page.screenshot({ path: `${OUT}local-ai-settings-model.png` });
  },

  async 'setup: with AI, each suggestion can be left out'(t) {
    const { page } = t;
    const ai = page.getByRole('region', { name: 'Help from AI' });
    await ai.getByLabel(/Is there something you want/).fill('Some nonsense please');
    await ai.getByRole('button', { name: 'Suggest settings' }).click();
    await ai.getByText('gave an answer that can’t be used').waitFor();
    await ai.getByLabel(/Is there something you want/).fill('I also review restaurants');
    await ai.getByRole('button', { name: 'Suggest settings' }).click();
    await ai.getByText('3 of 3 suggestions chosen').waitFor();
    await ai.getByText('1 more did not fit your site').waitFor();
    await page.locator('summary', { hasText: 'Show frontmatter.json' }).click();
    const json = page.locator('pre.result');
    await json.getByText('content/reviews').waitFor();
    await page.screenshot({ path: `${OUT}local-setup-ai.png`, fullPage: true });
    await ai.getByRole('checkbox', { name: /Name of the page/ }).uncheck();
    await ai.getByText('2 of 3 suggestions chosen').waitFor();
    assert.ok(!existsSync(join(t.folder, 'frontmatter.json')), 'nothing is saved yet');
    await page.getByRole('button', { name: 'Looks good, start writing' }).click();
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    const settings = JSON.parse(read(t, 'frontmatter.json'));
    assert.ok(settings['frontMatter.content.pageFolders'].some((f) => f.path === '[[workspace]]/content/reviews'));
    assert.ok(settings['frontMatter.taxonomy.contentTypes'].some((c) => c.name === 'review'));
    assert.doesNotMatch(read(t, 'frontmatter.json'), /Name of the page|outside/);
  },

  async 'settings: suggestions of AI are changes to save, not saved ones'(t) {
    const { page } = t;
    const before = read(t, 'frontmatter.json');
    await tab(t, 'Site settings');
    await part(t, 'Improve with AI');
    const ai = page.getByRole('region', { name: 'Help from AI' });
    await ai.getByRole('button', { name: 'Suggest settings' }).click();
    await ai.getByText('3 of 3 suggestions chosen').waitFor();
    await page.screenshot({ path: `${OUT}local-settings-ai.png`, fullPage: true });
    await ai.getByRole('button', { name: 'Use these 3 suggestions' }).click();
    await page.getByText('The suggestions are in the settings.').waitFor();
    assert.equal(read(t, 'frontmatter.json'), before);
    await part(t, 'Folders');
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: 'Reviews' }).waitFor();
    await page.getByRole('region', { name: 'Unsaved settings' }).getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    assert.match(read(t, 'frontmatter.json'), /"Name of the page"[^]*content\/reviews|content\/reviews[^]*"Name of the page"/);
    for (const width of [900, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `it fits at ${width}`);
    }
  },

  async 'start: a new site, with a first page to write in'(t) {
    const { page } = t;
    const base = join(t.folder, '..', 'sites');
    await page.goto(t.app.url.replace(/\?.*$/, ''));
    await page.getByRole('button', { name: /^Start a new site/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Start a new site' });
    await dialog.getByLabel('What is it called?').fill('Élise bakes & writes');
    await dialog.getByLabel('Put it in').fill(base);
    await dialog.getByText(`${base}/elise-bakes-writes`).waitFor();
    await page.screenshot({ path: `${OUT}local-new-site.png` });
    await dialog.getByRole('button', { name: 'Create site' }).click();
    await page.getByRole('button', { name: /My first post/ }).first().click();
    await page.getByLabel('Title *').fill('Hello from me');
    await save(t);
    const made = join(base, 'elise-bakes-writes');
    assert.match(readFileSync(join(made, 'src/content/blog/my-first-post.md'), 'utf8'), /^title: "?Hello from me"?$/m);
    assert.equal(JSON.parse(readFileSync(join(made, 'src/site.json'), 'utf8')).title, 'Élise bakes & writes');
    assert.ok(existsSync(join(made, '.git')));
    // The same name again never writes over it.
    await page.goto(t.app.url.replace(/\?.*$/, ''));
    await page.getByRole('button', { name: /^Start a new site/ }).click();
    await dialog.getByLabel('What is it called?').fill('Elise bakes writes');
    await dialog.getByLabel('Put it in').fill(base);
    await dialog.getByRole('button', { name: 'Create site' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'There already is a folder' }).waitFor();
  },

  async 'start: get a site from another place'(t) {
    const { page } = t;
    const base = join(t.folder, '..', 'copies');
    await page.goto(t.app.url.replace(/\?.*$/, ''));
    await page.getByRole('button', { name: /^Get a site from GitHub/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Get a site from GitHub' });
    const address = dialog.getByLabel('Address of the repository');
    await dialog.getByLabel('Put it in').fill(base);
    for (const bad of ['--upload-pack=touch x', 'ext::sh -c id']) {
      await address.fill(bad);
      await dialog.getByRole('button', { name: 'Get the site' }).click();
      await dialog.getByRole('alert').filter({ hasText: 'not the address of a repository' }).waitFor();
    }
    await address.fill(`file://${join(t.folder, '..', 'nothing.git')}`);
    await dialog.getByRole('button', { name: 'Get the site' }).click();
    await dialog.getByRole('alert').filter({ hasText: 'There is no such repository' }).waitFor();
    assert.ok(!existsSync(join(base, 'nothing')), 'nothing is left of an attempt that failed');
    await address.fill(`file://${join(t.folder, '..', 'site.git')}`);
    await dialog.getByRole('button', { name: 'Get the site' }).click();
    await page.getByRole('button', { name: /Our country loaf/ }).first().waitFor();
    assert.ok(existsSync(join(base, 'site', LOAF)));
  },

  async 'scripts: add one under Settings, and run it for the pages I select'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Scripts');
    await page.getByRole('button', { name: /^Copy image/ }).waitFor();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const bar = page.getByRole('region', { name: 'Unsaved settings' });
    // Something new is empty, which is no mistake until it is saved like that.
    const problems = page.getByRole('group', { name: 'Problems' });
    assert.equal(await problems.count(), 0);
    await page.screenshot({ path: `${OUT}local-script-new.png` });
    await bar.getByRole('button', { name: 'Save…' }).click();
    await problems.getByText('A script has no name and no file yet.').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await problems.evaluate((e) => e === document.activeElement), true);
    await page.getByLabel('Name', { exact: true }).fill('Add a summary');
    await page.getByRole('button', { name: 'Make add-summary.mjs' }).click();
    const code = page.getByLabel('Code', { exact: true });
    await code.waitFor();
    assert.equal(await page.getByLabel('File', { exact: true }).inputValue(), './scripts/add-summary.mjs');
    await page.screenshot({ path: `${OUT}local-scripts.png` });
    await code.fill("import { appendFileSync } from 'node:fs';\nconst [, , site, page, fields] = process.argv;\nconst data = JSON.parse(fields.replace(/%27/g, \"'\"));\nappendFileSync(`${site}/ran.txt`, page + '\\n');\nconsole.log(JSON.stringify({ frontmatter: { description: `About ${data.title}` } }));\n");
    await page.getByRole('button', { name: 'Save the script' }).click();
    await page.getByText('Saved the script.').waitFor();
    await bar.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved\.$/ }).waitFor();
    assert.match(read(t, 'frontmatter.json'), /"title": "Add a summary"/);
    assert.match(read(t, 'frontmatter.json'), /\/\/ Shared with the VS Code extension/);
    // Select everything, and leave one out.
    await tab(t, 'Pages');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const picks = page.locator('.pages li > button');
    const count = await picks.count();
    const chosen = page.getByRole('region', { name: 'Selection' });
    await chosen.getByRole('button', { name: `Select all ${count}` }).click();
    await picks.last().click();
    await chosen.getByText(`${count - 1} ${count === 2 ? 'page' : 'pages'} selected`).waitFor();
    await page.screenshot({ path: `${OUT}local-select.png` });
    await chosen.locator('summary').click();
    await chosen.getByRole('button', { name: 'Add a summary' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a summary' });
    await dialog.getByText(`${count - 1} pages are filled in, but not saved yet`).waitFor();
    // What it wrote itself is in the folder already, and can be taken back.
    await dialog.getByText('ran.txt').waitFor();
    assert.equal(read(t, 'ran.txt').trim().split('\n').length, count - 1);
    await page.screenshot({ path: `${OUT}local-script-many.png` });
    await dialog.getByRole('button', { name: 'Undo' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(!existsSync(join(t.folder, 'ran.txt')));
    // Each page got its own answer, once they are saved.
    await page.getByRole('button', { name: `Save ${count - 1} changes` }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const pages = git(t.folder, 'diff', '--name-only').split('\n').filter((p) => p.endsWith('.md'));
    assert.equal(pages.length, count - 1);
    for (const p of pages) {
      const text = read(t, p);
      const [title, about] = [/^title: (.*)$/m.exec(text)?.[1], /^description: (.*)$/m.exec(text)?.[1]].map((v) => v?.replace(/^["']|["']$/g, ''));
      assert.equal(about, `About ${title}`, p);
    }
  },

  async 'select: run a script for several images, and delete several'(t) {
    const { page } = t;
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByRole('button', { name: 'two.png' }).click();
    const chosen = page.getByRole('region', { name: 'Selection' });
    await chosen.locator('summary').click();
    await chosen.getByRole('button', { name: 'Copy image' }).click();
    const dialog = page.getByRole('dialog', { name: 'Copy image' });
    await dialog.getByText('The script changed 2 files in your folder').waitFor();
    await dialog.getByRole('button', { name: 'Keep' }).click();
    await page.getByRole('button', { name: 'one-copy.png' }).waitFor();
    // The two that were chosen still are; now the copies instead.
    await chosen.getByRole('button', { name: /^Select all/ }).click();
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByRole('button', { name: 'two.png' }).click();
    await page.screenshot({ path: `${OUT}local-select-media.png` });
    await chosen.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog', { name: /^Delete/ }).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'one-copy.png' }).waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, 'public/images/one.png')) && existsSync(join(t.folder, 'public/images/two.png')));
    assert.ok(!existsSync(join(t.folder, 'public/images/one-copy.png')) && !existsSync(join(t.folder, 'public/images/two-copy.png')));
  },

  async 'select: delete several pages'(t) {
    const { page } = t;
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const loaf = page.getByRole('button', { name: /Our country loaf/ }).last();
    await loaf.click();
    assert.equal(await loaf.getAttribute('aria-pressed'), 'true');
    const chosen = page.getByRole('region', { name: 'Selection' });
    await chosen.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.ok(!existsSync(join(t.folder, LOAF)));
    assert.equal(await page.getByRole('button', { name: /Our country loaf/ }).count(), 0);
  },

  async 'actions: pin, rename, move and delete a page from its card'(t) {
    const { page } = t;
    const card = (name) => page.locator('.pages > li').filter({ hasText: name });
    const menu = page.locator('.page-menu:popover-open');
    const actions = async (name) => {
      await card(name).getByRole('button', { name: 'Actions', exact: true }).click();
      await menu.waitFor();
    };
    const item = (name) => menu.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const PINS = '.frontmatter/database/pinnedItemsDb.json';

    // The button opens and closes it, and Escape closes it too. It is never cut off.
    await actions('Our country loaf');
    const box = await menu.boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1360 && box.y + box.height < 861, JSON.stringify(box));
    const its = await card('Our country loaf').getByRole('button', { name: 'Actions', exact: true }).boundingBox();
    assert.ok(box.x >= its.x + its.width || box.x + box.width <= its.x || box.y >= its.y + its.height || box.y + box.height <= its.y, 'not over its own button');
    await page.screenshot({ path: `${OUT}local-actions.png` });
    await card('Our country loaf').getByRole('button', { name: 'Actions', exact: true }).click();
    await menu.waitFor({ state: 'detached' });
    await actions('Our country loaf');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });

    // Pinned pages are above the list, which stays in its own order, and in the file that VS Code uses.
    const pinned = page.getByRole('region', { name: 'Pinned' });
    const order = await page.locator('.pages > li .page-title').allInnerTexts();
    const last = await page.locator('.pages > li .page-title').last().innerText();
    await actions(last);
    await item('Pin').click();
    await pinned.getByText(last).waitFor();
    assert.deepEqual(await page.locator('.pages > li .page-title').allInnerTexts(), order);
    await page.screenshot({ path: `${OUT}local-pinned.png` });
    assert.match(JSON.parse(read(t, PINS)).pinned[0], /^\[\[workspace\]\]\/content\//);
    // It has the same menu there. Looking for something hides it.
    await page.getByLabel('Search pages').fill(last);
    await pinned.waitFor({ state: 'detached' });
    await page.getByLabel('Search pages').fill('');
    await pinned.getByRole('button', { name: 'Actions', exact: true }).click();
    await menu.waitFor();
    await item('Unpin').click();
    await pinned.waitFor({ state: 'detached' });
    assert.deepEqual(JSON.parse(read(t, PINS)).pinned, []);
    await actions('Our country loaf');
    await item('Pin').click();
    await pinned.getByText('Our country loaf').waitFor();

    // Rename: not to a name that is taken, and nothing in the file changes. The pin comes along.
    const before = read(t, LOAF);
    await actions('Our country loaf');
    await item('Rename…').click();
    await dialog.getByLabel('File name').fill('summer-hours');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'already is something' }).waitFor();
    await dialog.getByLabel('File name').fill('best-loaf');
    await dialog.getByText('content/journal/best-loaf.md').waitFor();
    await page.screenshot({ path: `${OUT}local-rename.png` });
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(read(t, 'content/journal/best-loaf.md'), before);
    assert.ok(!existsSync(join(t.folder, LOAF)));
    assert.deepEqual(JSON.parse(read(t, PINS)).pinned, ['[[workspace]]/content/journal/best-loaf.md']);
    await pinned.getByText('Our country loaf').waitFor();

    // The name from the title.
    await actions('Our country loaf');
    await item('Rename to match the title…').click();
    const name = await dialog.getByLabel('File name').inputValue();
    assert.match(name, /country-loaf/);
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, `content/journal/${name}.md`)));

    // Not while it has unsaved changes.
    await card('Our country loaf').getByRole('button').first().click();
    await append(t, 'More.');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await actions('Our country loaf');
    assert.ok(await item('Rename…').isDisabled() && await item('Move to another folder…').isDisabled());
    await page.keyboard.press('Escape');
    await card('Our country loaf').getByRole('button').first().click();
    await save(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();

    // Move, from a card this time.
    await page.getByRole('button', { name: 'Cards', exact: true }).click();
    await actions('Our country loaf');
    await page.screenshot({ path: `${OUT}local-actions-rows.png` });
    await item('Move to another folder…').click();
    await dialog.getByLabel('Folder').selectOption('content/pages');
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, `content/pages/${name}.md`)));

    await actions('Our country loaf');
    await item('Delete…').click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(!existsSync(join(t.folder, `content/pages/${name}.md`)));
    assert.equal(await card('Our country loaf').count(), 0);
  },

  async 'actions: a page with a folder of its own moves with its images'(t) {
    const { page } = t;
    const row = page.locator('.pages > li').filter({ hasText: 'Rye in a folder' });
    await row.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.locator('.page-menu:popover-open').getByRole('button', { name: 'Rename…' }).click();
    await page.getByLabel('Folder name').fill('rye');
    await page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, 'content/journal/rye/index.md')) && existsSync(join(t.folder, 'content/journal/rye/one.png')));
    assert.ok(!existsSync(join(t.folder, 'content/journal/rye-folder')));
    // What the window would never ask for.
    const repo = new URL(page.url()).searchParams.get('repo').split('/')[1];
    const ask = (from, to) => page.evaluate(async ([repo, from, to]) => (await fetch('/api/local/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo, from, to }) })).status, [repo, from, to]);
    for (const [from, to] of [['content', 'other'], ['content/journal', 'x'], ['package.json', 'content/pages/p.md'], ['content/pages/about.md', 'package.json'], ['content/pages/about.md', '../about.md'], ['content/pages/about.md', '.git/about.md'], ['content/journal/rye', 'content/journal/rye/in']]) {
      assert.equal(await ask(from, to), 400, `${from} → ${to}`);
    }
    assert.equal(await ask('content/pages/about.md', 'content/pages/About.md'), 200);
  },

  async 'actions: other languages, and the page on the website'(t) {
    const { page } = t;
    const menu = page.locator('.page-menu:popover-open');
    const actions = () => page.locator('.pages > li').filter({ hasText: 'Our country loaf' }).getByRole('button', { name: 'Actions', exact: true }).click();
    await actions();
    assert.match(await menu.getByRole('link', { name: 'Open on the website' }).getAttribute('href'), /^https:\/\/bakery\.example\/.*country-loaf\/?$/);
    await menu.getByRole('button', { name: 'Translate to Dutch…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Translate to Dutch' });
    // Without an AI tool there is only the text to start with.
    assert.equal(await dialog.getByRole('radio').count(), 2);
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByRole('complementary', { name: 'Second page' }).getByRole('heading', { name: 'Our country loaf' }).waitFor();
    await page.getByLabel('Title *').fill('Ons boerenbrood');
    await save(t);
    assert.match(read(t, 'content/journal/nl/country-loaf.md'), /Ons boerenbrood/);
    assert.match(read(t, LOAF), /Our country loaf/);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await actions();
    await menu.getByRole('button', { name: 'Open in Dutch' }).click();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Ons boerenbrood');
  },

  async 'paths: chosen in the dialog of the computer'(t) {
    const { page, asked } = t;
    await tab(t, 'Site settings');
    await part(t, 'Scripts');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Count again');
    const choose = page.getByRole('button', { name: 'Choose…' });
    // Nothing chosen, something elsewhere, and then a script of the site.
    t.choice.path = null;
    await choose.click();
    t.choice.path = '/etc/hosts';
    await choose.click();
    await page.getByRole('alert').filter({ hasText: 'inside the folder of this site' }).waitFor();
    assert.equal(await page.getByLabel('File', { exact: true }).inputValue(), '');
    t.choice.path = join(t.folder, 'scripts/count.mjs');
    await choose.click();
    await page.getByText('Show the code').waitFor();
    assert.equal(await page.getByLabel('File', { exact: true }).inputValue(), './scripts/count.mjs');
    assert.equal(await page.getByRole('alert').count(), 0);
    const [input, button] = [await page.getByLabel('File', { exact: true }).boundingBox(), await choose.boundingBox()];
    assert.ok(Math.abs(input.y - button.y) < 6 && button.x > input.x + input.width, 'the button is next to the field');
    await page.screenshot({ path: `${OUT}local-pick.png` });
    assert.ok(asked.at(-1).extensions.includes('mjs'));
    await part(t, 'Images');
    t.choice.path = join(t.folder, 'content/journal');
    await page.getByRole('region', { name: 'Where they are' }).getByRole('button', { name: 'Choose…' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('input')].some((i) => i.value === 'content/journal'));
    await page.screenshot({ path: `${OUT}local-pick-folder.png`, fullPage: true });
    assert.match(asked.at(-1).from, /\/site\/public$/, 'it opens where the setting is now');
    await page.getByRole('button', { name: 'Discard' }).click({ trial: true });
    // A list gets one more line.
    await page.getByLabel('Search the settings').fill('extends');
    t.choice.path = join(t.folder, 'data/hours.json');
    await page.getByRole('group', { name: 'frontMatter.extends', exact: true }).getByRole('button', { name: 'Choose…' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((i) => i.value === 'data/hours.json'));
    await page.screenshot({ path: `${OUT}local-pick-list.png` });
  },

  async 'settings: find one by typing, without knowing where it is'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await page.getByRole('heading', { name: 'Basics', exact: true }).waitFor();
    await page.screenshot({ path: `${OUT}local-settings.png` });
    await page.getByLabel('Search the settings').fill('scripts');
    await page.getByRole('button', { name: 'Change this under “Scripts”' }).click();
    await page.getByRole('heading', { name: 'Scripts' }).waitFor();
    assert.equal(await page.getByLabel('Search the settings').inputValue(), '');
    // Back is back, also inside the settings.
    await part(t, 'Folders');
    await page.goBack();
    await page.getByRole('heading', { name: 'Scripts' }).waitFor();
  },

  async 'review: changes in Data stay while I look at another screen'(t) {
    const { page } = t;
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    await page.getByLabel('Closes at').fill('17:30');
    await tab(t, 'Media');
    await page.getByRole('heading', { name: 'Media' }).waitFor();
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    assert.equal(await page.getByLabel('Closes at').inputValue(), '17:30');
    // On this computer it is a save, not a commit.
    assert.equal(await page.getByRole('button', { name: /^Commit/ }).count(), 0);
    await save(t);
    assert.match(read(t, 'data/hours.json'), /17:30/);
  },

  async 'build data: from nothing to the first entry, by picking fields'(t) {
    const { page } = t;
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'New site data' }).click();
    await page.getByRole('button', { name: /^People/ }).waitFor();
    await page.screenshot({ path: `${OUT}local-data-start.png`, fullPage: true });
    await page.getByRole('button', { name: /^Something of your own/ }).click();
    // Nothing is asked before there is something to say.
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('group', { name: 'Problems' }).getByText('Give it a name.').waitFor();
    await page.getByLabel('Name', { exact: true }).first().fill('Our workshops');
    const field = (name) => page.getByRole('listitem').or(page.locator('.build-fields > li')).and(page.getByLabel(name, { exact: true }));
    await page.getByLabel('Name of the field').fill('Title');
    const kinds = page.getByRole('group', { name: 'Add a field', exact: true });
    await kinds.getByRole('button', { name: 'Group', exact: true }).click();
    await page.keyboard.type('Place to be');
    for (const [kind, name] of [['Text', 'City'], ['Long text', 'How to get there'], ['Number', 'Seats']]) {
      await page.getByRole('button', { name: 'Add a field to Place to be' }).click();
      await page.getByRole('group', { name: 'Add a field to Place to be' }).getByRole('button', { name: kind, exact: true }).click();
      await page.keyboard.type(name);
    }
    await kinds.getByRole('button', { name: 'Choice' }).click();
    await page.keyboard.type('Level');
    await page.getByLabel('To choose from').fill('Easy\nHard');
    await kinds.getByRole('button', { name: 'Date' }).click();
    await page.keyboard.type('Day');
    await kinds.getByRole('button', { name: 'Image' }).click();
    await page.keyboard.type('Photo');
    await kinds.getByRole('button', { name: 'Repeating group' }).click();
    await page.keyboard.type('Speakers');
    await page.getByRole('button', { name: 'Add a field to Speakers' }).click();
    await page.getByRole('group', { name: 'Add a field to Speakers' }).getByRole('button', { name: 'Text', exact: true }).click();
    await page.keyboard.type('Name');
    await page.getByRole('button', { name: 'Options of Title' }).click();
    await page.getByRole('switch', { name: 'Required' }).check();
    // The example next to it is the form itself.
    const example = page.getByRole('complementary', { name: 'Example of the form' });
    await example.getByLabel('How to get there').fill('By bike');
    await example.getByLabel('Level').selectOption('Hard');
    assert.equal(await example.locator('input[type="date"]').count(), 1);
    await page.screenshot({ path: `${OUT}local-data-build.png`, fullPage: true });
    // It waits while I look at something else.
    await tab(t, 'Media');
    await tab(t, 'Site data');
    assert.equal(await page.getByLabel('Name', { exact: true }).first().inputValue(), 'Our workshops');
    assert.equal(await field('Level').count(), 1);
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByText('Nothing in here yet').waitFor();
    const files = () => parseJsonc(read(t, 'frontmatter.json'))['frontMatter.data.files'];
    const made = files().at(-1);
    assert.equal(made.file, '[[workspace]]/data/our-workshops.json');
    assert.equal(made.labelField, 'title');
    assert.deepEqual(made.schema.required, ['title']);
    assert.deepEqual(made.schema.properties.placeToBe, { type: 'object', properties: { city: { type: 'string', title: 'City' }, howToGetThere: { type: 'string', multiline: true, title: 'How to get there' }, seats: { type: 'number', title: 'Seats' } }, title: 'Place to be' });
    assert.deepEqual(made.schema.properties.level.enum, ['Easy', 'Hard']);
    assert.match(read(t, 'frontmatter.json'), /Shared with the VS Code extension/, 'comments stay');
    assert.equal(read(t, 'data/our-workshops.json'), '[]\n');
    // And now it is filled in.
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const form = page.getByRole('region', { name: 'Entry' });
    await form.getByLabel('Title').fill('Sourdough');
    await form.getByLabel('City').fill('Ghent');
    await form.getByLabel('Seats').fill('12');
    await form.getByLabel('Day').fill('2027-03-04');
    await form.getByRole('button', { name: 'Choose…' }).click();
    await pickFile(page.getByRole('dialog', { name: 'Choose an image' }), /loaf\.svg/);
    assert.match(await form.getByLabel('Photo').inputValue(), /^\/.+\.(png|jpg|webp|svg)$/);
    await form.getByRole('button', { name: 'Add to Speakers' }).click();
    await form.getByRole('group', { name: 'Speakers 1' }).getByLabel('Name').fill('Ada');
    await form.getByRole('group', { name: 'Speakers 1' }).getByText('Ada').waitFor();
    await page.screenshot({ path: `${OUT}local-data-filled.png`, fullPage: true });
    await save(t);
    const [entry] = JSON.parse(read(t, 'data/our-workshops.json'));
    assert.equal(entry.day, '2027-03-04');
    assert.deepEqual(entry.placeToBe, { city: 'Ghent', seats: 12 });
    assert.deepEqual(entry.speakers, [{ name: 'Ada' }]);
  },

  async 'build data: change the fields, and what is filled in moves along'(t) {
    const { page } = t;
    const before = JSON.parse(read(t, 'data/hours.json'));
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Change the fields' }).click();
    await page.getByRole('heading', { name: 'Fields of Opening hours' }).waitFor();
    // Another title is only another title: the site still finds the value.
    const opens = page.locator('.build-fields > li').nth(1);
    await opens.getByLabel('Name of the field').fill('From');
    await opens.getByRole('button', { name: /^Options/ }).click();
    assert.equal(await opens.getByLabel('Name in the file').inputValue(), 'open');
    const closes = page.locator('.build-fields > li').nth(2);
    await closes.getByRole('button', { name: /^Options/ }).click();
    await closes.getByLabel('Name in the file').fill('until');
    await page.getByRole('group', { name: 'Add a field', exact: true }).getByRole('button', { name: 'Text', exact: true }).click();
    await page.keyboard.type('Remark');
    await page.getByRole('button', { name: 'Save the fields' }).click();
    await page.getByRole('region', { name: 'Entry' }).getByLabel('Remark').waitFor();
    assert.equal(await page.getByRole('region', { name: 'Entry' }).getByLabel('From').inputValue(), before[0].open);
    const after = JSON.parse(read(t, 'data/hours.json'));
    assert.deepEqual(after, before.map(({ close, ...rest }) => (close === undefined ? rest : { ...rest, until: close })).map((e, i) => Object.fromEntries(Object.keys(before[i]).map((k) => (k === 'close' ? ['until', e.until] : [k, e[k]])))));
    const [item] = parseJsonc(read(t, 'frontmatter.json'))['frontMatter.data.files'];
    assert.deepEqual(Object.keys(item.schema.properties), ['day', 'open', 'until', 'closed', 'remark']);
    // Settings that are not saved are in the way, and are not lost.
    await tab(t, 'Site settings');
    await page.getByLabel(/^Address of/).first().fill('https://other.example');
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Change the fields' }).click();
    await page.getByText('Save or discard those first').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Save the fields' }).isDisabled());
  },

  async 'build data: a file that is there gets a form, and can go off the list'(t) {
    const { page } = t;
    const text = JSON.stringify([{ label: 'Home', url: 'https://a.example/x', since: '2026-01-02', sub: [{ label: 'One' }] }, { label: 'Shop' }], null, 4);
    write(t.folder, [['data/menu.json', text], ['data/words.json', '["a","b"]']]);
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'New site data' }).click();
    await page.getByRole('button', { name: 'data/words.json' }).click();
    await page.getByRole('alert').getByText('a list without fields').waitFor();
    await page.getByRole('button', { name: 'data/menu.json' }).click();
    assert.equal(await page.getByLabel('Name', { exact: true }).first().inputValue(), 'Menu');
    assert.equal(await page.getByLabel('Kind of Url').inputValue(), 'link');
    assert.equal(await page.getByLabel('Kind of Since').inputValue(), 'date');
    assert.equal(await page.getByLabel('Kind of Sub').inputValue(), 'group');
    await page.getByRole('button', { name: 'Use this form' }).click();
    await page.getByRole('region', { name: 'Entry' }).getByLabel('Url').waitFor();
    assert.equal(read(t, 'data/menu.json'), text, 'the file itself is not touched');
    await page.getByRole('button', { name: 'Change the fields' }).click();
    await page.getByRole('button', { name: 'Take off this list…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Take off' }).click();
    await page.getByRole('region', { name: 'Entry' }).getByLabel('Closes at').waitFor();
    assert.equal(await page.getByRole('group', { name: 'File' }).getByRole('button', { name: 'Menu' }).count(), 0);
    assert.equal(read(t, 'data/menu.json'), text);
    assert.equal(parseJsonc(read(t, 'frontmatter.json'))['frontMatter.data.files'].length, 1);
  },

  async 'long lists: the heading stays in sight, and nothing lies on top of something else'(t) {
    const { page } = t;
    const long = 'a very long name that does not fit next to anything else on this screen, whatever its size';
    write(t.folder, [
      ['data/hours.json', JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ day: `${i} ${long}`, open: '08:00', close: '17:00' })))],
      ['content/journal/tagged.md', `---\ntitle: Tagged\ndate: 2026-01-01\ntags:\n${Array.from({ length: 60 }, (_, i) => `  - ${i} ${long}\n`).join('')}---\nText\n`],
    ]);
    await page.reload();
    const box = (l) => l.boundingBox();
    const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
    for (const width of [1440, 1000, 760, 390]) {
      await page.setViewportSize({ width, height: 700 });
      await tab(t, 'Site data');
      const entries = page.locator('.entries');
      await entries.getByRole('button').nth(59).waitFor();
      const form = page.getByRole('region', { name: 'Entry' });
      assert.ok(apart(await box(entries.getByRole('button').first()), await box(form)), `the list is next to the form at ${width}`);
      assert.ok((await box(form)).y < 700, `the form is not below the whole list at ${width}`);
      // The last one is reached in the list itself, and its form is there at once.
      await entries.getByRole('button').last().click();
      assert.match(await form.getByRole('textbox').first().inputValue(), /^59 /);
      assert.ok((await box(form)).y < 700, `the form is still in sight at ${width}`);
      if (width === 1440) {
        await page.screenshot({ path: `${OUT}local-data-long.png` });
      }
      await tab(t, 'Tags');
      const row = page.locator('.terms > li').filter({ hasText: `5 ${long}` }).first();
      const [name, count, buttons] = await Promise.all([row.locator('.page-title'), row.locator('button > .muted'), row.locator('.item-buttons')].map(box));
      assert.ok(name.width > 100, `the name can be read at ${width}`);
      assert.ok(apart(name, count) && apart(count, buttons) && apart(name, buttons), `parts of a tag are apart at ${width}`);
      if (width > 700) {
        await page.evaluate(() => scrollTo(0, 900));
        const heading = page.getByRole('heading', { name: 'Tags', level: 1 });
        const y = (await box(heading)).y;
        assert.ok(y >= 0 && y < 120, `the heading is in sight at ${width}: ${y}`);
        await page.getByLabel('Search tags').click();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
    }
  },

  async 'review: numbers and lists can be typed as they come'(t) {
    const { page } = t;
    await openLoaf(t);
    const number = page.getByLabel('Baking time');
    await number.click();
    await number.press('ControlOrMeta+a');
    await page.keyboard.type('0.05');
    assert.equal(await number.inputValue(), '0.05');
    // Cmd+S from the text, and typing goes on in the text.
    await append(t, '\n\nFirst part');
    await page.keyboard.press('ControlOrMeta+s');
    await page.keyboard.type(' and more');
    await page.getByRole('status').filter({ hasNotText: 'Saving' }).first().waitFor();
    await page.keyboard.type(' again');
    await page.locator('.cm-content').getByText('First part and more again').waitFor();
    await page.waitForTimeout(300);
    await page.locator('.cm-content').getByText('First part and more again').waitFor();
    assert.match(read(t, LOAF), /minutes: 0\.05/);
    assert.match(read(t, LOAF), /First part/);
  },

  async 'review: a page deleted elsewhere while I write is not lost'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\n\nStill here');
    rmSync(join(t.folder, LOAF));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    for (let i = 0; i < 60 && !existsSync(join(t.folder, LOAF)); i++) {
      const again = page.getByRole('dialog').getByRole('button').last();
      if (await again.isVisible().catch(() => false)) {
        await page.screenshot({ path: `${OUT}local-gone.png` });
        break;
      }
      await page.waitForTimeout(100);
    }
    await page.locator('.cm-content').getByText('Still here').waitFor();
    assert.match(read(t, LOAF), /Still here/);
  },

  async 'build snippets: from a text to a page, without a code'(t) {
    const { page } = t;
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: 'New snippet' }).click();
    await page.screenshot({ path: `${OUT}snippet-start.png`, fullPage: true });
    await page.getByRole('button', { name: /^Something of your own/ }).click();
    // Nothing is said to be wrong before someone tries to save.
    assert.equal(await page.getByRole('group', { name: 'Problems' }).count(), 0);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('group', { name: 'Problems' }).getByText('Give it a name.').waitFor();
    await page.getByLabel('Name', { exact: true }).fill('Recipe card');
    const text = page.getByRole('textbox', { name: 'Text', exact: true });
    const add = page.getByRole('group', { name: 'Add something to fill in' });
    const rows = page.getByRole('list', { name: 'To fill in' });
    const tryIt = page.getByRole('complementary', { name: 'Try it' });
    await text.click();
    await page.keyboard.type('Bake it for 40');
    // The words that are selected become what it starts with.
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await add.getByRole('button', { name: 'Text', exact: true }).click();
    await page.keyboard.type('Minutes');
    await rows.getByRole('group', { name: 'Minutes' }).waitFor();
    assert.equal(await rows.getByLabel('Starts with').inputValue(), '40');
    assert.equal(await text.locator('.blank').innerText(), 'Minutes');
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    // A bracket next to it is only a bracket.
    await page.keyboard.type(' minutes [');
    await add.getByRole('button', { name: 'Choice' }).click();
    await page.keyboard.type('Oven');
    await page.getByLabel('To choose from').fill('hot\nvery hot');
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(']: ');
    await add.getByRole('button', { name: 'Selected text' }).click();
    // For who knows it: a code becomes a label as well.
    await page.keyboard.type(' by [[baker]]');
    await rows.getByRole('group', { name: 'baker' }).waitFor();
    assert.deepEqual(await text.locator('.blank').allInnerTexts(), ['Minutes', 'Oven', 'Text', 'baker']);
    // Backspace takes a label in one go, and it can be undone. What is done at once is one step.
    await page.waitForTimeout(700);
    await page.keyboard.press('Backspace');
    assert.equal(await rows.getByRole('group', { name: 'baker' }).count(), 0);
    await page.keyboard.press('ControlOrMeta+z');
    await rows.getByRole('group', { name: 'baker' }).waitFor();
    await rows.getByRole('button', { name: 'Take out baker' }).click();
    await tryIt.getByLabel('Oven').selectOption('very hot');
    await tryIt.getByLabel('Minutes').fill('45');
    await tryIt.locator('.result').getByText('Bake it for 45 minutes [very hot]: The words you selected').waitFor();
    await page.screenshot({ path: `${OUT}snippet-build.png`, fullPage: true });
    // Another screen, and back: it is still there.
    await tab(t, 'Tags');
    await tab(t, 'Snippets');
    assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Recipe card');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '“Recipe card” is saved' }).waitFor();
    const made = parseJsonc(read(t, 'frontmatter.json'))['frontMatter.content.snippets']['Recipe card'];
    assert.deepEqual(made.fields.map((f) => [f.name, f.title, f.type]), [['minutes', 'Minutes', 'string'], ['oven', 'Oven', 'choice'], ['selection', 'Text', 'string']]);
    assert.match(read(t, 'frontmatter.json'), /\/\/ Shared with the VS Code extension/);
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nslowly');
    await page.keyboard.press('Shift+Home');
    await page.getByRole('button', { name: 'Insert snippet' }).click();
    await page.getByRole('button', { name: /^Recipe card/ }).click();
    await page.getByRole('dialog').getByLabel('Oven').selectOption('hot');
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.cm-content')?.textContent.includes('Bake it for 40 minutes [hot]: slowly'));
  },

  async 'build snippets: renamed, copied and deleted, and the rest of the file stays'(t) {
    const { page } = t;
    const all = () => parseJsonc(read(t, 'frontmatter.json'))['frontMatter.content.snippets'];
    const before = all();
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: 'Change Captioned image' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('Tip');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('group', { name: 'Problems' }).getByText('There already is a snippet').waitFor();
    await name.fill('2nd image');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Change 2nd image' }).waitFor();
    assert.deepEqual(all(), { Tip: before.Tip, '2nd image': before['Captioned image'], 'Video player': before['Video player'] });
    await page.getByRole('button', { name: 'Change Tip' }).click();
    await page.getByRole('button', { name: 'Make a copy' }).click();
    assert.equal(await name.inputValue(), 'Tip copy');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByRole('button', { name: 'Change Tip copy' }).click();
    assert.deepEqual(all()['Tip copy'], before.Tip);
    await page.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '“Tip copy” is deleted' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Change Tip copy' }).count(), 0);
    assert.deepEqual(all().Tip, before.Tip);
  },

  async 'change snippets: one in the text opens its form again'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\n\n');
    await page.getByRole('button', { name: 'Insert snippet' }).click();
    await page.getByRole('button', { name: /^Tip/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Kind').selectOption('Warning');
    await dialog.getByLabel('Text').fill("It's hot");
    await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
    // The cursor is at the end of it.
    const box = page.getByRole('group', { name: 'Snippet' });
    await box.getByText('Snippet: Tip').waitFor();
    await page.screenshot({ path: `${OUT}local-snippet-change.png` });
    await box.getByRole('button', { name: 'Change' }).click();
    assert.equal(await dialog.getByLabel('Kind').inputValue(), 'Warning');
    assert.equal(await dialog.getByLabel('Text').inputValue(), "It's hot");
    await dialog.getByLabel('Text').fill('It is very hot');
    await dialog.getByRole('button', { name: 'Change', exact: true }).click();
    await save(t);
    assert.match(read(t, LOAF), /\n> \*\*Warning:\*\* It is very hot\n?$/);
    // One that the extension put in, with its comments: they stay, and are not shown as text.
    writeFileSync(join(t.folder, LOAF), `${read(t, LOAF).trimEnd()}\n\n<!-- FM:Snippet:Start data:{"id":"Captioned image","fields":[{"name":"mediaUrl","value":"/images/loaf.svg"},{"name":"caption","value":"A loaf"}]} -->\n![](/images/loaf.svg)\n*A loaf*\n<!-- FM:Snippet:End -->\n`);
    await page.reload();
    await page.getByLabel('Title *').waitFor();
    await page.getByRole('button', { name: 'Markdown', exact: true }).click();
    const card = page.locator('.cm-card', { hasText: 'Captioned image' });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-snippet-card.png` });
    assert.equal(await page.locator('.cm-content').getByText('FM:Snippet').count(), 0);
    await card.getByRole('button', { name: 'Edit' }).click();
    await dialog.getByLabel('Caption').fill('Our loaf');
    await dialog.getByRole('button', { name: 'Change', exact: true }).click();
    await save(t);
    assert.match(read(t, LOAF), /"value":"Our loaf"\}\]\} -->\n!\[\]\(\/images\/loaf\.svg\)\n\*Our loaf\*\n<!-- FM:Snippet:End -->\n$/);
  },

  async 'text: a shortcode with a long text wraps, and shows only its values'(t) {
    const { page } = t;
    const long = 'Read more on: [How we built an oven that knows when the bread is done, with a thermometer and some patience](https://example.com/how-we-built-an-oven-that-knows-when-the-bread-is-done), and what we would do in another way the next time we make one';
    writeFileSync(join(t.folder, LOAF), `${read(t, LOAF).trimEnd()}\n\n{{< blockquote type="info" text="${long}" >}}\n\nWith {{< badge kind=new size = 12 label="${long}" >}} in a line.\n`);
    await openLoaf(t);
    await page.getByRole('button', { name: 'Markdown', exact: true }).click();
    const card = page.locator('.cm-card', { hasText: 'blockquote' });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-shortcode-long.png` });
    assert.equal(await card.locator('.cm-card-about').innerText(), `info · ${long}`);
    assert.equal(await page.locator('.cm-card', { hasText: 'badge' }).locator('.cm-card-about').innerText(), `new · 12 · ${long}`);
    assert.ok((await card.locator('.cm-card-about').boundingBox()).height > 35, 'more than one line');
    for (const width of [1360, 940, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.ok(await page.locator('.sheet .cm-scroller').evaluate((e) => e.scrollWidth <= e.clientWidth), `the text fits at ${width}`);
    }
  },

  async 'fill in snippets: the text shows what goes where, and an image can be chosen'(t) {
    const { page, context } = t;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: /^Captioned image/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Captioned image' });
    const result = dialog.locator('.result');
    await dialog.getByRole('heading', { name: 'Fill in “Captioned image”' }).waitFor();
    assert.equal(await result.innerText(), '![](Address)\n*Caption*');
    await dialog.getByText(/^Still empty.*Address, Caption\.$/).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.closest('[data-field]')?.dataset.field), 'mediaUrl');
    assert.equal(await result.locator('.now').innerText(), 'Address');
    await page.screenshot({ path: `${OUT}snippet-fill-empty.png` });
    // A marked place goes to its field.
    await result.getByText('Caption').click();
    await page.keyboard.type('Our loaf');
    assert.equal(await result.locator('.filled.now').innerText(), 'Our loaf');
    await dialog.getByRole('button', { name: 'Choose…' }).click();
    await pickFile(page.getByRole('dialog', { name: 'Choose an image or another file' }), /loaf\.svg/);
    await result.getByText('/images/loaf.svg').waitFor();
    assert.equal(await dialog.getByText(/^Still empty/).count(), 0);
    await page.screenshot({ path: `${OUT}snippet-fill-done.png` });
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'is copied' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '![](/images/loaf.svg)\n*Our loaf*');
    // Empty places are left out, and their names are not copied.
    await page.getByRole('button', { name: /^Captioned image/ }).click();
    await dialog.getByRole('button', { name: 'Copy', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '![]()\n**');
  },

  async 'build snippets: of the words that are selected in a page'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nMind the crust');
    await page.keyboard.press('Shift+Home');
    await page.getByRole('button', { name: 'Insert snippet' }).click();
    await page.getByRole('button', { name: 'Make one of the selected text' }).click();
    await page.getByRole('heading', { level: 1, name: 'New snippet' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Text', exact: true }).innerText(), 'Mind the crust');
    // Not without a question: it is work already.
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Change Tip' }).waitFor();
    // The same from the menu of a right-click, without any AI.
    await tab(t, 'Pages');
    await openLoaf(t);
    const crust = page.locator('.cm-line', { hasText: 'Mind the crust' });
    await crust.click({ clickCount: 3 });
    await crust.click({ button: 'right', position: { x: 20, y: 8 } });
    await page.evaluate(() => { const at = window.frontMatterMenu.labels().indexOf('Make a snippet of this…'); window.frontMatterMenu.run(at); });
    await page.getByRole('heading', { level: 1, name: 'New snippet' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Text', exact: true }).innerText(), 'Mind the crust');
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Cancel' }).click();
    // An address from before still goes to the snippets.
    await page.evaluate(() => history.pushState(null, '', location.href.replace(/view=snippets/, 'view=settings&panel=snippets')));
    await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Snippets' }).waitFor();
  },

  async 'review: the code of a script stays while I look at another part'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Scripts');
    await page.getByRole('button', { name: /^Count all words/ }).click();
    const code = page.getByLabel('Code', { exact: true });
    await page.getByText('Show the code').click();
    await code.fill('// mine');
    await part(t, 'Basics');
    await part(t, 'Scripts');
    await page.getByRole('button', { name: /^Count all words/ }).click();
    assert.equal(await code.inputValue(), '// mine');
    await page.getByRole('button', { name: 'Save the script' }).click();
    await page.getByText('Saved the script.').waitFor();
    assert.equal(read(t, 'scripts/count.mjs').trim(), '// mine');
  },

  async 'review: the chat gives each answer once, and what I wrote since is kept'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    for (const [n, word] of [[1, 'one'], [2, 'two'], [3, 'three']]) {
      await chat.getByLabel('Message').fill(word);
      await chat.getByRole('button', { name: 'Send' }).click();
      await page.waitForFunction((want) => (document.querySelector('[role="log"]')?.textContent.match(/Hello, world\./g) ?? []).length >= want, n);
      await page.waitForTimeout(300);
      assert.equal(((await chat.getByRole('log').innerText()).match(/Hello, world\./g) ?? []).length, n);
    }
  },

  async 'review: no screen is wider than a phone'(t) {
    const { page } = t;
    await page.setViewportSize({ width: 390, height: 800 });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    for (const name of ['Home', 'Pages', 'Calendar', 'Media', 'Tags', 'Site data', 'Snippets', 'Insights', 'Preview', 'Site settings']) {
      await tab(t, name);
      await page.waitForTimeout(250);
      assert.equal(await wide(), 0, `${name} is wider than the screen`);
      assert.equal(await page.getByRole('navigation', { name: 'Main' }).isVisible(), false, 'the menu is out of the way again');
    }
    await tab(t, 'Pages');
    await openLoaf(t);
    assert.equal(await wide(), 0, 'the editor is wider than the screen');
    await page.screenshot({ path: `${OUT}local-editor-phone.png` });
  },

  async 'review: a script in a folder without Git can be undone'(t) {
    const { page } = t;
    await openLoaf(t);
    await more(t, 'Make a social image');
    const dialog = page.getByRole('dialog');
    await dialog.getByText('country-loaf-social.png').first().waitFor();
    assert.ok(existsSync(join(t.folder, 'public/social/country-loaf-social.png')));
    await dialog.getByRole('button', { name: /^Undo/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(!existsSync(join(t.folder, 'public/social/country-loaf-social.png')));
  },

  async 'review: a part of a video, and a file that is gone'(t) {
    const ask = (path, headers) => t.page.evaluate(([p, h]) => fetch(p, { headers: h }).then(async (r) => ({ status: r.status, range: r.headers.get('content-range'), text: await r.text() })), [path, headers]);
    const repo = new URL(t.page.url()).searchParams.get('repo').split('/');
    const url = `/api/asset?owner=${repo[0]}&repo=${repo[1]}&path=public/videos/oven.mp4`;
    assert.deepEqual(await ask(url, { range: 'bytes=4-7' }), { status: 206, range: 'bytes 4-7/16', text: 'a re' });
    assert.equal((await ask(url, { range: 'bytes=99-' })).status, 416);
    assert.equal((await ask(url, {})).text, 'Not a real video');
    assert.equal((await ask(url.replace('oven', 'gone'), {})).status, 404);
  },

  async 'safety: only this app can use the server'(t) {
    const { origin } = t.app;
    assert.equal(await raw(origin, '/api/repos', {}), 403, 'no key');
    assert.equal(await raw(origin, '/api/repos', { cookie: 'fm_local=wrong' }), 403, 'wrong key');
    assert.equal(await raw(origin, '/api/repos', { cookie: t.cookie, host: 'evil.example' }), 403, 'another host name');
    assert.equal(await raw(origin, '/api/repos', { cookie: t.cookie }), 200);
    assert.equal(await raw(origin, '/open/nope', {}), 403);
    const call = (path, body, headers = {}) => fetch(`${origin}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { cookie: t.cookie, 'content-type': 'application/json', ...headers } });
    assert.equal((await call('/api/site', { repo: t.app.id })).status, 403, 'a write from another site');
    const own = { origin };
    // Paths that leave the folder, or that steer Git or a build, are refused.
    for (const path of ['../outside.md', '.git/config', '.github/workflows/deploy.yml', 'package.json', 'scripts/count.mjs', '/etc/passwd.md']) {
      const res = await call('/api/commit', { repo: t.app.id, files: [{ path, baseSha: null, content: 'x' }] }, own);
      assert.equal(res.status, 400, path);
    }
    assert.ok(!existsSync(join(t.folder, '..', 'outside.md')));
    assert.equal((await fetch(`${origin}/api/page?repo=${t.app.id}&path=${encodeURIComponent('../../etc/hosts.md')}`, { headers: { cookie: t.cookie } })).status, 400);
    assert.equal((await fetch(`${origin}/api/asset?repo=${t.app.id}&path=${encodeURIComponent('../x.png')}&sha=${'0'.repeat(40)}`, { headers: { cookie: t.cookie } })).status, 400);
    assert.equal((await fetch(`${origin}/api/site`, { method: 'POST', body: JSON.stringify({ repo: 'not-a-site' }), headers: { cookie: t.cookie, origin, 'content-type': 'application/json' } })).status, 404);
  },

  async 'write: the menu behind a slash, and more formatting'(t) {
    const { page } = t;
    await openLoaf(t);
    const text = page.locator('.cm-content');
    await text.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Half and/or whole\n');
    assert.equal(await page.locator('.cm-tooltip-autocomplete').count(), 0, 'not in a sentence');
    await page.keyboard.type('\n/');
    const menu = page.locator('.cm-tooltip-autocomplete');
    await menu.getByText('Table').waitFor();
    await page.screenshot({ path: `${OUT}local-slash.png` });
    await page.keyboard.type('tab');
    await menu.getByText('Heading 2').waitFor({ state: 'detached' });
    await page.waitForTimeout(120);
    await page.keyboard.press('Enter');
    await text.getByText('---').first().waitFor();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\nFeed it');
    await page.getByLabel('More formatting').click();
    await page.getByRole('button', { name: 'Task list' }).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Wrong');
    await page.keyboard.press('Shift+Home');
    await page.getByLabel('More formatting').click();
    await page.getByRole('button', { name: 'Strikethrough' }).click();
    await save(t);
    const after = read(t, LOAF);
    assert.match(after, /Half and\/or whole\n\n\|.*\|\n\|[ -|]+\|\n/);
    // The second Enter ended the list, and the marks go around the words only.
    assert.match(after, /- \[ \] Feed it\n+~~Wrong~~\s*$/);
    assert.ok(!after.includes('/tab'));
  },

  async 'check: says what is wrong, and goes there'(t) {
    const { page } = t;
    await openLoaf(t);
    const side = page.getByRole('group', { name: 'Side' });
    await page.getByLabel('Description *').fill('');
    await append(t, '\n\n![](/images/none.png) and [the terms](/journal/nowhere)\n\nThis bread ' + 'goes on and '.repeat(13) + 'ends.');
    await side.getByRole('button', { name: /^Check/ }).click();
    const panel = page.locator('.check');
    await panel.getByText(/description/i).first().waitFor();
    await panel.getByText(/none\.png/).first().waitFor();
    // What matters most is first, each kind under its own title, and a warning is not grey.
    assert.deepEqual((await panel.getByRole('region', { name: 'Findings' }).getByRole('heading').allInnerTexts()).map((h) => h.replace(/\s*\d+$/, '')).slice(0, 2), ['Needs fixing', 'Worth a look']);
    const look = panel.getByRole('group', { name: 'Worth a look' });
    await look.getByText(/^A sentence of 4\d words/).waitFor();
    const [warning, muted] = await look.getByRole('img').first().evaluate((el) => [getComputedStyle(el).color, getComputedStyle(document.querySelector('.check h3 .muted')).color]);
    assert.notEqual(warning, muted);
    await page.screenshot({ path: `${OUT}local-check.png`, fullPage: true });
    await panel.getByRole('button').filter({ hasText: /none\.png/ }).first().click();
    await page.waitForFunction(() => /none\.png/.test(getSelection().toString()));
    assert.match(await page.locator('.cm-found').first().innerText(), /none/);
    assert.match(await panel.locator('[aria-current]').innerText(), /none\.png/);
    // How it looks elsewhere follows what is typed.
    await panel.getByRole('region', { name: 'How others see it' }).getByText('Our country loaf, step by step').first().waitFor();
    await side.getByRole('button', { name: 'Details' }).click();
    await page.getByLabel('Description *').fill('A loaf for everyone.');
    await side.getByRole('button', { name: /^Check/ }).click();
    await panel.getByText('A loaf for everyone.').first().waitFor();
  },

  async 'templates: made of a page, and a new page starts as a copy'(t) {
    const { page } = t;
    await openLoaf(t);
    await more(t, 'Make a template of it…');
    const make = page.getByRole('dialog', { name: 'Make a template of this page' });
    await make.getByLabel('Name').fill('Our recipe');
    await make.getByText('.frontmatter/templates/Our-recipe.md').waitFor();
    await make.getByRole('button', { name: 'Make it' }).click();
    await make.waitFor({ state: 'detached' });
    const template = read(t, '.frontmatter/templates/Our-recipe.md');
    assert.match(template, /title: "?\{\{title\}\}"?\n/);
    assert.match(template, /date: "?\{\{now\}\}"?\n/);
    assert.match(template, /draft: true/);
    assert.match(template, /## The evening before/);
    await page.getByRole('button', { name: 'New page' }).first().click();
    const fresh = page.getByRole('dialog', { name: 'New page' });
    await fresh.getByLabel('What is it called?').fill('Spelt loaf');
    await fresh.getByLabel('Start with').selectOption('Our-recipe');
    await fresh.getByText(/A copy of this template, of the type “post”/).waitFor();
    await page.screenshot({ path: `${OUT}local-template-new.png` });
    await fresh.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Spelt loaf');
    await save(t);
    const made = read(t, 'content/journal/spelt-loaf.md');
    assert.match(made, new RegExp(`date: "?${new Date().getUTCFullYear()}-`));
    assert.match(made, /kind: Recipe/);
    assert.match(made, /## The evening before/);
    // And away with it.
    await page.getByRole('button', { name: 'New page' }).first().click();
    await fresh.getByLabel('Start with').selectOption('Our-recipe');
    page.once('dialog', (d) => d.accept());
    await fresh.getByRole('button', { name: 'Delete the template Our-recipe' }).click();
    await fresh.getByLabel('Start with').waitFor({ state: 'detached' });
    assert.ok(!existsSync(join(t.folder, '.frontmatter/templates/Our-recipe.md')));
  },

  async 'templates: the one a new page starts with is a setting'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    const start = page.getByRole('region', { name: 'New pages' }).getByLabel('Start with', { exact: true });
    // The list is part of the page, so it looks like the rest and can be used with a pointer.
    await start.click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}local-template-default.png` });
    await start.getByRole('option', { name: 'Post' }).click();
    assert.equal(await start.inputValue(), 'Post');
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('region', { name: 'Unsaved settings' }).waitFor({ state: 'detached' });
    assert.equal(parseJsonc(read(t, 'frontmatter.json'))['frontMatter.templates.default'], 'Post');
    await page.getByRole('button', { name: 'New page' }).first().click();
    const fresh = page.getByRole('dialog', { name: 'New page' });
    await fresh.getByText(/A copy of this template, of the type “post”/).waitFor();
    const from = fresh.getByLabel('Start with');
    assert.equal(templateOf(await from.inputValue()), 'Post');
    await from.click();
    await page.waitForTimeout(200);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: `${OUT}local-template-default-new.png` });
    await page.emulateMedia({ colorScheme: 'light' });
    // Escape is about the list, and not about the box it is in.
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await fresh.getByLabel('What is it called?').fill('Spelt loaf');
    await fresh.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Title *').waitFor();
    await page.locator('.cm-content').getByText('From the template.').waitFor();
    // Another kind of page, or another choice, goes before it.
    await page.getByRole('button', { name: 'New page' }).first().click();
    await fresh.getByText(/A copy of this template/).waitFor();
    const place = (name) => fresh.getByRole('group', { name: 'Where does it go?' }).getByRole('radio', { name, exact: true }).check();
    const kind = (name) => fresh.getByRole('group', { name: 'What kind of page is it?' }).getByRole('radio', { name, exact: true });
    // Only recipes go there, and the template is a post.
    await place('Recipes');
    await fresh.getByText(/A copy of this template/).waitFor({ state: 'detached' });
    assert.equal(await from.inputValue(), '');
    await place('Pages');
    await fresh.getByText(/A copy of this template/).waitFor();
    assert.ok(await kind('post').isChecked());
    await kind('recipe').check();
    assert.ok(await kind('recipe').isChecked());
    assert.equal(await from.inputValue(), '');
    // And who wants the template after all can choose it.
    await from.selectOption({ label: 'Post' });
    await fresh.getByText(/A copy of this template, of the type “post”/).waitFor();
  },

  async 'new page: inside another one, and a script runs after it is made'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('button', { name: 'chapter', exact: true }).click();
    await page.getByLabel('Inside the folder of another page').selectOption('Always');
    await page.getByLabel('Run a script for each new page').selectOption('Stamp it');
    await page.getByLabel('Run a script for each new page').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-type-new-pages.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    const config = parseJsonc(read(t, 'frontmatter.json'), [], { allowTrailingComma: true });
    assert.equal(config['frontMatter.custom.scripts'].at(-1).id, 'stamp-it');
    const type = config['frontMatter.taxonomy.contentTypes'].find((c) => c.name === 'chapter');
    assert.deepEqual([type.isSubContent, type.postScript], [true, 'stamp-it']);
    const start = async (title) => {
      await page.getByRole('button', { name: 'New page' }).first().click();
      const fresh = page.getByRole('dialog', { name: 'New page' });
      await fresh.getByLabel('What is it called?').fill(title);
      await fresh.getByRole('radio', { name: 'Pages' }).check();
      await fresh.getByRole('radio', { name: 'chapter' }).check();
      return fresh;
    };
    let fresh = await start('Chapter one');
    assert.deepEqual(await fresh.getByLabel('Inside which page?').locator('option').allInnerTexts(), ['The book (book)']);
    await fresh.getByText('content/pages/book/chapter-one.md').waitFor();
    await fresh.getByText(/“Stamp it” would run for it, but this folder is not trusted yet/).waitFor();
    await page.screenshot({ path: `${OUT}local-new-inside.png` });
    await fresh.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Trust this folder' }).click();
    await page.getByRole('button', { name: 'Trust this folder' }).waitFor({ state: 'detached' });
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    fresh = await start('Chapter two');
    await fresh.getByText('Then “Stamp it” runs for it.').waitFor();
    await fresh.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Title').first().waitFor();
    const two = 'content/pages/book/chapter-two.md';
    for (let i = 0; i < 50 && !(existsSync(join(t.folder, two)) && read(t, two).includes('stamped: yes')); i++) {
      await page.waitForTimeout(100);
    }
    assert.match(read(t, two), /stamped: yes/);
    // It had nothing to say, so nothing is in the way.
    await page.getByRole('dialog', { name: 'Stamp it' }).waitFor({ state: 'detached' });
    await page.getByText(/left as is: stamped/).waitFor();
  },

  async 'check: fields that are missing, do not fit, or have no place in the page type'(t) {
    const { page } = t;
    writeFileSync(join(t.folder, LOAF), `---\ntitle: Our loaf\ndescription: The bread we bake\ndate: soon\nkind: recipe\nminutes: "50"\ntags: [rye]\nauthor: Ann\nweight: 900\n---\n\nHello there.\n`);
    const other = join(t.folder, LOAF, '..', 'weighed.md');
    writeFileSync(other, '---\ntitle: Weighed\ndescription: x\ndate: 2026-11-18\nweight: 450\n---\n\nHi.\n');
    await openLoaf(t);
    // At the field itself.
    const minutes = page.locator('[data-field="minutes"]');
    assert.equal(await minutes.count(), 0, 'not shown while the kind is not one of the choices');
    const kind = page.locator('[data-field="kind"]');
    await kind.getByText(/“recipe” is not one of the choices/).waitFor();
    await kind.getByRole('button', { name: 'Use Recipe' }).click();
    await minutes.getByText('This should be a number.').waitFor();
    const side = page.getByRole('group', { name: 'Side' });
    await side.getByRole('button', { name: /^Check/ }).click();
    const panel = page.locator('.check');
    await panel.getByText(/Published on: “soon” is not a date/).waitFor();
    await panel.getByRole('listitem').filter({ hasText: 'Baking time' }).getByRole('button', { name: 'Use 50' }).click();
    await panel.getByText(/Baking time/).waitFor({ state: 'detached' });
    const type = panel.getByRole('region', { name: 'Page type' });
    await type.getByRole('group', { name: 'Not on this page yet' }).getByRole('button', { name: 'Cover' }).waitFor();
    await type.getByText(/author, weight/).waitFor();
    await page.screenshot({ path: `${OUT}local-check-type.png`, fullPage: true });
    // To the field.
    await panel.getByRole('button', { name: /“soon” is not a date/ }).click();
    await page.getByLabel('Published on').waitFor();
    await page.waitForFunction(() => document.activeElement?.closest('[data-field]')?.getAttribute('data-field') === 'date');
    await page.getByLabel('Published on').fill('2026-11-18');
    await save(t);
    assert.match(read(t, LOAF), /date: 2026-11-18\nkind: Recipe\nminutes: 50\n/);
    // The fields only this page has get a place.
    await page.getByRole('button', { name: /Add them to the page type/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Weight').waitFor();
    await page.screenshot({ path: `${OUT}local-check-add.png` });
    await dialog.getByRole('checkbox', { name: /Author/ }).uncheck();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    // Not by its label only: the window that goes away has a checkbox for it.
    const weight = page.getByRole('spinbutton', { name: 'Weight' });
    await weight.waitFor();
    assert.equal(await weight.inputValue(), '900');
    await page.getByText(/left as is: author\./).waitFor();
    const settings = read(t, 'frontmatter.json');
    assert.match(settings, /"name": "weight", "type": "number"/);
    assert.match(settings, /Shared with the VS Code extension/);
  },

  async 'ask: the line or the selection under a right-click goes to the chat'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).waitFor();
    const chat = page.getByRole('group', { name: 'Chat' });
    // The menu itself is the desktop app's: here is what it asks the page, and tells it.
    const label = () => page.evaluate(() => window.frontMatterMenu.labels());
    const run = () => page.evaluate(() => window.frontMatterMenu.run(1));
    const line = page.locator('.cm-line', { hasText: 'Mix flour and water' });
    await view(t, 'Focus');
    await line.click({ button: 'right' });
    assert.deepEqual(await label(), ['Change this line with AI…', 'Ask AI about this line']);
    assert.deepEqual(await label(), [], 'one click, one answer');
    // On a Mac that selected a word: again at the same place is still about the line.
    await page.waitForTimeout(300);
    await line.click({ button: 'right' });
    assert.deepEqual(await label(), ['Change this line with AI…', 'Ask AI about this line']);
    // A word that someone chose is a selection.
    await line.dblclick();
    await page.waitForTimeout(300);
    await line.click({ button: 'right' });
    assert.deepEqual(await label(), ['Change the selection with AI…', 'Ask AI about the selection', 'Make a snippet of this…']);
    await page.keyboard.press('End');
    await line.click({ button: 'right' });
    await label();
    await run();
    const about = chat.getByRole('list', { name: 'About' });
    await about.getByText('- Mix flour and water, and leave it alone').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Message');
    assert.match(await page.locator('.cm-found').first().innerText(), /Mix flour/);
    // A selection, with a right-click inside it.
    const first = page.locator('.cm-line', { hasText: 'Shape it' });
    await first.click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    const chosen = await page.evaluate(() => getSelection().toString());
    await first.click({ button: 'right', position: { x: 60, y: 10 } });
    assert.deepEqual(await label(), ['Change the selection with AI…', 'Ask AI about the selection', 'Make a snippet of this…']);
    await run();
    await about.getByRole('listitem').nth(1).waitFor();
    await page.screenshot({ path: `${OUT}local-ask.png` });
    await about.getByRole('button', { name: 'Leave this out' }).first().click();
    await chat.getByLabel('Message').fill('Make it shorter');
    const sent = page.waitForRequest((r) => r.method() === 'POST' && (r.postData() ?? '').includes('Make it shorter'));
    await chat.getByRole('button', { name: 'Send' }).click();
    const text = (await sent).postData();
    assert.ok(text.includes(JSON.stringify(`<part>\n${chosen}\n</part>\n\nMake it shorter`).slice(1, -1)) && !text.includes('<part>\\n- Mix'), text.slice(0, 900));
    await chat.locator('.chat-me blockquote').waitFor();
    assert.equal(await about.count(), 0);
    // Somewhere else there is nothing to ask.
    await page.getByLabel('Title *').count();
    await page.locator('.editor-head').click({ button: 'right', position: { x: 400, y: 20 } });
    assert.deepEqual(await label(), []);
  },

  async 'inline: the AI changes a line in the text, to keep or undo'(t) {
    const { page } = t;
    await openLoaf(t);
    const text = page.locator('.cm-content');
    const box = page.getByRole('group', { name: 'Change with AI' });
    const wish = box.getByLabel('What should change?');
    const line = page.locator('.cm-line', { hasText: 'Mix flour and' });
    const saveNow = async () => (await save(t), read(t, LOAF));
    const original = '- Mix flour and water, and leave it alone';
    const changed = '- Mix flour and cold water and leave it alone';
    await line.click({ button: 'right' });
    await page.evaluate(() => (window.frontMatterMenu.labels(), window.frontMatterMenu.run(0)));
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'What should change?');
    await page.screenshot({ path: `${OUT}local-inline-ask.png` });
    // Typing is for the box, not for the text around it.
    await page.keyboard.type('Say that it is cold');
    await page.keyboard.press('Enter');
    await box.getByRole('button', { name: 'Keep' }).waitFor();
    assert.equal(await page.locator('.cm-came').first().innerText(), 'cold ');
    assert.ok(await page.locator('.cm-gone').count() > 0);
    await page.screenshot({ path: `${OUT}local-inline.png` });
    // Undo brings back exactly what was there.
    await box.getByRole('button', { name: 'Undo' }).click();
    await box.waitFor({ state: 'detached' });
    assert.equal(await line.innerText(), original);
    // Another time with the keyboard, and kept.
    await line.click();
    await page.keyboard.press('ControlOrMeta+j');
    await box.getByRole('button', { name: 'Make shorter' }).click();
    await box.getByRole('button', { name: 'Try again' }).click();
    await box.getByRole('button', { name: 'Keep' }).click();
    await box.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.cm-gone, .cm-came').count(), 0);
    const kept = await saveNow();
    assert.ok(kept.includes(`\n${changed}\n`) && !kept.includes(original), kept);
    // A tool that repeats the mark of the list does not get it in twice.
    await line.click();
    await page.keyboard.press('ControlOrMeta+j');
    await wish.fill('marked');
    await page.keyboard.press('Enter');
    await box.getByRole('button', { name: 'Keep' }).click();
    assert.equal(await line.innerText(), changed.replace('cold', 'cold cold'));
    await page.keyboard.press('ControlOrMeta+z');
    // The undo of the editor knows it too.
    await line.click();
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await line.innerText(), original);
    // It can be stopped, and what comes back after that is not used. Text elsewhere can be written meanwhile.
    await page.keyboard.press('ControlOrMeta+j');
    await wish.fill('hang');
    await page.keyboard.press('Enter');
    await box.getByText('Working…').waitFor();
    await page.locator('.cm-line', { hasText: 'Shape it' }).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Eat it warm.');
    assert.equal(await box.count(), 1);
    await box.getByRole('button', { name: 'Stop' }).click();
    await box.waitFor({ state: 'detached' });
    // An answer without a new text changes nothing.
    await line.click();
    await page.keyboard.press('ControlOrMeta+j');
    await wish.fill('nonsense');
    await page.keyboard.press('Enter');
    await box.getByText('The tool gave no usable answer.').waitFor();
    await page.keyboard.press('Escape');
    await box.waitFor({ state: 'detached' });
    assert.equal(await line.innerText(), original);
    // On an empty line it writes something new.
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\n');
    await page.getByRole('button', { name: 'Change with AI' }).click();
    await wish.fill('An ending');
    await box.getByRole('button', { name: 'Write' }).click();
    await box.getByRole('button', { name: 'Keep' }).click();
    assert.match(await saveNow(), /Eat it warm\.\n+Something new\.\s*$/);
    assert.ok((await text.innerText()).includes(original));
  },

  async 'inline: a slash asks the AI for something on that line'(t) {
    const { page } = t;
    await openLoaf(t);
    const box = page.getByRole('group', { name: 'Change with AI' });
    const menu = page.locator('.cm-tooltip-autocomplete');
    const options = menu.getByRole('option');
    const line = page.locator('.cm-line', { hasText: 'Mix flour and' });
    const original = '- Mix flour and water, and leave it alone';
    const changed = '- Mix flour and cold water and leave it alone';
    // At once, with the wish behind the words of the line.
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' /ai make it cold', { delay: 15 });
    await options.filter({ hasText: 'make it cold' }).waitFor();
    assert.equal(await options.count(), 1);
    await page.screenshot({ path: `${OUT}local-slash-ai.png` });
    await page.keyboard.press('Enter');
    await box.getByRole('button', { name: 'Keep' }).waitFor();
    await box.getByText('make it cold').waitFor();
    await box.getByRole('button', { name: 'Undo' }).click();
    assert.equal(await line.innerText(), original);
    // Enter right behind it, before the menu is there, does the same.
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' /ai make it cold');
    await page.keyboard.press('Enter');
    await box.getByRole('button', { name: 'Keep' }).click();
    await box.waitFor({ state: 'detached' });
    assert.equal(await line.innerText(), changed);
    // From the menu: behind words it is only about the line.
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' /');
    await options.nth(1).waitFor();
    assert.deepEqual(await menu.locator('.cm-completionLabel').allInnerTexts(), ['Change this line with AI', 'Ask AI about this line']);
    await page.screenshot({ path: `${OUT}local-slash-line.png` });
    await options.nth(1).click();
    const chat = page.getByRole('group', { name: 'Chat', exact: true });
    await chat.getByRole('list', { name: 'About' }).getByText('Mix flour and cold water').waitFor();
    assert.equal(await line.innerText(), changed);
    // A slash between words is only that.
    await line.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' and / or');
    assert.equal(await menu.count(), 0);
    assert.equal(await line.innerText(), `${changed} and / or`);
    // On an empty line, with the blocks, and the box asks what to write.
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\n/');
    await options.nth(3).waitFor();
    assert.equal(await menu.locator('.cm-completionLabel').first().innerText(), 'Write with AI');
    await page.keyboard.type('ai');
    await options.filter({ hasText: 'Write with AI' }).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'What should change?');
    await page.keyboard.type('An ending');
    await page.keyboard.press('Enter');
    await box.getByRole('button', { name: 'Keep' }).click();
    // Something new is seen while it is written, and is not in the text before it is whole.
    await box.waitFor({ state: 'detached' });
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\n/ai write a paragraph about ovens slowly');
    await page.keyboard.press('Enter');
    await box.locator('.ai-writing strong').getByText('first').waitFor();
    await box.getByText('Writing…').waitFor();
    // Also at the end of the page it is in sight, above the bar with the number of words.
    await page.waitForFunction(() => {
      const [status, foot] = ['.ai-inline [role=status]', '.writing-foot'].map((s) => document.querySelector(s)?.getBoundingClientRect());
      return status && foot && status.bottom <= foot.top;
    });
    assert.equal(await page.locator('.cm-line', { hasText: 'half' }).count(), 0);
    await page.screenshot({ path: `${OUT}local-slash-writing.png` });
    await box.getByRole('button', { name: 'Keep' }).click();
    await page.locator('.cm-line', { hasText: 'half and the second.' }).waitFor();
    // In code it is text.
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('\n\n```\n/ai run');
    await page.keyboard.press('Enter');
    assert.equal(await box.count(), 0);
    await save(t);
    const saved = read(t, LOAF);
    assert.match(saved, /Something new\.\n+The \*\*first\*\* half and the second\.\n+```\n\/ai run\n/);
    assert.equal(saved.match(/\/ai/g).length, 1);
  },

  async 'find: words in the page, and something else in their place'(t) {
    const { page } = t;
    await openLoaf(t);
    const bar = page.getByRole('search', { name: 'Find in this page' });
    const count = bar.getByRole('status');
    const say = (words) => count.filter({ hasText: words }).waitFor();
    const text = page.locator('.cm-content');
    await page.keyboard.press('ControlOrMeta+f');
    await bar.getByLabel('Find', { exact: true }).fill('the');
    await say(/^1 of \d+$/);
    const all = Number((await count.innerText()).split(' ').at(-1));
    assert.equal(await page.locator('.cm-match').count(), all);
    assert.equal(await page.locator('.cm-match-now').count(), 1);
    await page.screenshot({ path: `${OUT}local-find.png` });
    // Around, in both directions, while the typing stays in the bar.
    await page.keyboard.press('Shift+Enter');
    await say(`${all} of ${all}`);
    await page.keyboard.press('Enter');
    await say(`1 of ${all}`);
    await bar.getByRole('button', { name: 'Capitals count' }).click();
    await bar.getByRole('button', { name: 'Whole words only' }).click();
    await page.waitForFunction((n) => Number(document.querySelector('.find-count').textContent.split(' ').at(-1)) < n, all);
    await bar.getByRole('button', { name: 'Capitals count' }).click();
    // One, and then all of them. The undo of the page brings them back.
    await bar.getByLabel('Find', { exact: true }).fill('salt');
    await say('1 of 1');
    await bar.getByLabel('Replace with').fill('sea salt');
    await bar.getByRole('button', { name: 'Replace', exact: true }).click();
    await text.getByText('Add the starter and sea salt before bed').waitFor();
    await bar.getByLabel('Find', { exact: true }).fill('two');
    await bar.getByLabel('Replace with').fill('3');
    await bar.getByRole('button', { name: 'Replace all' }).click();
    await say('Replaced 2');
    assert.ok(!/two/.test(await text.innerText()));
    await text.click();
    await page.keyboard.press('ControlOrMeta+z');
    await text.getByText('by two hours').waitFor();
    await bar.getByLabel('Find', { exact: true }).fill('nowhere at all');
    await say('Not found');
    // What is selected is what it starts with.
    await text.getByText('Shape it').dblclick({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+f');
    await page.waitForFunction(() => document.querySelector('.find-bar input').value === 'Shape', null, { timeout: 3000 });
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.cm-match').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('cm-content')), true);
  },

  async 'find: in all pages, shown before it changes, and taken back'(t) {
    const { page } = t;
    const starter = 'content/journal/keeping-a-starter.md';
    writeFileSync(join(t.folder, starter), `${read(t, starter)}\nOur flour is [flour](/flour) from flour.example.\n`);
    await page.reload();
    await openLoaf(t);
    const [loaf, other] = [read(t, LOAF), read(t, starter)];
    await page.keyboard.press('ControlOrMeta+f');
    const bar = page.getByRole('search', { name: 'Find in this page' });
    await bar.getByLabel('Find', { exact: true }).fill('flour');
    await bar.getByRole('button', { name: 'All pages…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Find and replace in all pages' });
    await dialog.getByLabel('Replace with').fill('spelt');
    const row = dialog.locator('.replace-list > ul > li');
    const loafRow = row.filter({ hasText: 'Our country loaf' });
    await loafRow.locator('ins').first().waitFor();
    assert.equal(await dialog.locator('.replace-hits del').filter({ hasText: /^flour$/i }).count() > 2, true);
    await page.screenshot({ path: `${OUT}local-replace-all.png` });
    // Another page is left out, and only that one.
    await row.filter({ hasText: 'starter' }).filter({ hasNotText: 'Our country loaf' }).first().getByRole('checkbox').uncheck();
    const go = dialog.getByRole('button', { name: /^Replace in/ });
    await go.click();
    await dialog.getByText(/^Replaced in/).waitFor();
    // A name that is chosen from a list is not a text.
    assert.equal(read(t, LOAF), loaf.replace('Mix flour', 'Mix spelt'));
    assert.equal(read(t, starter), other);
    await dialog.getByRole('button', { name: 'Undo' }).click();
    await dialog.getByText(/as before/).waitFor();
    assert.equal(read(t, LOAF), loaf);
    // All of them now, and addresses stay as they are.
    await row.filter({ hasText: 'starter' }).filter({ hasNotText: 'Our country loaf' }).first().getByRole('checkbox').check();
    await go.click();
    await dialog.getByText(/^Replaced in/).waitFor();
    assert.ok(read(t, starter).includes('is [spelt](/flour) from'), read(t, starter));
    await dialog.getByRole('button', { name: 'Close' }).click();
    // The page that is open has it too.
    await page.locator('.cm-content').getByText('Mix spelt and water').waitFor();
  },

  async 'image: details of my own, and in a snippet'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Image details');
    await page.getByRole('button', { name: 'Own details for images' }).click();
    const kind = page.getByRole('region', { name: 'Images' });
    await kind.getByLabel('Title', { exact: true }).last().pressSequentially('Taken by');
    assert.equal(await kind.getByLabel('Name', { exact: true }).last().inputValue(), 'takenBy');
    await kind.getByRole('button', { name: 'Add a detail' }).click();
    await kind.getByLabel('Title', { exact: true }).last().fill('Notes');
    await kind.getByLabel('Size').last().selectOption('More lines');
    await page.screenshot({ path: `${OUT}local-media-types.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
    const settings = read(t, 'frontmatter.json');
    assert.match(settings, /Shared with the VS Code extension/);
    assert.match(settings, /"name": "takenBy"/);
    // Under Media.
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    await page.getByRole('button', { name: 'loaf.svg' }).click();
    const side = page.locator('.media-side');
    await side.getByLabel('Taken by').fill('Ann');
    await side.getByLabel('Notes').fill('One\nTwo');
    await page.screenshot({ path: `${OUT}local-media-own.png` });
    await side.getByRole('button', { name: 'Save details' }).click();
    await side.getByText('Saved.').waitFor();
    const saved = () => JSON.parse(read(t, '.frontmatter/database/mediaDb.json')).public.images;
    assert.deepEqual(saved()['loaf.svg'], { takenBy: 'Ann', notes: 'One\nTwo' });
    assert.equal(saved()['morning.svg'].alt, 'The sun coming up');
    // A snippet with a blank of that name is filled in.
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: 'Change Captioned image' }).click();
    const text = page.locator('.cm-content');
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' by ');
    await page.getByRole('button', { name: 'Taken by' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText(/is saved\. It is under/).waitFor();
    assert.match(read(t, 'frontmatter.json'), /\[\[&?takenBy\]\]/);
    await tab(t, 'Media');
    await page.getByRole('navigation', { name: 'Folder' }).getByRole('button', { name: 'images' }).waitFor();
    await page.getByRole('button', { name: 'loaf.svg' }).click();
    await side.getByRole('button', { name: 'Copy as snippet' }).click();
    await page.getByRole('dialog').locator('pre').getByText(/by Ann/).waitFor();
  },

  async 'image: details, where it is used, and another name'(t) {
    const { page } = t;
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    await page.getByRole('button', { name: 'loaf.svg' }).click();
    const dialog = page.locator('.media-side');
    const used = dialog.getByRole('region', { name: 'Used in' });
    await used.getByText('Our country loaf').waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Crop' }).count(), 0, 'an SVG has no pixels to cut');
    await dialog.getByLabel(/^What is in the picture/).fill('A round loaf');
    // It does not close over details that are not saved.
    page.once('dialog', (d) => d.dismiss());
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.getByRole('button', { name: 'Save details' }).click();
    await dialog.getByText('Saved.').waitFor();
    assert.equal(JSON.parse(read(t, '.frontmatter/database/mediaDb.json')).public.images['loaf.svg'].alt, 'A round loaf');
    await page.screenshot({ path: `${OUT}local-image.png` });
    await dialog.getByRole('button', { name: 'Rename' }).click();
    const rename = page.getByRole('dialog', { name: 'Rename loaf.svg' });
    await rename.getByLabel('Name').fill('country');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await page.getByRole('complementary', { name: 'country.svg' }).waitFor();
    assert.ok(existsSync(join(t.folder, 'public/images/country.svg')) && !existsSync(join(t.folder, 'public/images/loaf.svg')));
    assert.match(read(t, LOAF), /cover: \/images\/country\.svg/);
    assert.match(read(t, LOAF), /!\[A round loaf with three cuts\]\(\/images\/country\.svg\)/);
    assert.equal(JSON.parse(read(t, '.frontmatter/database/mediaDb.json')).public.images['country.svg'].alt, 'A round loaf');
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: /^Delete/ }).getByText('1 file still shows this image').waitFor();
    await page.getByRole('dialog', { name: /^Delete/ }).getByRole('button', { name: 'Cancel' }).click();
    await used.getByRole('button', { name: /Our country loaf/ }).click();
    await page.getByLabel('Title *').waitFor();
  },

  async 'media: sound and PDFs are there too'(t) {
    const { page } = t;
    await tab(t, 'Media');
    await page.getByLabel('Upload').setInputFiles([{ name: 'Price list.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') }, { name: 'talk.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3') }]);
    await page.getByText('Added 2 files.').waitFor();
    assert.ok(existsSync(join(t.folder, 'public/Price-list.pdf')) && existsSync(join(t.folder, 'public/talk.mp3')));
    await page.getByRole('button', { name: 'Price-list.pdf' }).click();
    const side = page.getByRole('complementary', { name: 'Price-list.pdf' });
    assert.equal(await side.getByLabel(/What is in the picture/).count(), 0);
    await page.screenshot({ path: `${OUT}local-media-pdf.png` });
    await side.getByRole('button', { name: 'Open', exact: true }).click();
    await page.waitForTimeout(200);
    assert.match(t.launched.at(-1).args.join(' '), /public\/Price-list\.pdf$/);
    await page.getByRole('button', { name: 'talk.mp3' }).click();
    await page.locator('audio').waitFor();
    await page.screenshot({ path: `${OUT}local-media-audio.png` });
    const types = await page.evaluate(async () => {
      const src = document.querySelector('audio').getAttribute('src');
      const get = async (path) => (await fetch(src.replace('talk.mp3', path))).headers.get('content-type');
      return [await get('talk.mp3'), await get('Price-list.pdf')];
    });
    assert.deepEqual(types, ['audio/mpeg', 'application/pdf']);
    // Anything else can be a program, so it is not opened.
    const refused = await page.evaluate(async () => (await fetch('/api/local/show', { method: 'POST', body: JSON.stringify({ repo: new URLSearchParams(location.search).get('repo').split('/')[1], path: 'package.json', open: true }) })).status);
    assert.ok([400, 404].includes(refused));
    // In a page it is a link, and it follows when the file gets another name.
    await tab(t, 'Pages');
    await openLoaf(t);
    await append(t, '\n\n');
    await page.getByRole('button', { name: 'Insert image' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Search media').fill('price');
    await dialog.getByRole('button', { name: 'Price-list.pdf' }).click();
    await dialog.getByRole('button', { name: 'Use this PDF' }).click();
    const add = page.getByRole('dialog', { name: 'Add this PDF' });
    await add.getByLabel('Text of the link').fill('Our prices');
    await add.getByRole('button', { name: 'Insert' }).click();
    await save(t);
    assert.match(read(t, LOAF), /\n\[Our prices\]\(\/Price-list\.pdf\)/);
    await tab(t, 'Media');
    await page.getByRole('button', { name: 'Price-list.pdf' }).click();
    await side.getByRole('button', { name: 'Rename' }).click();
    await page.getByRole('dialog').getByLabel('Name').fill('prices');
    await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
    await page.getByRole('dialog').getByText('It is now prices.pdf. Updated in 1 file.').waitFor();
    assert.match(read(t, LOAF), /\(\/prices\.pdf\)/);
    // The field for an image still offers only images.
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('button', { name: 'Choose image' }).or(page.getByRole('button', { name: 'Replace', exact: true })).first().click();
    await page.getByRole('dialog').getByRole('list', { name: 'Folders' }).waitFor();
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: /prices\.pdf|talk\.mp3/ }).count(), 0);
  },

  async 'pull request: asked once, sent, looked at, accepted, and back'(t) {
    const { page, hub } = t;
    const on = () => git(t.folder, 'branch', '--show-current').trim();
    const remote = join(t.folder, '..', 'site.git');
    const status = page.getByRole('region', { name: 'Review', exact: true });
    const again = async () => {
      // Coming back from GitHub, a while after it was last asked.
      await page.waitForTimeout(5100);
      await page.evaluate(() => dispatchEvent(new Event('focus')));
    };
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    let form = await publishing(t);
    const question = page.getByRole('region', { name: 'Do you want reviews?' });
    await question.waitFor();
    await form.getByRole('button', { name: 'Publish 1 change' }).waitFor();
    await page.screenshot({ path: `${OUT}local-review-ask.png` });
    await question.getByRole('button', { name: 'Review changes first' }).click();
    await question.waitFor({ state: 'detached' });
    assert.equal(parseJsonc(read(t, 'frontmatter.json'))['frontMatter.git.review'], true);
    await page.getByRole('heading', { level: 1, name: 'Send your changes for review' }).waitFor();
    await form.getByLabel('Include frontmatter.json').waitFor();
    await form.getByLabel('What did you change?').fill('Summer loaf');
    await form.getByLabel('For who looks at it').fill('Is the tone right?');
    await page.screenshot({ path: `${OUT}local-review-send.png` });
    await form.getByRole('button', { name: 'Send for review' }).click();
    await status.getByText('Waiting for review').waitFor();
    await page.getByRole('main').getByText('Sent for review.').waitFor();
    assert.equal(on(), 'review/summer-loaf');
    assert.partialDeepStrictEqual(hub.read()[0], { title: 'Summer loaf', body: 'Is the tone right?', base: 'main' });
    assert.doesNotMatch(git(remote, 'show', `main:${LOAF}`), /For the summer/);
    assert.equal(await status.getByRole('link', { name: 'Open #11 on GitHub' }).getAttribute('href'), 'https://github.com/acme/site/pull/11');
    // Someone wants something else.
    hub.change(11, { latestReviews: [{ author: { login: 'bo' }, state: 'CHANGES_REQUESTED' }], comments: [{}], statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] });
    await again();
    await status.getByText('bo asked for changes.').waitFor();
    await status.getByText('There is 1 comment on it.').waitFor();
    await page.screenshot({ path: `${OUT}local-review-changes.png` });
    await tab(t, 'Pages');
    await page.getByLabel('Your site online').getByText('Changes asked for').waitFor();
    await openLoaf(t);
    await append(t, ' Or the winter.');
    await save(t);
    form = await publishing(t);
    await form.getByRole('button', { name: 'Add 1 change to the review' }).click();
    await page.getByRole('main').getByText('Added to the review.').waitFor();
    assert.match(git(remote, 'show', `review/summer-loaf:${LOAF}`), /Or the winter/);
    assert.equal(hub.read().length, 1);
    // It is in, and the next change starts from there.
    hub.squash(11);
    await again();
    await status.getByText('Accepted').waitFor();
    await page.screenshot({ path: `${OUT}local-review-accepted.png` });
    await status.getByRole('button', { name: 'Go back to “main”' }).click();
    await page.getByRole('button', { name: 'Branch: main' }).waitFor();
    await status.waitFor({ state: 'detached' });
    await page.getByLabel('Your site online').getByText('Everything is online').waitFor();
    assert.equal(on(), 'main');
    assert.match(read(t, LOAF), /Or the winter/);
    assert.equal(git(t.folder, 'branch', '--list', 'review/*').trim(), '');
    // It was answered, so nobody is asked again.
    assert.equal(await question.count(), 0);
  },

  async 'pull request: without the tool of GitHub it is finished there'(t) {
    const { page, hub } = t;
    hub.signOut();
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    const form = await publishing(t);
    assert.equal(await form.getByLabel('What did you change?').getAttribute('placeholder'), 'Change “Our country loaf, step by step”');
    await form.getByRole('button', { name: 'Send for review' }).click();
    await page.getByRole('main').getByText('Sent to GitHub.').waitFor();
    const status = page.getByRole('region', { name: 'Review', exact: true });
    await status.getByText('is not signed in').waitFor();
    assert.match(await status.getByRole('link', { name: 'Open the review on GitHub' }).getAttribute('href'), /^https:\/\/github\.com\/acme\/site\/compare\/main\.\.\.review\/change-our-country-loaf-step-by-step\?expand=1/);
    // All of it is sent, so there is nothing to press for that here.
    assert.equal(await form.getByRole('button', { name: 'Send for review' }).count(), 0);
    await page.screenshot({ path: `${OUT}local-review-by-hand.png` });
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}local-review-by-hand-390.png` });
    await page.setViewportSize({ width: 1360, height: 860 });
    await status.getByRole('button', { name: 'Work on something else' }).or(status.getByRole('button', { name: 'Go back to “main”' })).click();
    await page.getByRole('button', { name: 'Branch: main' }).waitFor();
    // Still there for when it is opened: only the folder moved.
    assert.match(git(t.folder, 'show', `review/change-our-country-loaf-step-by-step:${LOAF}`), /For the summer/);
    assert.doesNotMatch(read(t, LOAF), /For the summer/);
  },

  async 'settings: the sections of a form are under its name, with the one in view'(t) {
    const { page } = t;
    await tab(t, 'Settings');
    const list = page.getByRole('list', { name: 'Sections of Basics' });
    const now = (name) => list.locator('[aria-current="location"]').filter({ hasText: name }).waitFor();
    await now('The site');
    assert.deepEqual(await list.getByRole('button').allInnerTexts(), ['The site', 'New pages', 'Dates and drafts', 'Search engines']);
    const heading = (name) => page.locator('.settings-panel').getByRole('heading', { level: 2, name });
    for (const name of ['Dates and drafts', 'Search engines', 'New pages']) {
      await list.getByRole('button', { name }).click();
      await now(name);
      await page.waitForTimeout(700);
      await now(name);
      assert.ok(await heading(name).evaluate((h) => { const { top, bottom } = h.getBoundingClientRect(); return top > 60 && bottom < innerHeight; }), `${name} is in view`);
    }
    // By scrolling, each of them has its turn.
    await page.mouse.move(900, 500);
    await page.mouse.wheel(0, -5000);
    await now('The site');
    await page.waitForFunction(() => scrollY === 0);
    const seen = [];
    // There is little to scroll here, so in small steps, and each one only when the one before it is on the screen.
    const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (let y = 0; y < end + 10; y += 10) {
      await page.evaluate((to) => new Promise((done) => (scrollTo({ top: to, behavior: 'instant' }), requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done))))), y);
      const name = await list.locator('[aria-current="location"]').innerText();
      if (seen.at(-1) !== name) {
        seen.push(name);
        if (name === 'New pages') await page.screenshot({ path: `${OUT}local-settings-sections.png` });
      }
    }
    assert.deepEqual(seen, ['The site', 'New pages', 'Dates and drafts', 'Search engines']);
    // In a long list, the one in view is in the list too.
    await part(t, 'All settings');
    const all = page.getByRole('list', { name: 'Sections of All settings' });
    await all.getByRole('button').first().waitFor();
    const sections = await all.getByRole('button').allInnerTexts();
    assert.equal(new Set(sections).size, sections.length, 'each section has a name of its own');
    assert.deepEqual(sections.slice(-3), ['Other', 'Only in this app', 'Not recognized']);
    await page.getByRole('region', { name: 'Not recognized' }).getByText('frontMatter.old.thing').waitFor();
    await page.getByRole('region', { name: 'Only in this app' }).getByText('Someone looks at changes').waitFor();
    await all.getByRole('button').last().click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}local-settings-sections-all.png` });
    assert.ok(await all.locator('[aria-current="location"]').evaluate((b) => { const { bottom } = b.getBoundingClientRect(); return bottom <= b.closest('nav').getBoundingClientRect().bottom && bottom < innerHeight; }), 'the one in view is in the list');
    await part(t, 'Folders');
    await all.waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('list', { name: /^Sections of/ }).count(), 0);
  },

  async 'app settings: a menu with every section, and the one in view'(t) {
    const { page } = t;
    await page.keyboard.press('ControlOrMeta+,');
    const menu = page.getByRole('navigation', { name: 'Part of the preferences' });
    const now = (name) => menu.locator('[aria-current="location"]').filter({ hasText: name }).waitFor();
    await now('Colors');
    // The updates are only there in the window itself.
    const names = ['Colors', 'Text size', 'Saving', 'Corrections', 'My words', 'Your sites', 'Updates', 'This computer', 'Usage count'];
    assert.deepEqual((await menu.getByRole('button').allInnerTexts()).map((n) => n.trim()), names);
    assert.deepEqual(await menu.getByRole('group').evaluateAll((all) => all.map((g) => g.getAttribute('aria-label'))), ['Appearance', 'Writing', 'The app']);
    await page.screenshot({ path: `${OUT}local-app-settings-menu.png` });
    for (const name of ['Updates', 'Usage count', 'Corrections', 'This computer', 'Colors']) {
      await menu.getByRole('button', { name }).click();
      await page.waitForTimeout(700);
      await now(name);
      assert.ok(await page.locator('.settings-panel').getByRole('heading', { level: 2, name }).evaluate((h) => { const { top, bottom } = h.getBoundingClientRect(); return top > 60 && bottom < innerHeight; }), `${name} is in view`);
    }
    // Without corrections there are no words for them.
    await page.getByLabel(/Look at spelling and grammar/).uncheck();
    await menu.getByRole('button', { name: 'My words' }).waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 480, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'it fits');
    await page.screenshot({ path: `${OUT}local-app-settings-menu-480.png` });
  },

  async 'pull request: no is remembered here, and the setting turns it on'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    await publishing(t);
    const question = page.getByRole('region', { name: 'Do you want reviews?' });
    await question.getByRole('button', { name: 'Publish directly' }).click();
    await question.waitFor({ state: 'detached' });
    await page.reload();
    await page.getByRole('form', { name: 'Publish' }).getByRole('button', { name: 'Publish 1 change' }).waitFor();
    assert.equal(await question.count(), 0);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${LOAF}`);
    await tab(t, 'Settings');
    await part(t, 'Reviews');
    await page.getByLabel('Someone looks at changes before they are online').check();
    await page.screenshot({ path: `${OUT}local-review-setting.png` });
    await page.getByRole('region', { name: 'Unsaved settings' }).getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Review and send' }).waitFor();
    // Off is what it is without the setting, so nothing of it stays in the file.
    assert.equal(parseJsonc(read(t, 'frontmatter.json'))['frontMatter.git.review'], true);
    // As someone who never answered the question on this computer.
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('publish-directly')).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
    const box = page.getByLabel('Someone looks at changes before they are online');
    await box.waitFor();
    await box.uncheck();
    assert.equal(await box.isChecked(), false);
    await page.getByRole('region', { name: 'Unsaved settings' }).getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    await page.getByRole('button', { name: 'Review and publish' }).waitFor();
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), `M ${LOAF}`);
    // It was turned off here, which is an answer.
    await publishing(t);
    await page.getByRole('form', { name: 'Publish' }).getByRole('button', { name: 'Publish 1 change' }).waitFor();
    assert.equal(await question.count(), 0);
    assert.equal(await box.count(), 0);
  },

  async 'reviews: read one of someone else, ask for changes, approve and merge'(t) {
    const { page, hub } = t;
    const remote = join(t.folder, '..', 'site.git');
    const other = hub.open('bo/summer', 'Loaf for the summer', (copy) => {
      writeFileSync(join(copy, LOAF), `${readFileSync(join(copy, LOAF), 'utf8')}\nLess water in the summer.\n\n![A loaf](summer.png)\n`);
      writeFileSync(join(copy, 'content/journal/kefir.md'), '---\ntitle: Kefir at home\n---\n\nStart small.\n');
      mkdirSync(join(copy, 'public/images'), { recursive: true });
      writeFileSync(join(copy, 'public/images/summer.png'), PNG);
    }, {
      body: 'For **next week**.\n\n![tracker](https://elsewhere.example/x.png)', reviewRequests: [{ login: 'ann' }],
      comments: [{ author: { login: 'cy' }, body: 'I like it.', createdAt: '2026-12-29T10:00:00Z' }],
      inline: [{ user: { login: 'cy' }, body: 'How much less?', path: LOAF, line: 20, created_at: '2026-12-29T11:00:00Z' }],
      statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }],
    });
    hub.open('bo/later', 'An idea for later', (copy) => writeFileSync(join(copy, 'content/journal/later.md'), 'Later\n'), { isDraft: true });
    const before = git(t.folder, 'rev-parse', 'HEAD');
    await page.reload();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Reviews\s*1$/ }).click();
    await page.getByRole('region', { name: 'Others' }).getByText('Not finished').waitFor();
    await page.screenshot({ path: `${OUT}local-reviews.png` });
    await page.getByRole('region', { name: 'Waiting for you' }).getByRole('button', { name: /Loaf for the summer/ }).click();
    const file = page.getByRole('region', { name: LOAF });
    await file.getByText('Less water in the summer.').waitFor();
    await file.getByText('How much less?').waitFor();
    await page.getByRole('region', { name: 'What people said' }).getByText('I like it.').waitFor();
    assert.equal(await page.locator('main img[src*="elsewhere"]').count(), 0);
    await page.screenshot({ path: `${OUT}local-review-one.png`, fullPage: true });
    await file.getByRole('button', { name: 'How it reads' }).click();
    const picture = file.getByRole('img', { name: 'A loaf' });
    await picture.waitFor();
    await page.waitForFunction((img) => img.complete && img.naturalWidth === 1, await picture.elementHandle());
    await page.screenshot({ path: `${OUT}local-review-reads.png` });
    await page.getByRole('button', { name: /kefir\.md/ }).click();
    await page.getByRole('heading', { level: 2, name: 'Kefir at home' }).waitFor();
    await page.getByRole('button', { name: /summer\.png/ }).click();
    await page.getByRole('img', { name: /summer\.png, it becomes/ }).waitFor();
    // Nothing of it is in the folder.
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.equal(git(t.folder, 'rev-parse', 'HEAD'), before);
    const form = page.getByRole('form', { name: 'Your answer' });
    assert.ok(await form.getByRole('button', { name: 'Ask for changes' }).isDisabled());
    await form.getByLabel('What do you think?').fill('How much water?');
    await form.getByRole('button', { name: 'Ask for changes' }).click();
    await page.getByText('You asked for changes.').waitFor();
    await page.getByRole('region', { name: 'What people said' }).getByText('How much water?').waitFor();
    // Something new since it was opened is not approved unseen.
    writeFileSync(join(other.copy, LOAF), readFileSync(join(other.copy, LOAF), 'utf8').replace('Less water', 'Ten grams less water'));
    other.again('As asked');
    await form.getByRole('button', { name: 'Approve' }).click();
    await form.getByRole('alert').filter({ hasText: 'Something was added to it' }).waitFor();
    await page.getByRole('button', { name: /country-loaf|country loaf/i }).first().click();
    await file.getByText('Ten grams less water in the summer.').waitFor();
    assert.ok(await form.getByRole('alert').filter({ hasText: 'Something was added to it' }).isVisible(), 'why it was not approved is still there with what was added');
    await form.getByRole('button', { name: 'Approve' }).click();
    await page.getByText('You approved it.').waitFor();
    await form.getByRole('button', { name: 'Merge into “main”…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Merge “Loaf for the summer”?' });
    await page.screenshot({ path: `${OUT}local-review-merge.png` });
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
    await page.getByText('It is on “main” now.').waitFor();
    assert.match(git(remote, 'show', `main:${LOAF}`), /Ten grams less water/);
    // It is not here yet, and the sidebar offers that.
    await page.getByRole('button', { name: /^Bring in \d+ changes? from others$/ }).waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window');
    await page.screenshot({ path: `${OUT}local-review-one-390.png` });
    await page.getByRole('button', { name: 'All reviews' }).click();
    await page.getByRole('region', { name: 'Others' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Waiting for you' }).count(), 0);
    t.expected = /422/;
  },

  async 'reviews: say something about one line, and answer what is there'(t) {
    const { page, hub } = t;
    const lines = readFileSync(join(t.folder, LOAF), 'utf8').split('\n');
    const end = lines.length + 1;
    const made = hub.open('bo/summer', 'Loaf for the summer', (copy) => {
      writeFileSync(join(copy, LOAF), `${lines.join('\n').replace(/^title: .*$/m, 'title: A summer loaf')}\nLess water in the summer.\n\nBake it early.\n`);
      writeFileSync(join(copy, 'scripts/serve.mjs'), `// Theirs\n${readFileSync(join(copy, 'scripts/serve.mjs'), 'utf8')}`);
    }, { inline: [
      { id: 7, user: { login: 'cy' }, body: 'How much less?', path: LOAF, line: end, side: 'RIGHT', created_at: '2026-12-29T11:00:00Z' },
      { id: 8, user: { login: 'bo' }, body: 'About ten grams.', path: LOAF, line: end, side: 'RIGHT', in_reply_to_id: 7, created_at: '2026-12-29T12:00:00Z' },
      { id: 9, user: { login: 'cy' }, body: 'From before.', path: LOAF, line: null, side: 'RIGHT', created_at: '2026-12-29T10:00:00Z' },
    ] });
    const inline = () => hub.read().find((p) => p.number === made.number).inline;
    await tab(t, 'Reviews');
    await page.getByRole('button', { name: /Loaf for the summer/ }).click();
    const file = page.getByRole('region', { name: LOAF });
    const passage = (words) => file.locator('.readable > div').filter({ hasText: words });
    const thread = passage('Less water in the summer.').getByRole('group', { name: 'What cy said' });
    await thread.getByText('About ten grams.').waitFor();
    await file.getByRole('region', { name: 'Said about this file' }).getByText('From before.').waitFor();
    await thread.getByRole('button', { name: 'Answer' }).click();
    await page.keyboard.type('Clear, thanks.');
    await page.keyboard.press('ControlOrMeta+Enter');
    await thread.getByRole('textbox').waitFor({ state: 'detached' });
    await thread.getByText('Clear, thanks.').waitFor();
    assert.equal(inline().at(-1).in_reply_to_id, 7);
    // A paragraph, and a detail of the page.
    const say = async (where, text) => {
      await where.getByRole('button', { name: 'Comment', exact: true }).click();
      await page.keyboard.type(text);
      await page.screenshot({ path: `${OUT}local-review-line.png`, fullPage: true });
      await where.getByRole('button', { name: 'Comment', exact: true }).click();
      await where.getByRole('textbox').waitFor({ state: 'detached' });
      await where.getByText(text).waitFor();
    };
    await say(passage('Bake it early.'), 'How early?');
    assert.deepEqual([inline().at(-1).path, inline().at(-1).line, inline().at(-1).side], [LOAF, end + 2, 'RIGHT']);
    await say(passage('summer loaf'), 'A good title.');
    assert.equal(inline().at(-1).line, lines.findIndex((l) => l.startsWith('title:')) + 1);
    await file.getByRole('button', { name: 'Show the changed lines in the file' }).click();
    await file.getByText('How early?').waitFor();
    assert.equal(await file.getByText('A good title.').count(), 1);
    await page.screenshot({ path: `${OUT}local-review-lines.png`, fullPage: true });
    // A file that is no page, and a line in it.
    await page.getByRole('button', { name: /serve\.mjs/ }).click();
    const code = page.getByRole('region', { name: 'scripts/serve.mjs' });
    await code.getByRole('button', { name: 'Comment on line 1', exact: true }).click();
    await page.keyboard.type('What is this for?');
    // Something was added since: it is not put at a line that can be another one now, and the words stay.
    writeFileSync(join(made.copy, 'content/journal/more.md'), 'More\n');
    made.again('More');
    await code.getByRole('button', { name: 'Comment', exact: true }).click();
    await code.getByRole('alert').filter({ hasText: 'Something was added to it' }).waitFor();
    await page.getByRole('button', { name: /more\.md/ }).waitFor();
    await code.getByRole('button', { name: 'Comment', exact: true }).click();
    await page.getByText('Your comment is on GitHub.').waitFor();
    assert.deepEqual([inline().at(-1).body, inline().at(-1).line], ['What is this for?', 1]);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(300);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window');
    t.expected = /422/;
  },

  async 'reviews: the site runs with the changes, in a copy that goes away again'(t) {
    const { page, hub } = t;
    const other = hub.open('bo/summer', 'Loaf for the summer', (copy) => {
      writeFileSync(join(copy, LOAF), `${readFileSync(join(copy, LOAF), 'utf8')}\nLess water in the summer.\n`);
      writeFileSync(join(copy, 'scripts/serve.mjs'), `// Theirs\nimport { writeFileSync } from 'node:fs';\nwriteFileSync('ran-in.txt', process.cwd());\n${readFileSync(join(copy, 'scripts/serve.mjs'), 'utf8')}`);
    });
    hub.open('stranger/x', 'From a stranger', (copy) => writeFileSync(join(copy, LOAF), 'x\n'), { isCrossRepository: true });
    const site = page.frameLocator('iframe[title="Your site"]');
    const copies = () => readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith('frontmatter-review-')).map((n) => join(realpathSync(tmpdir()), n)).filter((d) => { try { return readFileSync(join(d, LOAF), 'utf8').includes('water in the summer') && readFileSync(join(d, '.git/objects/info/alternates'), 'utf8').startsWith(realpathSync(t.folder)); } catch { return false; } });
    // The own site runs at the same time.
    await tab(t, 'Preview');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await site.getByText(/country loaf/i).first().waitFor({ timeout: 20000 });
    await tab(t, 'Reviews');
    await page.getByRole('button', { name: /Loaf for the summer/ }).click();
    const file = page.getByRole('region', { name: LOAF });
    await file.getByText('Less water in the summer.').waitFor();
    await file.getByRole('button', { name: 'On the site' }).click();
    assert.equal(copies().length, 0);
    await file.getByRole('button', { name: 'Run it…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Run the site with these changes?' });
    await dialog.getByText('scripts/serve.mjs').waitFor();
    await page.screenshot({ path: `${OUT}local-review-run-ask.png` });
    await dialog.getByRole('button', { name: 'Run it', exact: true }).click();
    await site.getByText('Less water in the summer.').waitFor({ timeout: 20000 });
    await page.screenshot({ path: `${OUT}local-review-run.png` });
    const [copy] = copies();
    assert.equal(readFileSync(join(copy, 'ran-in.txt'), 'utf8'), copy);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.equal(git(t.folder, 'worktree', 'list').trim().split('\n').length, 1);
    // It still runs after looking elsewhere, and says so when there is something newer.
    writeFileSync(join(other.copy, LOAF), readFileSync(join(other.copy, LOAF), 'utf8').replace('Less water', 'Ten grams less water'));
    other.again('As asked');
    await page.getByRole('button', { name: 'All reviews' }).click();
    await page.getByRole('button', { name: /Loaf for the summer/ }).click();
    await file.getByRole('button', { name: 'On the site' }).click();
    await page.getByText('This is an earlier version.').waitFor();
    await page.getByRole('button', { name: 'Run the new version…' }).click();
    await dialog.getByRole('button', { name: 'Run it', exact: true }).click();
    await site.getByText('Ten grams less water in the summer.').waitFor({ timeout: 20000 });
    assert.ok(!existsSync(copy));
    assert.equal(copies().length, 1);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.getByRole('button', { name: 'Run it…' }).waitFor();
    for (let i = 0; copies().length > 0 && i < 40; i++) {
      await page.waitForTimeout(100);
    }
    assert.equal(copies().length, 0);
    // The own site is still there.
    await tab(t, 'Preview');
    await site.getByText(/country loaf/i).first().waitFor();
    await tab(t, 'Reviews');
    await page.getByRole('button', { name: /From a stranger/ }).click();
    await page.getByRole('button', { name: 'On the site' }).click();
    await page.getByText('The app does not run code from there.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Run it…' }).count(), 0);
  },

  async 'reviews: who may only read can answer, and signing in comes first'(t) {
    const { page, hub } = t;
    hub.onlyReads();
    hub.open('ann/mine', 'My own', (copy) => writeFileSync(join(copy, LOAF), '---\ntitle: Mine\n---\n'), { author: { login: 'ann' } });
    await tab(t, 'Reviews');
    await page.getByRole('region', { name: 'Yours' }).getByRole('button', { name: /My own/ }).click();
    const form = page.getByRole('form', { name: 'Your answer' });
    await form.getByLabel('Say something about it').fill('Ready.');
    assert.equal(await form.getByRole('button', { name: 'Approve' }).count(), 0);
    assert.equal(await form.getByRole('button', { name: /^Merge/ }).count(), 0);
    await form.getByRole('button', { name: 'Comment', exact: true }).click();
    await page.getByText('Your comment is on GitHub.').waitFor();
    hub.signOut();
    await page.getByRole('button', { name: 'All reviews' }).click();
    await page.reload();
    await page.getByText('has to be signed in').waitFor();
    await page.getByRole('main').getByRole('button', { name: 'Sign in' }).waitFor();
  },

  async 'pull request: a site that is not on GitHub publishes as usual'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    const form = await publishing(t);
    await page.getByText('Reviews work for sites on GitHub, and this one is not there.').waitFor();
    await form.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('main').getByText(/^Published 1 change/).waitFor();
  },

  async 'reviews: content in a repository of its own, from sending it to using it'(t) {
    const { page, hub } = t;
    const [site, content] = ['site.git', 'content.git'].map((r) => join(t.folder, '..', r));
    const inner = LOAF.slice('content/'.length);
    const status = page.getByRole('region', { name: 'Review', exact: true });
    const used = () => git(site, 'rev-parse', 'main:content').trim();
    const before = used();
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    const form = await publishing(t);
    await form.getByLabel('What did you change?').fill('Summer loaf');
    await form.getByRole('button', { name: 'Send for review' }).click();
    await page.getByRole('main').getByText('Sent for review.').waitFor();
    await status.getByRole('link', { name: 'Open #11 on GitHub' }).waitFor();
    assert.deepEqual([hub.read().length, hub.content.read().length], [0, 1]);
    // It is in the list right away.
    await tab(t, /^Reviews/);
    await page.getByRole('region', { name: 'Yours' }).getByRole('button', { name: /#11/ }).waitFor();
    await page.getByRole('button', { name: 'See the review' }).click();
    // Something of the site as well: that needs a review there, and it belongs to the first.
    writeFileSync(join(t.folder, 'extra.txt'), 'Extra\n');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await form.getByRole('button', { name: 'Add 1 change to the review' }).click();
    await status.getByText('It is in 2 parts').waitFor();
    assert.deepEqual([hub.read().length, hub.content.read().length, hub.read()[0].branch], [1, 1, 'review/summer-loaf']);
    await page.screenshot({ path: `${OUT}local-review-parts.png` });
    await status.getByRole('button', { name: 'See #11 in the site' }).click();
    await page.getByText('has to go in first.').waitFor();
    assert.ok(await page.getByRole('button', { name: /^Merge into/ }).isDisabled());
    await page.screenshot({ path: `${OUT}local-review-part-site.png` });
    await page.getByRole('button', { name: '#11 in “content”' }).click();
    await page.getByRole('region', { name: LOAF }).getByText('For the summer.').waitFor();
    await page.screenshot({ path: `${OUT}local-review-part-content.png` });
    // It runs with the other half of it, in a copy that has both.
    await page.getByRole('button', { name: 'On the site' }).click();
    await page.getByRole('button', { name: 'Run it…' }).click();
    const ask = page.getByRole('dialog', { name: 'Run the site with these changes?' });
    await ask.getByText('What is in #11 in the site runs along with it.').waitFor();
    await ask.getByRole('button', { name: 'Run it', exact: true }).click();
    await page.frameLocator('iframe[title="Your site"]').getByText('For the summer.').waitFor({ timeout: 20000 });
    const copy = readdirSync(realpathSync(tmpdir())).filter((n) => n.startsWith('frontmatter-review-')).map((n) => join(realpathSync(tmpdir()), n)).find((d) => existsSync(join(d, 'extra.txt')));
    assert.match(readFileSync(join(copy, LOAF), 'utf8'), /For the summer/);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    const merge = async () => {
      await page.getByRole('button', { name: /^Merge into/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Merge', exact: true }).click();
    };
    await merge();
    await page.getByText('The site uses it once the rest is in too.').waitFor();
    assert.match(git(content, 'show', `main:${inner}`), /For the summer/);
    assert.equal(used(), before);
    await page.getByRole('button', { name: 'All reviews' }).click();
    // What went in leaves the list, and the other half stays.
    await page.getByRole('region', { name: 'Yours' }).getByRole('button', { name: /#11 in “content”/ }).waitFor({ state: 'detached' });
    await page.getByRole('region', { name: 'Yours' }).getByRole('button', { name: /#11/ }).click();
    await merge();
    await page.getByText('The site uses the new content now.').waitFor();
    assert.equal(used(), git(content, 'rev-parse', 'main').trim());
    // Merged on GitHub itself, so the site is not pointed to it yet.
    hub.content.open('bo/kefir', 'Kefir', (copy) => writeFileSync(join(copy, 'journal/kefir.md'), '---\ntitle: Kefir\n---\n'));
    hub.content.squash(12);
    await page.reload();
    await page.getByRole('button', { name: 'All reviews' }).click();
    await page.getByRole('button', { name: 'Use the new content' }).waitFor();
    await page.screenshot({ path: `${OUT}local-review-new-content.png` });
    await page.getByRole('button', { name: 'Use the new content' }).click();
    await page.getByText('The site uses the new content now.').waitFor();
    assert.equal(used(), git(content, 'rev-parse', 'main').trim());
    // Back to work, with everything that came in.
    await page.getByRole('button', { name: 'See the review' }).click();
    await status.getByRole('button', { name: 'Go back to “main”' }).click();
    await status.waitFor({ state: 'detached' });
    assert.deepEqual([git(t.folder, 'branch', '--show-current').trim(), git(join(t.folder, 'content'), 'branch', '--show-current').trim()], ['main', 'main']);
    assert.match(read(t, LOAF), /For the summer/);
  },

  async 'reviews: a site that cannot have them says why, in the settings and in the menu'(t) {
    const { page } = t;
    const why = 'Reviews work for sites on GitHub, and the repository of “content” is not there.';
    const reviews = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Reviews/ });
    await tab(t, 'Settings');
    await part(t, 'Reviews');
    assert.equal(await reviews.count(), 0);
    const setting = page.getByRole('region', { name: 'Reviews' });
    await setting.getByText(`${why} Turning this on changes nothing for now.`).waitFor();
    await page.getByLabel('Someone looks at changes before they are online').check();
    await setting.getByText(`${why} Until then, your changes are published without a review.`).waitFor();
    await page.screenshot({ path: `${OUT}local-review-not-here.png` });
    await page.getByRole('region', { name: 'Unsaved settings' }).getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await reviews.click();
    await page.getByRole('main').getByText(why).waitFor();
  },

  async 'branches: make one, work on it, and go back'(t) {
    const { page } = t;
    const on = () => git(t.folder, 'branch', '--show-current').trim();
    await openLoaf(t);
    await append(t, '\nFor the summer.');
    await save(t);
    await page.getByRole('button', { name: 'Branch: main' }).click();
    let dialog = page.getByRole('dialog', { name: 'Branches' });
    await dialog.getByText('You are here').waitFor();
    await dialog.getByLabel('New branch…').check();
    await dialog.getByLabel('Name').fill('main');
    await dialog.getByText('There already is a branch with this name.').waitFor();
    await dialog.getByLabel('Name').fill('Summer redesign');
    await dialog.getByText('summer-redesign').waitFor();
    await page.screenshot({ path: `${OUT}local-branch-new.png` });
    await dialog.getByRole('button', { name: 'Make and switch' }).click();
    await page.getByRole('button', { name: 'Branch: summer-redesign' }).waitFor();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(on(), 'summer-redesign');
    assert.match(read(t, LOAF), /For the summer/);
    // Published next to the site: the main branch stays as it was.
    const form = await publishing(t);
    await page.getByText('Publishing puts them on “summer-redesign”').waitFor();
    await page.screenshot({ path: `${OUT}local-branch-publish.png` });
    await form.getByRole('button', { name: /^Publish/ }).click();
    await page.getByRole('main').getByText(/^Published 1 change/).waitFor();
    const remote = join(t.folder, '..', 'site.git');
    assert.match(git(remote, 'show', `summer-redesign:${LOAF}`), /For the summer/);
    assert.doesNotMatch(git(remote, 'show', `main:${LOAF}`), /For the summer/);
    // Going back with a change in the same page: it can't go along, so a version of it stays.
    await tab(t, 'Pages');
    await openLoaf(t);
    await append(t, ' And more.');
    await page.getByRole('button', { name: 'Branch: summer-redesign' }).click();
    dialog = page.getByRole('dialog', { name: 'Branches' });
    await dialog.getByText('Something is not saved yet').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await save(t);
    await page.getByRole('button', { name: 'Branch: summer-redesign' }).click();
    await dialog.getByRole('radio', { name: /^main/ }).check();
    await dialog.getByRole('button', { name: 'Switch' }).click();
    await dialog.getByText(/Nothing was switched/).waitFor();
    assert.equal(on(), 'summer-redesign');
    await dialog.getByRole('radio', { name: /^Keep it on/ }).check();
    await page.screenshot({ path: `${OUT}local-branch-keep.png` });
    await dialog.getByRole('button', { name: 'Switch' }).click();
    await page.getByRole('button', { name: 'Branch: main' }).waitFor();
    assert.equal(on(), 'main');
    assert.doesNotMatch(read(t, LOAF), /For the summer/);
    // The page that is open is the one of this branch.
    await page.locator('.cm-content').waitFor();
    assert.doesNotMatch(await page.locator('.cm-content').innerText(), /For the summer/);
    // Also from the list of commands.
    await page.keyboard.press('ControlOrMeta+p');
    await page.getByRole('combobox', { name: 'Go to a page' }).fill('switch branch');
    await page.keyboard.press('Enter');
    await dialog.getByRole('radio', { name: /^summer-redesign/ }).check();
    await dialog.getByRole('button', { name: 'Switch' }).click();
    await page.getByRole('button', { name: 'Branch: summer-redesign' }).waitFor();
    assert.match(read(t, LOAF), /And more/);
  },

  async 'media: files dropped from outside, and images moved to a folder'(t) {
    const { page } = t;
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    const drop = async (target, names) => {
      const data = await page.evaluateHandle(([list, base64]) => {
        const d = new DataTransfer();
        for (const name of list) {
          d.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type: name.endsWith('.png') ? 'image/png' : 'text/plain' }));
        }
        return d;
      }, [names, PNG.toString('base64')]);
      await target.dispatchEvent('dragover', { dataTransfer: data });
      await page.screenshot({ path: `${OUT}local-drop.png` });
      await target.dispatchEvent('drop', { dataTransfer: data });
    };
    await drop(page.locator('main.list'), ['one.png', 'two.png']);
    await page.getByText('Added 2 files.').waitFor();
    assert.ok(existsSync(join(t.folder, 'public/images/one.png')) && existsSync(join(t.folder, 'public/images/two.png')));
    await drop(page.locator('main.list'), ['notes.txt']);
    await page.getByRole('alert').waitFor();
    assert.ok(!existsSync(join(t.folder, 'public/images/notes.txt')));
    // A new folder, and a file dropped on it.
    await page.getByRole('button', { name: 'New folder' }).click();
    await page.getByRole('dialog').getByLabel('Name').fill('breads');
    await page.getByRole('dialog').getByRole('button', { name: /^Create/ }).click();
    await page.getByRole('navigation', { name: 'Folder' }).getByRole('button', { name: 'images' }).click();
    const breads = page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^breads/ });
    await drop(breads, ['three.png']);
    await page.getByText('Added three.png.').waitFor();
    assert.ok(existsSync(join(t.folder, 'public/images/breads/three.png')));
    // An image of the site, really dragged: it asks first, and the page follows.
    await page.getByRole('button', { name: 'loaf.svg' }).dragTo(breads);
    const dialog = page.getByRole('dialog', { name: 'Move loaf.svg' });
    await dialog.getByText('will point at the new place').waitFor();
    assert.equal(await dialog.getByLabel('To').inputValue(), 'public/images/breads');
    await page.screenshot({ path: `${OUT}local-move.png` });
    await dialog.getByRole('button', { name: 'Move' }).click();
    await page.getByText('Moved loaf.svg to public/images/breads. Updated in 1 file.').waitFor();
    assert.match(read(t, LOAF), /cover: \/images\/breads\/loaf\.svg/);
    assert.match(read(t, LOAF), /\(\/images\/breads\/loaf\.svg\)/);
    assert.ok(!existsSync(join(t.folder, 'public/images/loaf.svg')));
    // Several at once, without dragging.
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByRole('button', { name: 'two.png' }).click();
    await page.getByRole('region', { name: 'Selection' }).getByRole('button', { name: 'Move…' }).click();
    const both = page.getByRole('dialog', { name: 'Move 2 files' });
    await both.getByLabel('To').selectOption('public/images/breads');
    await both.getByText('No page or data file shows this.').waitFor();
    await both.getByRole('button', { name: 'Move' }).click();
    await page.getByText('Moved 2 files to public/images/breads.').waitFor();
    assert.ok(existsSync(join(t.folder, 'public/images/breads/two.png')) && !existsSync(join(t.folder, 'public/images/two.png')));
  },

  async 'image: crop it, as a copy and in place'(t) {
    const { page } = t;
    const size = (path) => { const b = readFileSync(join(t.folder, path)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
    // A picture with a red left half and a blue right half.
    const data = await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 400, height: 200 });
      const x = c.getContext('2d');
      x.fillStyle = '#f00'; x.fillRect(0, 0, 200, 200);
      x.fillStyle = '#00f'; x.fillRect(200, 0, 200, 200);
      return c.toDataURL('image/png').split(',')[1];
    });
    writeFileSync(join(t.folder, 'public/images/wide.png'), Buffer.from(data, 'base64'));
    await page.reload();
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    await page.getByRole('button', { name: 'wide.png' }).click();
    await page.locator('aside.media-side').getByRole('button', { name: 'Crop' }).click();
    const crop = page.getByRole('dialog', { name: 'Crop wide.png' });
    await crop.getByText('400 × 200, from 400 × 200').waitFor();
    assert.equal(await crop.getByRole('button', { name: 'Save' }).isDisabled(), true);
    await crop.getByLabel('Shape').selectOption('Square');
    await crop.getByText('200 × 200, from 400 × 200').waitFor();
    // Drag it to the right end: only blue is left.
    const box = await crop.locator('.crop-box').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 3, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.screenshot({ path: `${OUT}local-crop.png` });
    await crop.getByLabel(/^Not wider than/).fill('100');
    await crop.getByLabel(/Keep the original/).check();
    await crop.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('complementary', { name: 'wide-cropped.png' }).waitFor();
    assert.deepEqual(size('public/images/wide-cropped.png'), [100, 100]);
    assert.deepEqual(size('public/images/wide.png'), [400, 200]);
    const colour = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const c = Object.assign(document.createElement('canvas'), { width: 100, height: 100 });
      c.getContext('2d').drawImage(image, 0, 0);
      return [...c.getContext('2d').getImageData(3, 50, 1, 1).data];
    }, readFileSync(join(t.folder, 'public/images/wide-cropped.png')).toString('base64'));
    assert.deepEqual(colour, [0, 0, 255, 255]);
    // In place, with the keyboard.
    await page.locator('aside.media-side').getByRole('button', { name: 'Crop' }).click();
    const again = page.getByRole('dialog', { name: 'Crop wide-cropped.png' });
    await again.getByText('from 100 × 100').waitFor();
    await again.locator('.crop-box').focus();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Shift+ArrowLeft');
    }
    await again.getByText('90 × 100').waitFor();
    await again.getByRole('button', { name: 'Save' }).click();
    await again.waitFor({ state: 'detached' });
    assert.deepEqual(size('public/images/wide-cropped.png'), [90, 100]);
  },

  async 'media: the menu on a card, to view, resize, convert and delete'(t) {
    const { page } = t;
    const file = (path) => join(t.folder, path);
    const size = (path) => { const b = readFileSync(file(path)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
    // Noise, so that a kind that leaves out detail is a lot smaller.
    const data = await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 600, height: 300 });
      const x = c.getContext('2d');
      const d = x.createImageData(600, 300);
      let n = 1;
      d.data.forEach((_, i) => (d.data[i] = i % 4 === 3 ? 255 : (n = (n * 48271) % 2147483647) % 256));
      x.putImageData(d, 0, 0);
      return c.toDataURL('image/png').split(',')[1];
    });
    for (const name of ['noise.png', 'second.png']) {
      writeFileSync(file(`public/images/${name}`), Buffer.from(data, 'base64'));
    }
    writeFileSync(file('content/journal/noise.md'), '---\ntitle: Noise\ndate: 2026-01-01\n---\n\n![x](/images/noise.png)\n');
    const settings = parseJsonc(read(t, 'frontmatter.json'), [], { allowTrailingComma: true });
    writeFileSync(file('frontmatter.json'), JSON.stringify({ ...settings, 'frontMatter.media.sizes': [{ title: 'Card', width: 300 }, { width: 100, height: 100 }] }, null, 2));
    await page.reload();
    await tab(t, 'Media');
    await openMedia(t, /^images/);
    const tile = (name) => page.locator('.tile', { has: page.getByRole('button', { name }) });
    const menu = page.locator('.page-menu.with-icons');
    const choose = async (name, what) => {
      await tile(name).hover();
      await tile(name).getByRole('button', { name: 'Actions' }).click();
      await menu.getByRole('button', { name: what }).click();
    };
    // The same menu with the other mouse button, and a second click on its button closes it.
    await page.getByRole('button', { name: 'noise.png' }).click({ button: 'right' });
    await menu.getByRole('button', { name: 'Resize…' }).waitFor();
    await page.screenshot({ path: `${OUT}local-media-menu.png` });
    await tile('noise.png').getByRole('button', { name: 'Actions' }).click();
    await menu.waitFor({ state: 'detached' });

    await choose('noise.png', 'View');
    const viewer = page.locator('dialog.viewer');
    await viewer.getByText('600 × 300').waitFor();
    await page.screenshot({ path: `${OUT}local-media-view.png` });
    await page.keyboard.press('ArrowRight');
    await viewer.locator('strong', { hasNotText: 'noise.png' }).waitFor();
    // To the first, past it, and back.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('ArrowLeft');
    }
    await viewer.locator('[aria-label="Previous"]:disabled').waitFor();
    await page.keyboard.press('ArrowRight');
    await viewer.locator('[aria-label="Previous"]:enabled').waitFor();
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });

    // One of the sizes of the site, as a new image.
    await choose('noise.png', 'Resize…');
    const resize = page.getByRole('dialog', { name: 'Resize noise.png' });
    assert.deepEqual(await resize.locator('option').allTextContents(), ['Card (300 pixels wide)', '100 × 100', 'Another size']);
    await resize.getByText('300 × 150, from 600 × 300').waitFor();
    await page.screenshot({ path: `${OUT}local-media-resize.png` });
    await resize.getByLabel(/Keep the original/).check();
    await resize.getByRole('button', { name: 'Resize' }).click();
    await page.getByRole('button', { name: 'noise-300x150.png' }).waitFor();
    assert.deepEqual([size('public/images/noise-300x150.png'), size('public/images/noise.png')], [[300, 150], [600, 300]]);
    // A size of your own, in place. Larger than it is does nothing.
    await choose('second.png', 'Resize…');
    const own = page.getByRole('dialog', { name: 'Resize second.png' });
    await own.getByLabel('Size').selectOption('Another size');
    await own.getByLabel(/^Width/).fill('5000');
    await own.getByText('It is not larger than that').waitFor();
    await own.getByLabel(/^Width/).fill('200');
    await own.getByText('200 × 100, from 600 × 300').waitFor();
    await own.getByRole('button', { name: 'Resize' }).click();
    await own.waitFor({ state: 'detached' });
    assert.deepEqual(size('public/images/second.png'), [200, 100]);

    // To another kind: the page follows, and the original goes.
    await choose('noise.png', 'Convert…');
    const convert = page.getByRole('dialog', { name: 'Convert noise.png' });
    await convert.getByText('% smaller').waitFor();
    await page.screenshot({ path: `${OUT}local-media-convert.png` });
    await convert.getByRole('button', { name: 'Convert' }).click();
    await page.getByText(/^Converted noise\.webp: .*Updated in 1 file\.$/).waitFor();
    assert.equal(readFileSync(file('public/images/noise.webp')).toString('latin1', 8, 12), 'WEBP');
    assert.ok(!existsSync(file('public/images/noise.png')));
    assert.match(readFileSync(file('content/journal/noise.md'), 'utf8'), /!\[x\]\(\/images\/noise\.webp\)/);

    // Several at once.
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: 'second.png' }).click();
    await page.getByRole('button', { name: 'noise-300x150.png' }).click();
    await page.screenshot({ path: `${OUT}local-media-several.png` });
    await page.getByRole('button', { name: 'Convert…' }).click();
    const both = page.getByRole('dialog', { name: 'Convert 2 files' });
    await both.locator('select').selectOption('JPEG');
    await both.getByRole('button', { name: 'Convert' }).click();
    await page.getByText(/^Converted 2 images/).waitFor();
    assert.ok(existsSync(file('public/images/second.jpg')) && existsSync(file('public/images/noise-300x150.jpg')) && !existsSync(file('public/images/second.png')));

    // Written again with less detail, and left alone when that wins nothing.
    const small = file('public/images/noise-300x150.jpg');
    const before = readFileSync(small).length;
    await choose('noise-300x150.jpg', 'Optimize…');
    const optimize = page.getByRole('dialog', { name: 'Optimize noise-300x150.jpg' });
    await optimize.getByLabel(/^Quality/).fill('100');
    await optimize.getByText('It is about as small as it gets').waitFor();
    await optimize.getByLabel(/^Quality/).fill('30');
    await optimize.getByText('% smaller').waitFor();
    await optimize.getByRole('button', { name: 'Optimize' }).click();
    await page.getByText(/^Optimized noise-300x150\.jpg/).waitFor();
    assert.ok(readFileSync(small).length < before * 0.7);

    await choose('second.jpg', 'Rename…');
    const rename = page.getByRole('dialog', { name: 'Rename second.jpg' });
    await rename.getByRole('button', { name: 'Cancel' }).click();
    await rename.waitFor({ state: 'detached' });
    // It says that it is done, and goes away by itself. It came back with the new name.
    await choose('second.jpg', 'Rename…');
    await rename.getByLabel('Name').fill('other');
    await rename.getByRole('button', { name: 'Rename' }).click();
    await rename.getByText('It is now other.jpg.').waitFor();
    await page.screenshot({ path: `${OUT}local-renamed.png` });
    await rename.waitFor({ state: 'detached', timeout: 4000 });
    assert.equal(await page.getByRole('dialog').count(), 0);
    // Or sooner, with its button.
    await choose('other.jpg', 'Rename…');
    const back = page.getByRole('dialog', { name: 'Rename other.jpg' });
    await back.getByLabel('Name').fill('second');
    await back.getByRole('button', { name: 'Rename' }).click();
    await back.getByRole('button', { name: 'Close' }).click();
    await back.waitFor({ state: 'detached', timeout: 1000 });
    await choose('second.jpg', 'Delete…');
    await page.getByRole('dialog', { name: 'Delete second.jpg?' }).getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'second.jpg' }).waitFor({ state: 'detached' });
    assert.ok(!existsSync(file('public/images/second.jpg')));
  },

  async 'settings: the sizes to choose from'(t) {
    const { page } = t;
    await page.getByRole('button', { name: 'Site settings' }).click();
    await part(t, 'Images');
    const sizes = page.getByRole('group', { name: 'Sizes to choose from' });
    await sizes.getByRole('button', { name: 'Use your own sizes' }).click();
    await sizes.getByRole('button', { name: 'Add a size' }).click();
    await sizes.getByLabel('Name').last().fill('Banner');
    await sizes.getByLabel('Width').last().fill('1200');
    await sizes.getByLabel('Height').last().fill('630');
    await sizes.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-media-sizes.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: /^Save/ }).click();
    await page.getByText(/^Saved.*\.$/).first().waitFor();
    const saved = parseJsonc(read(t, 'frontmatter.json'), [], { allowTrailingComma: true })['frontMatter.media.sizes'];
    assert.equal(saved.length, 6);
    assert.deepEqual(saved[5], { title: 'Banner', width: 1200, height: 630 });
  },

  async 'search: finds words in the text of a page'(t) {
    const { page } = t;
    await page.getByRole('searchbox').first().fill('no hurry');
    await page.locator('.pages mark', { hasText: 'no' }).first().waitFor();
    await page.getByRole('button', { name: /About the bakery/ }).waitFor();
    assert.equal(await page.locator('.pages > li').count(), 1);
    await page.screenshot({ path: `${OUT}local-search.png` });
    await page.getByRole('searchbox').first().fill('zebra');
    await page.locator('.pages > li').waitFor({ state: 'detached' });
  },

  async 'bulk: tags and status of several pages'(t) {
    const { page } = t;
    const [starter, summer] = ['content/journal/keeping-a-starter.md', 'content/journal/summer-hours.md'];
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByRole('button', { name: /Keeping a starter/ }).last().click();
    await page.getByRole('button', { name: /We open earlier/ }).last().click();
    await page.getByRole('region', { name: 'Selection' }).getByRole('button', { name: 'Edit…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit 2 pages' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByText('Choose what to change first.').waitFor();
    await dialog.getByLabel('Add tags').fill('news, bread');
    await dialog.getByLabel('Remove a tag').selectOption('summer');
    await dialog.getByLabel('Status').selectOption('Not a draft');
    await page.screenshot({ path: `${OUT}local-bulk.png` });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await page.getByText('Changed 2 pages.').waitFor();
    assert.match(read(t, summer), /draft: false\ntags:\n {2}- shop\n {2}- news\n {2}- bread\n/);
    assert.match(read(t, starter), /tags:\n {2}- sourdough\n {2}- starter\n {2}- news\n {2}- bread\n/);
    assert.match(read(t, starter), /We once forgot one/);
    assert.equal(git(t.folder, 'status', '--porcelain').trim().split('\n').length, 2, 'no other file is touched');
  },

  async 'raw: the front matter by hand, in the place of its fields'(t) {
    const { page } = t;
    await openLoaf(t);
    const before = read(t, LOAF);
    const details = page.getByRole('complementary', { name: 'Details' });
    const raw = details.getByRole('button', { name: 'Raw', exact: true });
    assert.equal(await page.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Raw' }).count(), 0, 'not above the text');
    await raw.click();
    const text = details.getByRole('textbox', { name: 'Raw front matter' });
    await text.waitFor();
    assert.equal(await raw.getAttribute('aria-pressed'), 'true');
    assert.match(await text.innerText(), /^title: /m);
    assert.equal(await details.getByLabel(/^Description/).count(), 0, 'the fields make place');
    assert.doesNotMatch(await page.locator('.sheet .cm-content').innerText(), /^title:/m, 'the text is only the text');
    const line = (name) => text.locator('.cm-line').filter({ hasText: name }).first();
    // Something with no field, and a comment: the file gets exactly that.
    await line(/^title:/).click();
    await page.keyboard.press('End');
    await page.keyboard.type('\n# Written by hand\nmood: happy');
    await page.screenshot({ path: `${OUT}local-raw.png` });
    await save(t);
    const plain = (s) => s.replace(/\r\n/g, '\n').replace(/^(lastmod|updated|modified).*$/gm, '');
    assert.equal(plain(read(t, LOAF)).replace('# Written by hand\nmood: happy\n', ''), plain(before));
    // The title above the text follows, and the other way around.
    const title = page.getByLabel('Title *');
    await line(/^title:/).click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(' x');
    await page.waitForFunction(() => / x$/.test(document.querySelector('.page-heading :is(input, textarea)').value));
    await title.fill('Loaf by hand');
    await line(/^title: .?Loaf by hand/).waitFor();
    // The fields have what was typed.
    await line(/^description:/).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Really.');
    await raw.click();
    const about = details.getByLabel(/^Description/);
    assert.match(await about.inputValue(), /Really\.$/);
    await about.fill('From the field');
    await raw.click();
    await line('description: From the field').waitFor();
    // A line that is not finished is not written to the file, and the title stays.
    await line(/^mood:/).click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nbroken: "half');
    await details.getByText(/^Not saved\. Line \d+/).waitFor();
    assert.equal(await title.inputValue(), 'Loaf by hand');
    await page.screenshot({ path: `${OUT}local-raw-broken.png` });
    const now = read(t, LOAF);
    await page.keyboard.press('ControlOrMeta+s');
    await page.getByRole('alert').filter({ hasText: 'has to be put right' }).waitFor();
    assert.equal(read(t, LOAF), now);
    // Its line number is the one in the file.
    const [, at] = /Line (\d+)/.exec(await details.getByText(/^Not saved\. Line/).innerText());
    assert.equal(await details.locator('.cm-gutterElement').filter({ hasText: new RegExp(`^${at}$`) }).count() > 0, true);
    await details.getByRole('button', { name: 'Go there' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type('"');
    await details.getByText(/^Not saved\./).waitFor({ state: 'detached' });
    // Undo is about the page, also here.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await line('broken: "half"').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await line('broken: "half"').waitFor();
    // The line around it can't be typed, so the text of the page can't end up in it.
    await line('broken: "half"').click();
    await page.keyboard.press('End');
    await page.keyboard.type('\n---last: one');
    await line(/^last: one$/).waitFor();
    await append(t, '\n\nThe quick brown fox jumps over the lazy dog, twice.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved\.$/ }).waitFor();
    const after = read(t, LOAF);
    assert.match(after, /twice\.\s*$/);
    assert.match(after, /description: From the field/);
    assert.match(after, /\nbroken: "half"\r?\nlast: one\r?\ndescription: /);
    assert.equal(after.match(/^---\r?$/gm).length, before.match(/^---\r?$/gm).length);
    // It is remembered, and goes off again.
    await page.reload();
    await text.waitFor();
    await raw.click();
    await about.waitFor();
    assert.equal(await text.count(), 0);
  },

  async 'raw: pages that save themselves wait for a line that is not finished'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('button', { name: 'Raw', exact: true }).click();
    const line = (name) => page.locator('.raw .cm-line').filter({ hasText: name }).first();
    await line(/^title:/).click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nextra: "half');
    await page.waitForTimeout(1600);
    assert.doesNotMatch(read(t, LOAF), /extra/);
    await page.getByRole('status').filter({ hasText: /^Not saved$/ }).waitFor();
    await page.keyboard.type(' done"');
    await page.getByRole('status').filter({ hasText: /^Saved on/ }).waitFor();
    assert.match(read(t, LOAF), /\nextra: "half done"\n/);
    // The cursor is where it was, also when the save filled in a date.
    await page.keyboard.type(' # more');
    await line('extra: "half done" # more').waitFor();
  },

  async 'raw: its button is at the end of the row with the tabs, also in a small panel'(t) {
    const { page } = t;
    await openLoaf(t);
    const tabs = page.getByRole('group', { name: 'Side' });
    await tabs.getByRole('button', { name: 'Assistant' }).waitFor();
    const raw = page.getByRole('button', { name: 'Raw', exact: true });
    const bar = page.getByRole('separator');
    for (const size of ['usual', 'small']) {
      if (size === 'small') {
        await bar.focus();
        for (let i = 0; i < 30; i++) {
          await page.keyboard.press('ArrowRight');
        }
      }
      const [first, last, button, panel] = await Promise.all([tabs.getByRole('button').first(), tabs.getByRole('button').last(), raw, page.getByRole('complementary', { name: 'Details' })].map((l) => l.boundingBox()));
      await page.screenshot({ path: `${OUT}local-raw-${size}.png` });
      assert.ok(Math.abs(first.y - last.y) < 2, `${size}: the tabs are on one row`);
      assert.ok(Math.abs(first.y + first.height / 2 - button.y - button.height / 2) < 2, `${size}: the button is on it too`);
      assert.ok(button.x >= last.x + last.width && button.x + button.width <= panel.x + panel.width, `${size}: it is after them, and in the panel`);
    }
    await tabs.getByRole('button', { name: /^Check/ }).click();
    assert.equal(await raw.count(), 0, 'it is about the details');
  },

  async 'languages: turned on, translated with AI, found in the list, and renamed together'(t) {
    const { page } = t;
    const menu = page.locator('.page-menu:popover-open');
    const row = (name) => page.locator('.pages > li').filter({ hasText: name });
    // A folder of a language is there already, so it is filled in.
    write(t.folder, [['content/journal/nl/old.md', '---\ntitle: Oud brood\ndate: 2026-01-01\n---\n\nHoi.\n'], ['content/journal/fr/vieux.md', '---\ntitle: Vieux pain\ndate: 2026-01-01\n---\n\nSalut.\n']]);
    await page.reload();
    await tab(t, 'Site settings');
    await part(t, 'Languages');
    const start = page.getByRole('region', { name: 'Write in more languages' });
    await start.getByText('There are folders for').waitFor();
    assert.equal(await start.getByRole('button', { name: 'Turn on' }).isDisabled(), true);
    await start.getByLabel('You write in').selectOption('English');
    await page.screenshot({ path: `${OUT}local-languages-start.png` });
    // The boxes are our own, and still work with the keyboard.
    const box = start.getByRole('group', { name: 'Folders with translations' }).getByRole('checkbox').first();
    assert.equal(await box.evaluate((el) => getComputedStyle(el).appearance), 'none');
    const { width, height } = await box.boundingBox();
    assert.deepEqual([width, height], [18, 18]);
    const was = await box.isChecked();
    await box.press('Space');
    assert.equal(await box.isChecked(), !was);
    await box.press('Space');
    // One that can't be changed still shows that it is on, and a switch keeps its knob.
    const [off, on, knob] = await page.evaluate(() => {
      const holder = document.createElement('div');
      holder.innerHTML = '<input type="checkbox" checked disabled><input type="checkbox" checked><label class="switch"><input type="checkbox" role="switch" checked></label>';
      document.body.append(holder);
      const [one, two, three] = holder.querySelectorAll('input');
      const seen = [getComputedStyle(one).backgroundColor, getComputedStyle(two).backgroundColor, getComputedStyle(three, '::before').clipPath];
      holder.remove();
      return seen;
    });
    assert.equal(off, on);
    assert.equal(knob, 'none');
    await start.getByRole('button', { name: 'Turn on' }).click();
    const list = page.getByRole('list', { name: 'Languages', exact: true });
    assert.match(await list.getByRole('listitem').first().innerText(), /English[\s\S]*Main language/);
    assert.match(await list.getByRole('listitem').filter({ hasText: 'Dutch' }).innerText(), /1 page/);
    // One by its code, one gone, and the folder of another.
    await list.getByRole('button', { name: 'Delete French' }).click();
    await page.getByLabel('Add a language').selectOption('Another one…');
    await page.getByLabel('Code of the language').fill('de-at');
    await page.getByRole('button', { name: /^Use German/ }).click();
    await list.getByLabel(/^Folder of German/).fill('at');
    await page.screenshot({ path: `${OUT}local-languages.png` });
    await page.getByRole('region', { name: 'Unsaved settings' }).getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('region', { name: 'Unsaved settings' }).waitFor({ state: 'detached' });
    const settings = parseJsonc(read(t, 'frontmatter.json'));
    assert.deepEqual(settings['frontMatter.content.i18n'].map((l) => [l.locale, l.path]), [['en', ''], ['nl', 'nl'], ['de-AT', 'at']]);
    assert.ok(settings['frontMatter.content.pageFolders'].every((f) => f.defaultLocale === 'en'));
    assert.match(read(t, 'frontmatter.json'), /Shared with the VS Code extension/, 'comments stay');

    // The list: what is in a language, and what is not yet.
    await tab(t, 'Pages');
    await page.getByLabel('Language', { exact: true }).selectOption('In Dutch');
    await row('Oud brood').waitFor();
    assert.equal(await page.locator('.pages > li').count(), 1);
    await page.getByLabel('Language', { exact: true }).selectOption('Not in Dutch yet');
    await row('Our country loaf').waitFor();
    await page.screenshot({ path: `${OUT}local-languages-list.png` });
    await row('Our country loaf').getByRole('button', { name: 'Translate to Dutch' }).click();
    const dialog = page.getByRole('dialog', { name: 'Translate to Dutch' });
    assert.equal(await dialog.getByRole('radio', { name: /with AI/ }).isChecked(), true);
    await page.screenshot({ path: `${OUT}local-translate.png` });
    await dialog.getByRole('button', { name: 'Translate', exact: true }).click();
    await page.getByRole('complementary', { name: 'Second page' }).getByRole('heading', { name: 'Our country loaf' }).waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'NL Our country loaf, step by step');
    await save(t);
    await page.screenshot({ path: `${OUT}local-translated.png` });
    const made = read(t, 'content/journal/nl/country-loaf.md');
    assert.match(made, /title: "?NL Our country loaf/);
    assert.match(made, /\n---\n\nNL /);
    assert.doesNotMatch(read(t, LOAF), /NL /);

    // From one to the other at the top of the page.
    await page.getByLabel('Language: Dutch').click();
    await page.getByRole('button', { name: 'Open in English' }).click();
    await page.getByLabel('Language: English').click();
    await page.getByRole('button', { name: /^Translate to German/ }).waitFor();
    await page.screenshot({ path: `${OUT}local-language-menu.png` });
    await page.keyboard.press('Escape');

    // The two stay a pair when one gets another name.
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByLabel('Language', { exact: true }).selectOption('In English');
    await row('Our country loaf').getByRole('button', { name: 'Actions', exact: true }).click();
    await menu.getByRole('button', { name: 'Rename…' }).click();
    const rename = page.getByRole('dialog', { name: /^Rename/ });
    await rename.getByLabel('File name').fill('farm-loaf');
    assert.equal(await rename.getByRole('checkbox', { name: 'Rename it in Dutch too' }).isChecked(), true);
    await rename.getByRole('button', { name: 'Rename', exact: true }).click();
    await rename.waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, 'content/journal/farm-loaf.md')) && existsSync(join(t.folder, 'content/journal/nl/farm-loaf.md')));
    assert.ok(!existsSync(join(t.folder, 'content/journal/nl/country-loaf.md')));

    // A new page asks for the language apart from the folder.
    await page.getByLabel('Language', { exact: true }).selectOption('In Dutch');
    await page.getByRole('button', { name: 'New page' }).first().click();
    const fresh = page.getByRole('dialog', { name: 'New page' });
    await fresh.getByLabel('What is it called?').fill('Nieuw brood');
    assert.equal(await fresh.getByRole('radio', { name: 'Dutch' }).isChecked(), true);
    await fresh.getByText('content/journal/nl/').waitFor();
    await page.screenshot({ path: `${OUT}local-languages-new.png` });
    await fresh.getByRole('radio', { name: 'English' }).check();
    assert.doesNotMatch(await fresh.locator('code').innerText(), /\/nl\//);
  },

  async 'languages: a translation that is cut off is not made, and unsaved words go along'(t) {
    const { page } = t;
    await openLoaf(t);
    await append(t, '\n\ncut-off');
    await page.getByLabel('Language: English').click();
    await page.getByRole('button', { name: 'Translate to Dutch…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Translate to Dutch' });
    await dialog.getByRole('button', { name: 'Translate', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'not a whole translation' }).waitFor();
    await dialog.getByRole('radio', { name: /original text/ }).check();
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Language: Dutch').waitFor();
    await save(t);
    assert.match(read(t, 'content/journal/nl/country-loaf.md'), /cut-off/);
  },

  async 'tags: rename, merge, delete and add to the list'(t) {
    const { page } = t;
    const DB = '.frontmatter/database/taxonomyDb.json';
    const tags = () => JSON.parse(read(t, DB)).taxonomy.tags;
    await tab(t, 'Tags');
    await page.screenshot({ path: `${OUT}local-tags.png` });
    await page.getByRole('button', { name: 'Rename starter' }).click();
    let dialog = page.getByRole('dialog', { name: 'Rename “starter”' });
    await dialog.getByLabel('New name').fill('levain');
    await dialog.getByText('This changes 1 page.').waitFor();
    await dialog.getByRole('button', { name: 'Rename' }).click();
    await page.getByText('It is now “levain”, also in 1 page.').waitFor();
    assert.match(read(t, 'content/journal/keeping-a-starter.md'), /tags:\n {2}- sourdough\n {2}- levain\n/);
    assert.ok(tags().includes('levain') && !tags().includes('starter'));
    await page.getByRole('button', { name: 'Rename levain' }).click();
    dialog = page.getByRole('dialog', { name: 'Rename “levain”' });
    await dialog.getByLabel('New name').fill('sourdough');
    await dialog.getByText('so the two become one').waitFor();
    await dialog.getByRole('button', { name: 'Merge' }).click();
    await page.getByText('It is now “sourdough”').waitFor();
    assert.match(read(t, 'content/journal/keeping-a-starter.md'), /tags:\n {2}- sourdough\nkind/);
    assert.equal(tags().filter((n) => n === 'sourdough').length, 1);
    await page.getByRole('button', { name: 'Delete rye' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await page.getByText('Deleted, also from 1 page.').waitFor();
    assert.ok(!tags().includes('rye') && !/- rye/.test(read(t, LOAF)));
    // A page with changes that are not saved is never overtaken.
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Not saved');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Tags');
    const before = read(t, LOAF);
    await page.getByRole('button', { name: 'Delete sourdough' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByText(/Save your changes first/).waitFor();
    assert.equal(read(t, LOAF), before);
  },

  async 'tags: the ones not in the list, new ones, and a kind of my own'(t) {
    const { page } = t;
    const db = () => JSON.parse(read(t, '.frontmatter/database/taxonomyDb.json')).taxonomy;
    write(t.folder, [['content/journal/extra.md', '---\ntitle: Extra\ndate: 2026-01-01\ntags: [sourdough, crumb, crust]\n---\n\nHi.\n']]);
    await page.reload();
    await tab(t, 'Tags');
    const names = page.locator('.terms .page-title');
    const status = page.locator('.list-head').getByRole('status');
    const kinds = page.getByRole('group', { name: 'Kind' });
    await page.getByRole('button', { name: /^Not in the list/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.terms li').length === 2);
    assert.deepEqual(await names.allInnerTexts(), ['crumb', 'crust']);
    await page.screenshot({ path: `${OUT}local-tags-missing.png` });
    await page.getByRole('button', { name: 'Add all 2 to the list' }).click();
    await status.getByText('2 are in the list now.').waitFor();
    assert.ok(['crumb', 'crust'].every((n) => db().tags.includes(n)));
    assert.equal(await page.getByRole('button', { name: /^Not in the list/ }).count(), 0);
    // One that is searched for and isn't there.
    await page.getByRole('searchbox', { name: 'Search tags' }).fill('spelt');
    await page.getByRole('button', { name: 'Add it', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'Add tags' });
    assert.equal(await dialog.getByLabel('Names').inputValue(), 'spelt');
    await dialog.getByLabel('Names').fill('spelt, rye\nmalt');
    await dialog.getByText('In the list already: rye.').waitFor();
    await dialog.getByRole('button', { name: 'Add 2' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(db().tags.includes('spelt') && db().tags.filter((n) => n === 'rye').length === 1);
    // Categories can start from nothing.
    await kinds.getByRole('button', { name: /^Categories/ }).click();
    await page.getByRole('button', { name: 'Add categories' }).click();
    dialog = page.getByRole('dialog', { name: 'Add categories' });
    await dialog.getByLabel('Names').fill('Bread');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await status.getByText('“Bread” is in the list now.').waitFor();
    assert.deepEqual(db().categories, ['Bread']);
    // A kind of my own gets a field in the pages.
    await kinds.getByRole('button', { name: 'Your own kind' }).click();
    dialog = page.getByRole('dialog', { name: 'Add your own kind' });
    await dialog.getByLabel('Name', { exact: true }).fill('Tags');
    await dialog.getByRole('checkbox', { name: 'post' }).waitFor();
    // The type has a field for tags already.
    assert.equal(await dialog.getByRole('checkbox', { name: /^post/ }).isDisabled(), true);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await dialog.getByText('There already is a “Tags”.').waitFor();
    await dialog.getByLabel('Name', { exact: true }).fill('Bake series');
    await dialog.getByLabel('What there is to choose from').fill('Rye week\nSummer');
    await page.screenshot({ path: `${OUT}local-tags-kind.png` });
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await status.getByText('“Bake series” is made.').waitFor();
    assert.deepEqual((await names.allInnerTexts()).sort(), ['Rye week', 'Summer']);
    await page.getByRole('button', { name: 'Add to Bake series' }).click();
    await page.getByRole('dialog').getByLabel('Names').fill('Autumn');
    await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
    await status.getByText('“Autumn” is in the list now.').waitFor();
    const settings = read(t, 'frontmatter.json');
    assert.match(settings, /\/\/ Shared with the VS Code extension/);
    const all = parseJsonc(settings);
    assert.deepEqual(all['frontMatter.taxonomy.customTaxonomy'], [{ id: 'Bake series', options: ['Autumn', 'Rye week', 'Summer'] }]);
    assert.deepEqual(all['frontMatter.taxonomy.contentTypes'][0].fields.at(-1), { title: 'Bake series', name: 'bakeSeries', type: 'taxonomy', taxonomyId: 'Bake series' });
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByText('Bake series', { exact: true }).first().waitFor();
  },

  async 'palette: go to a page, a setting and a new page'(t) {
    const { page } = t;
    const input = page.getByRole('combobox', { name: 'Go to a page, a setting or an action' });
    await page.getByRole('button', { name: 'Find anything' }).click();
    await input.waitFor();
    await page.screenshot({ path: `${OUT}local-palette.png` });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog'));
    await page.keyboard.press('ControlOrMeta+p');
    await input.fill('starter alive');
    await page.keyboard.press('Enter');
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Keeping a starter alive');
    // From the text too.
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+p');
    await input.fill('settings ai');
    await page.getByRole('option', { name: /AI/ }).first().click();
    await page.getByRole('navigation', { name: 'Part of the settings' }).waitFor();
    await page.keyboard.press('ControlOrMeta+p');
    await input.fill('new page');
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'New page' });
    await dialog.getByLabel('What is it called?').fill('From the palette');
    // Not on top of another dialog.
    await page.keyboard.press('ControlOrMeta+p');
    assert.equal(await input.count(), 0);
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Title *').waitFor();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await dialog.count(), 0, 'the dialog does not come back');
  },

  async 'title bar: the window moves with it, and commands'(t) {
    const { page } = t;
    const box = page.getByRole('button', { name: 'Find anything' });
    const input = page.getByRole('combobox', { name: 'Go to a page, a setting or an action' });
    const kinds = () => page.locator('.palette-group').allInnerTexts();
    // As in the window of the desktop app.
    await page.evaluate(() => document.documentElement.classList.add('titlebar'));
    assert.equal(await page.locator('.sidebar-top').evaluate((b) => getComputedStyle(b).webkitAppRegion), 'drag');
    assert.notEqual(await page.getByTitle('Choose another site').evaluate((b) => getComputedStyle(b).webkitAppRegion), 'drag');
    // Commands: no pages.
    await page.keyboard.press('ControlOrMeta+Shift+p');
    assert.equal(await input.inputValue(), '>');
    assert.ok((await kinds()).includes('Things you can do') && !(await kinds()).includes('Pages'));
    assert.notEqual(await page.locator('.sidebar-top').evaluate((b) => getComputedStyle(b).webkitAppRegion), 'drag', 'clicks are for the search now');
    await input.fill('>calendar');
    await page.keyboard.press('Enter');
    await page.getByRole('navigation', { name: 'Main' }).locator('[aria-current]').getByText('Calendar').waitFor();
    // Words that are only in the text of a page.
    await box.click();
    await input.fill('forgot one');
    await page.getByRole('option', { name: /Search all pages for “forgot one”/ }).click();
    await page.locator('.pages').getByText('Keeping a starter alive').waitFor();
    assert.equal(await page.getByLabel('Search pages').inputValue(), 'forgot one');
    await page.waitForFunction(() => document.querySelectorAll('.pages > li').length === 1);
    // A narrow or short window keeps its title bar.
    for (const [width, height] of [[600, 800], [480, 400]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo(0, 200));
      assert.equal((await page.locator('.topbar').boundingBox()).y, 0, `at ${width}`);
      assert.equal(await page.locator('.topbar').evaluate((b) => getComputedStyle(b).webkitAppRegion), 'drag');
    }
  },

  async 'settings: as JSON, next to the forms'(t) {
    const { page } = t;
    const before = read(t, 'frontmatter.json');
    const mode = page.getByRole('group', { name: 'Show the settings as' });
    const text = page.getByRole('textbox', { name: 'JSON of frontmatter.json' });
    const line = page.locator('.json-file').getByRole('status');
    const bar = page.getByRole('region', { name: 'Unsaved settings' });
    const type = async (find, by) => {
      await text.evaluate((el, want) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const at = walk.currentNode.data.indexOf(want);
          if (at >= 0) {
            getSelection().setBaseAndExtent(walk.currentNode, at, walk.currentNode, at + want.length);
            return;
          }
        }
        throw new Error(`no ${want}`);
      }, find);
      await page.waitForTimeout(50);
      await page.keyboard.insertText(by);
    };
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    // It opens at what the form was about.
    await mode.getByRole('button', { name: 'JSON' }).click();
    await text.waitFor();
    const key = page.locator('.cm-line', { hasText: '"frontMatter.taxonomy.contentTypes"' });
    await key.waitFor();
    assert.ok(await key.evaluate((l) => { const [a, b] = [l.getBoundingClientRect(), l.closest('.cm-editor').getBoundingClientRect()]; return a.top >= b.top && a.bottom <= b.bottom; }), 'the setting is in view');
    await line.getByText('No mistakes in this file.').waitFor();
    assert.equal(await bar.count(), 0);
    await page.screenshot({ path: `${OUT}local-settings-json.png` });
    // A form shows what was typed, and the JSON what was changed in a form.
    await mode.getByRole('button', { name: 'Form' }).click();
    await page.getByRole('heading', { name: 'Page types' }).waitFor();
    await part(t, 'Basics');
    await page.getByLabel('Address of the site').fill('https://form.example');
    await mode.getByRole('button', { name: 'JSON' }).click();
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await text.getByText('https://form.example').waitFor();
    await type('https://form.example', 'https://json.example');
    await mode.getByRole('button', { name: 'Form' }).click();
    assert.equal(await page.getByLabel('Address of the site').inputValue(), 'https://json.example');
    // A mistake: the line, and no way to save it.
    await mode.getByRole('button', { name: 'JSON' }).click();
    await page.keyboard.press('ControlOrMeta+End');
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    await type('"https://json.example"', '"https://json.example');
    await line.getByText(/^Line \d+: a double quote is missing/).waitFor();
    assert.ok((await page.locator('.json-file').boundingBox()).y + (await page.locator('.json-file').boundingBox()).height <= (await bar.boundingBox()).y, 'nothing is behind the bar to save');
    await page.screenshot({ path: `${OUT}local-settings-json-wrong.png` });
    await bar.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('group', { name: 'Problems' }).getByText(/frontmatter\.json, line \d+/).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await mode.getByRole('button', { name: 'Form' }).click();
    await page.getByText('is not valid JSON, so there is no form for it').waitFor();
    await page.getByRole('button', { name: 'Fix it in the JSON' }).click();
    await line.getByRole('button', { name: 'Go there' }).click();
    assert.ok(await text.evaluate((e) => e === document.activeElement));
    await type('"https://json.example', '"https://json.example"');
    await line.getByText('No mistakes in this file.').waitFor();
    await bar.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    const after = read(t, 'frontmatter.json');
    assert.ok(after.includes('https://json.example') && after.includes('// Shared with the VS Code extension'));
    assert.ok(lines(before, after).gone.length <= 1);
    // A comment and a trailing comma are fine, also in the small box of one setting.
    await part(t, 'All settings');
    await page.getByLabel('Search the settings').fill('frontMatter.content.placeholders');
    const one = page.getByRole('group', { name: 'frontMatter.content.placeholders', exact: true });
    await one.locator('summary').click();
    await one.getByRole('textbox').fill('[\n  // For photos\n  { "id": "photo", "value": "x", },\n]');
    assert.equal(await one.getByRole('alert').count(), 0);
    await mode.getByRole('button', { name: 'JSON' }).click();
    await page.locator('.cm-scroller').evaluate((e) => (e.scrollTop = e.scrollHeight));
    await text.getByText('// For photos').waitFor();
    await line.getByText('No mistakes in this file.').waitFor();
    // Discard puts the text back.
    await text.click();
    await page.keyboard.insertText('zzz');
    page.once('dialog', (d) => void d.accept().catch(() => {}));
    await bar.getByRole('button', { name: 'Discard' }).click();
    await bar.waitFor({ state: 'detached' });
    assert.ok(!(await text.innerText()).includes('zzz'));
    await page.setViewportSize({ width: 480, height: 700 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'it fits');
  },

  async 'app settings: light, dark and the size of the text'(t) {
    const { page } = t;
    const color = () => page.evaluate(() => getComputedStyle(document.body.parentElement).backgroundColor);
    const [LIGHT, DARK] = ['rgb(244, 242, 246)', 'rgb(14, 19, 31)'];
    const kept = () => JSON.parse(readFileSync(join(t.dataDir, 'preferences.json'), 'utf8'));
    await page.emulateMedia({ colorScheme: 'light' });
    assert.equal(await color(), LIGHT);
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await color(), DARK, 'as the computer is');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('ControlOrMeta+,');
    const panel = page.locator('.settings-panel');
    assert.ok(await panel.getByRole('radio', { name: 'Same as this computer' }).isChecked());
    await panel.getByRole('radio', { name: 'Dark' }).check();
    assert.equal(await color(), DARK);
    await panel.getByRole('checkbox', { name: /Help count/ }).uncheck();
    await panel.getByLabel('Size of the text you write').selectOption('larger');
    await page.waitForFunction(() => document.documentElement.dataset.size === 'larger');
    await page.screenshot({ path: `${OUT}local-app-settings.png` });
    // Not a change to the site.
    assert.equal(await page.getByRole('region', { name: 'Unsaved settings' }).count(), 0);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    // In the page from its first moment the next time, not only once the app runs.
    for (let i = 0; i < 50 && !(existsSync(join(t.dataDir, 'preferences.json')) && kept().size === 'larger'); i++) {
      await page.waitForTimeout(50);
    }
    assert.deepEqual(kept(), { autosave: 'off', theme: 'dark', size: 'larger', proof: 'on', style: 'on', english: 'american', updates: 'on', channel: 'stable', count: 'off' });
    assert.match(await (await page.request.get(`${t.app.origin}/app`)).text(), /data-theme="dark" data-size="larger"/);
    await page.reload();
    assert.equal(await color(), DARK);
    // What the site starts with is the same choice as elsewhere.
    await panel.getByLabel('When the app starts, open').selectOption(t.app.id);
    await page.getByRole('button', { name: 'Find anything' }).click();
    await page.getByRole('combobox', { name: /^Go to/ }).fill('light mode');
    await page.getByRole('option', { name: /Colors: light/ }).click();
    await page.waitForFunction((c) => getComputedStyle(document.documentElement).backgroundColor === c, LIGHT);
    await tab(t, 'Pages');
    await openLoaf(t);
    assert.equal(await page.locator('.cm-scroller').evaluate((s) => getComputedStyle(s).fontSize), '22px');
    // Nothing that is not a choice gets in the page.
    await page.evaluate(() => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: '"><script>', size: 7 }) }));
    assert.deepEqual(kept(), { autosave: 'off', theme: 'light', size: 'larger', proof: 'on', style: 'on', english: 'american', updates: 'on', channel: 'stable', count: 'off' });
    // The first screen has it too.
    await page.goto(`${t.app.origin}/app`);
    await page.getByRole('button', { name: 'App preferences' }).click();
    const dialog = page.getByRole('dialog', { name: 'App preferences' });
    await dialog.getByRole('radio', { name: 'Dark' }).check();
    assert.equal(await color(), DARK);
    await page.screenshot({ path: `${OUT}local-app-settings-start.png` });
    await dialog.getByRole('button', { name: 'Done' }).click();
    assert.equal(await page.getByLabel('When the app starts, open').inputValue(), t.app.id);
  },

  async 'app update: a message for every step, and the preferences'(t) {
    const { page, updates } = t;
    const tell = (change) => (Object.assign(updates.now, change), page.evaluate(() => window.frontMatterUpdates()));
    const news = page.getByRole('complementary', { name: 'App update' });
    // What went wrong without being asked, for example offline, is not worth a message.
    await tell({ status: 'error', error: 'No connection', canRetry: true });
    assert.equal(await news.count(), 0);
    await tell({ status: 'available', availableVersion: '0.2.0', notes: 'Added\n- <b>Tables</b>', error: null, canRetry: false });
    await news.getByText('Front Matter 0.2.0 is available').waitFor();
    await news.getByText('What is new').click();
    await news.getByText('<b>Tables</b>').waitFor();
    await page.screenshot({ path: `${OUT}local-update.png` });
    await page.setViewportSize({ width: 390, height: 700 });
    const box = await news.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box));
    await page.setViewportSize({ width: 1360, height: 860 });
    // Closed for now, and it is back with the next step.
    await news.getByRole('button', { name: 'Not now' }).click();
    assert.equal(await news.count(), 0);
    await tell({ status: 'downloading', percent: 40 });
    assert.equal(await news.getByRole('progressbar').getAttribute('value'), '40');
    // It is asked again while this goes on, without being told.
    updates.now.percent = 70;
    await news.locator('progress[value="70"]').waitFor({ timeout: 3000 });
    await tell({ status: 'downloaded', downloadedVersion: '0.2.0' });
    await news.getByRole('button', { name: 'Restart to update' }).click();
    // From the menu of the app.
    await page.waitForFunction(() => window.frontMatterPreferences?.());
    const panel = page.getByRole('region', { name: 'Updates' });
    await panel.getByText('Version 0.2.0 is ready.').waitFor();
    await panel.getByRole('button', { name: 'Check for updates' }).click();
    assert.deepEqual(updates.commands, ['install', 'check']);
    await panel.getByRole('checkbox', { name: /Look for updates by itself/ }).uncheck();
    await panel.getByLabel('Versions').selectOption('beta');
    const kept = () => JSON.parse(readFileSync(join(t.dataDir, 'preferences.json'), 'utf8'));
    for (let i = 0; i < 50 && kept().channel !== 'beta'; i++) {
      await page.waitForTimeout(50);
    }
    assert.deepEqual([kept().updates, kept().channel], ['off', 'beta']);
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}local-update-settings.png` });
    await tell({ status: 'error', error: 'The download stopped.', canRetry: true });
    await news.getByRole('button', { name: 'Try again' }).click();
    assert.equal(updates.commands.at(-1), 'retry');
    // After the restart, once, also on the first screen.
    await tell({ status: 'idle', availableVersion: null, downloadedVersion: null, error: null, currentVersion: '0.2.0', updatedTo: '0.2.0' });
    await page.goto(`${t.app.origin}/app`);
    await news.getByText('Updated to Front Matter 0.2.0').waitFor();
    assert.match(await news.getByRole('link', { name: 'What is new' }).getAttribute('href'), /\/releases\/tag\/v0\.2\.0$/);
    await news.getByRole('button', { name: 'Close' }).click();
    assert.equal(updates.commands.at(-1), 'dismiss');
    await page.waitForFunction(() => window.frontMatterPreferences?.());
    await page.getByRole('dialog', { name: 'App preferences' }).getByText('This is version 0.2.0.').waitFor();
    // Going back from a test version: nothing older is installed.
    await tell({ status: 'idle', currentVersion: '0.3.0-beta.1', updatedTo: null });
    await panel.getByText('Test versions come first, and can have mistakes.').waitFor();
    await panel.getByLabel('Versions').selectOption('stable');
    await panel.getByText('It stays until a newer version is released.').waitFor();
    assert.equal(await page.evaluate(() => fetch('/api/local/updates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"command":"other"}' }).then((r) => r.status)), 400);
  },

  async 'app update: from the first screen'(t) {
    const { page, updates } = t;
    const tell = (change) => (Object.assign(updates.now, change), page.evaluate(() => window.frontMatterUpdates()));
    await page.goto(`${t.app.origin}/app`);
    const line = page.locator('.masthead').getByRole('group', { name: 'Updates' });
    const click = (name) => line.getByRole('button', { name, exact: true }).click();
    await click('check now');
    await tell({ status: 'checking' });
    await line.getByText('checking…').waitFor();
    assert.equal(await line.getByRole('button').count(), 0);
    await tell({ status: 'up-to-date' });
    await line.getByRole('button', { name: 'check again' }).waitFor();
    assert.equal(await line.innerText(), 'updates: up to date, check again');
    await page.screenshot({ path: `${OUT}local-update-start.png` });
    // This side moves the window, but not where the button is.
    assert.deepEqual(await page.evaluate(() => {
      document.documentElement.classList.add('titlebar');
      return ['.masthead', '.masthead button'].map((s) => getComputedStyle(document.querySelector(s)).getPropertyValue('-webkit-app-region'));
    }), ['drag', 'no-drag']);
    await page.evaluate(() => document.documentElement.classList.remove('titlebar'));
    await click('check again');
    await tell({ status: 'error', error: 'No connection', canRetry: true });
    await click('try again');
    await tell({ status: 'available', availableVersion: '0.3.0', error: null, canRetry: false });
    await click('download');
    await tell({ status: 'downloading', percent: 40 });
    await line.getByText('downloading 40%').waitFor();
    await tell({ status: 'downloaded', downloadedVersion: '0.3.0' });
    await page.setViewportSize({ width: 480, height: 760 });
    assert.ok(await page.evaluate(() => { const [side, meta] = ['.masthead', '.masthead-meta'].map((s) => document.querySelector(s).getBoundingClientRect()); return meta.top >= side.top && meta.bottom <= side.bottom && document.documentElement.scrollWidth <= innerWidth; }), 'it fits');
    await page.screenshot({ path: `${OUT}local-update-start-480.png` });
    await click('restart');
    assert.deepEqual(updates.commands, ['check', 'check', 'retry', 'download', 'install']);
    // An app that can not update itself has nothing to say here.
    await tell({ status: 'disabled' });
    await line.waitFor({ state: 'detached' });
  },

  async 'feedback: a problem or an idea, to send on GitHub'(t) {
    const { page } = t;
    const dialog = page.getByRole('dialog', { name: 'Give feedback' });
    const link = dialog.getByRole('link', { name: 'Continue on GitHub' });
    const asks = async () => new URL(await link.getAttribute('href')).searchParams;
    await page.getByRole('button', { name: 'Give feedback' }).click();
    await page.keyboard.type('The image & its caption are gone\nAfter a crop.');
    await page.screenshot({ path: `${OUT}local-feedback.png` });
    assert.match(await link.getAttribute('href'), /^https:\/\/github\.com\/estruyf\/frontmatter-desktop\/issues\/new\?/);
    let sent = await asks();
    assert.deepEqual([sent.get('template'), sent.get('title'), sent.get('what')], ['bug.yml', 'The image & its caption are gone', 'The image & its caption are gone\nAfter a crop.']);
    assert.match(sent.get('version'), /^Front Matter \d+\.\d+\.\d+, \w+ [\d.]+$/);
    // The names are those of the form on GitHub.
    for (const kind of ['bug', 'idea']) {
      const form = readFileSync(new URL(`../../.github/ISSUE_TEMPLATE/${kind}.yml`, import.meta.url), 'utf8');
      assert.ok(form.includes('id: what') && form.includes('id: version'));
    }
    await dialog.getByRole('radio', { name: 'I have an idea' }).check();
    assert.equal((await asks()).get('template'), 'idea.yml');
    await dialog.getByRole('textbox').fill('x'.repeat(8000));
    await dialog.getByRole('alert').waitFor();
    assert.equal(await link.count(), 0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    // The menu of the app, and what a screen that broke says.
    assert.equal(await page.evaluate(() => window.frontMatterFeedback()), true);
    assert.equal(await dialog.getByRole('textbox').inputValue(), '');
    assert.equal(await page.evaluate(() => window.frontMatterFeedback()), false, 'not on top of another one');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Find anything' }).click();
    await page.getByRole('combobox', { name: /^Go to/ }).fill('report a problem');
    await page.getByRole('option', { name: /Give feedback/ }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Sidebar', exact: true }).click();
    await page.getByRole('button', { name: 'Give feedback' }).waitFor();
    await page.screenshot({ path: `${OUT}local-feedback-rail.png` });
    await page.goto(`${t.app.origin}/app`);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.getByRole('button', { name: 'Give feedback' }).click();
    const box = await dialog.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 700, JSON.stringify(box));
  },

  async 'calendar: what was published when, and what is coming'(t) {
    const { page } = t;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 15);
    const day = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-15`;
    const month = (d) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    writeFileSync(join(t.folder, 'content/journal/coming.md'), `---\ntitle: Coming soon\ndescription: x\ndate: ${day}\ndraft: false\n---\n\nSoon.\n`);
    for (let i = 0; i < 6; i++) {
      writeFileSync(join(t.folder, `content/journal/busy-${i}.md`), `---\ntitle: Busy ${i}\ndescription: x\ndate: ${day.replace(/15$/, '20')}\ndraft: true\n---\n\nSoon.\n`);
    }
    writeFileSync(join(t.folder, 'content/journal/idea.md'), '---\ntitle: An idea\ndescription: x\ndraft: true\n---\n\nSome day.\n');
    await page.reload();
    await tab(t, 'Calendar');
    await page.getByRole('heading', { name: month(now) }).waitFor();
    await page.getByRole('region', { name: 'Drafts without a date' }).getByRole('button', { name: 'An idea', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.getByRole('heading', { name: month(next) }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Coming soon' }).getAttribute('class'), 'scheduled');
    await page.getByText(/goes online when your site is built/).waitFor();
    assert.equal(await page.locator('.month').getByRole('button', { name: /^Busy/ }).count(), 3);
    await page.screenshot({ path: `${OUT}local-calendar.png`, fullPage: true });
    await page.getByRole('button', { name: '3 more' }).click();
    assert.equal(await page.locator('.month').getByRole('button', { name: /^Busy/ }).count(), 6);
    await page.setViewportSize({ width: 390, height: 860 });
    await page.screenshot({ path: `${OUT}local-calendar-phone.png`, fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
    await page.setViewportSize({ width: 1360, height: 860 });
    await page.getByRole('button', { name: 'Coming soon' }).click();
    await page.getByLabel('Title *').waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: month(next) }).waitFor();
    // A draft without a date gets one by choosing a day.
    await page.getByRole('button', { name: 'Plan An idea' }).click();
    await page.screenshot({ path: `${OUT}local-calendar-plan.png` });
    await page.getByRole('button', { name: /^Plan on .* 10|^Plan on .*10 / }).first().click();
    await page.getByText(/^“An idea” is planned for/).waitFor();
    assert.match(read(t, 'content/journal/idea.md'), new RegExp(`date: "?${day.replace(/15$/, '10')}|date: "?${day.replace(/15$/, '09')}T`));
    await page.locator('.month').getByRole('button', { name: 'An idea' }).waitFor();
  },

  async 'home: goes on where I left off, and says what is next'(t) {
    const { page } = t;
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    await page.getByRole('list', { name: 'Pages to go on with' }).getByRole('button', { name: /Keeping a starter/ }).click();
    await page.getByLabel('Title *').waitFor();
    await tab(t, 'Home');
    await page.getByRole('heading', { name: 'Pick up where you left off' }).waitFor();
    const first = page.getByRole('list', { name: 'Pages to go on with' }).getByRole('button').first();
    assert.match(await first.innerText(), /Keeping a starter alive[\s\S]*Continue writing/);
    await page.screenshot({ path: `${OUT}local-home.png` });
    await page.getByRole('button', { name: /^Drafts/ }).click();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('status'), 'draft');
  },

  async 'autosave: what I write is in the file, and I publish one page from its own screen'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const starter = 'content/journal/keeping-a-starter.md';
    writeFileSync(join(t.folder, starter), `${read(t, starter)}\nNot this one.\n`);
    await page.reload();
    await openLoaf(t);
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'nothing to save by hand');
    await append(t, ' Written by itself.');
    await saved(t);
    assert.match(read(t, LOAF), /Written by itself\./);
    // Typing goes on while it saves, and nothing of it is lost.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.type(` w${i}`);
      await page.waitForTimeout(150);
    }
    // To another screen right after a letter: that letter is in the file too.
    await page.keyboard.type(' last');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    for (let i = 0; i < 50 && !/w11 last/.test(read(t, LOAF)); i++) {
      await page.waitForTimeout(50);
    }
    assert.match(read(t, LOAF), /Written by itself\. w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11 last/);
    await page.locator('.pages > li', { hasText: 'Our country loaf' }).getByText('Changed, not online yet').waitFor();
    await openLoaf(t);
    await append(t, ' And this.');
    // Without waiting for it to be saved.
    await page.getByRole('button', { name: 'Publish this page' }).click();
    const side = page.getByRole('form', { name: 'Publish' });
    await side.getByText('1 of 2 chosen').waitFor();
    // With only the icons it still says how much waits.
    await page.keyboard.press('ControlOrMeta+Alt+s');
    await tab(t, 'Home');
    const waits = page.getByRole('button', { name: /^2 changes not online yet/ });
    assert.equal((await waits.innerText()).trim(), '2');
    await page.screenshot({ path: `${OUT}local-rail-publish.png` });
    await waits.click();
    await page.keyboard.press('ControlOrMeta+Alt+s');
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('button', { name: 'Publish this page' }).click();
    await side.getByText('1 of 2 chosen').waitFor();
    await page.getByRole('region', { name: LOAF }).locator('ins', { hasText: 'And this.' }).waitFor();
    await page.screenshot({ path: `${OUT}local-publish-one.png` });
    await side.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 1 change.' }).waitFor();
    assert.match(git(remote, 'show', `main:${LOAF}`), /And this\./);
    assert.doesNotMatch(git(remote, 'show', `main:${starter}`), /Not this one/);
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.locator('.editor-head').getByText('Online').waitFor();
    // A page that someone else changed in the meantime is not overwritten by itself.
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^title: .*$/m, 'title: From another program'));
    await page.getByLabel('Title *').fill('From here');
    await page.getByRole('alert').getByText(/Which version do you want to keep/).waitFor();
    assert.match(read(t, LOAF), /From another program/);
    await page.getByRole('button', { name: 'Keep mine' }).click();
    await saved(t);
    assert.match(read(t, LOAF), /^title: "?From here/m);
    // And back to how it is online.
    await more(t, /^Go back to the published version/);
    await page.getByRole('dialog').getByRole('button', { name: 'Undo changes' }).click();
    await page.waitForFunction(() => /country loaf/.test(document.querySelector('.page-heading :is(input, textarea)')?.value ?? ''));
    assert.match(read(t, LOAF), /^title: "?Our country loaf/m);
    t.expected = /409/;
  },

  async 'undo: while it is being saved'(t) {
    const { page } = t;
    // A save that is written, and only told to the page when the test says so.
    let holding = false;
    let tell = () => {};
    await page.route('**/api/commit', async (route) => {
      const response = await route.fetch();
      if (holding) {
        await new Promise((done) => (tell = done));
      }
      await route.fulfill({ response });
    });
    await openLoaf(t);
    const title = page.getByLabel('Title *');
    const text = page.locator('.tab-page:not([hidden]) .cm-content');
    const [undo, redo] = ['Undo', 'Redo'].map((name) => page.getByRole('toolbar').getByRole('button', { name, exact: true }));
    const original = await title.inputValue();
    const file = async (test) => {
      for (let i = 0; i < 80 && !test(read(t, LOAF)); i++) {
        await page.waitForTimeout(50);
      }
      assert.ok(test(read(t, LOAF)), read(t, LOAF));
    };
    const told = async () => {
      holding = false;
      tell();
      await page.waitForTimeout(300);
    };
    // Back to how the file was before this save.
    holding = true;
    await title.fill('Another title');
    await file((f) => f.includes('Another title'));
    await undo.click();
    assert.equal(await title.inputValue(), original);
    await told();
    assert.equal(await title.inputValue(), original, 'the undo stays');
    assert.ok(await redo.isEnabled(), 'and can be done again');
    await file((f) => f.includes(original) && !f.includes('Another title'));
    await redo.click();
    assert.equal(await title.inputValue(), 'Another title');
    await file((f) => f.includes('Another title'));
    // Without undo as well: words that are typed and taken away.
    await page.getByRole('status').filter({ hasText: 'Saved on' }).waitFor();
    holding = true;
    await append(t, ' Words.');
    await file((f) => f.includes(' Words.'));
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('Backspace');
    }
    assert.ok(!(await text.innerText()).includes('Words.'));
    await told();
    assert.ok(!(await text.innerText()).includes('Words.'), 'what was taken away stays away');
    await file((f) => !f.includes('Words.'));
  },

  async 'undo: the text, the fields and what AI did, also after it was saved'(t) {
    const { page } = t;
    await openLoaf(t);
    const title = page.getByLabel('Title *');
    const text = page.locator('.tab-page:not([hidden]) .cm-content');
    const [undo, redo] = ['Undo', 'Redo'].map((name) => page.getByRole('toolbar').getByRole('button', { name, exact: true }));
    const original = await title.inputValue();
    const file = async (test) => {
      for (let i = 0; i < 80 && !test(read(t, LOAF)); i++) {
        await page.waitForTimeout(50);
      }
      assert.ok(test(read(t, LOAF)), read(t, LOAF));
    };
    assert.ok(await undo.isDisabled() && await redo.isDisabled());
    await append(t, ' First words.');
    await file((f) => f.includes('First words.'));
    await title.fill('Another title');
    await file((f) => f.includes('Another title'));
    await page.getByRole('switch', { name: 'Draft' }).click();
    await file((f) => f.includes('draft: true'));
    // In the order it was done, whatever has the cursor.
    assert.match(await undo.getAttribute('title'), /^Undo: Draft /);
    await undo.click();
    assert.equal(await page.getByRole('switch', { name: 'Draft' }).isChecked(), false);
    await title.click();
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await title.inputValue(), original);
    assert.ok((await text.innerText()).includes('First words.'));
    await file((f) => f.includes(original) && f.includes('draft: false'));
    await undo.click();
    assert.ok(!(await text.innerText()).includes('First words.'));
    assert.ok(await undo.isDisabled());
    await file((f) => !f.includes('First words.'));
    // Forward again, also after those saves.
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await redo.click();
    assert.equal(await title.inputValue(), 'Another title');
    assert.ok((await text.innerText()).includes('First words.'));
    await file((f) => f.includes('Another title') && f.includes('First words.'));
    await page.screenshot({ path: `${OUT}local-undo.png` });
    // Something new ends that.
    await page.getByLabel(/^Description/).fill('New here');
    assert.ok(await redo.isDisabled());
    // To the last save by the person, however often it saved by itself.
    await page.keyboard.press('ControlOrMeta+s');
    await file((f) => f.includes('New here'));
    await page.waitForTimeout(200);
    await append(t, ' Later.');
    await file((f) => f.includes('Later.'));
    await title.fill('Later title');
    await file((f) => f.includes('Later title'));
    await page.locator('.tab-page:not([hidden]) .page-more > summary').click();
    await page.screenshot({ path: `${OUT}local-undo-menu.png` });
    await page.getByRole('button', { name: /^Go back to your last save/ }).click();
    assert.equal(await title.inputValue(), 'Another title');
    await file((f) => f.includes('Another title') && f.includes('New here') && f.includes('First words.') && !f.includes('Later'));
    await undo.click();
    assert.equal(await title.inputValue(), 'Later title');
    assert.ok((await text.innerText()).includes('Later.'));
    // What the chat wrote is one step.
    const was = await text.innerText();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Assistant' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill(`write:${LOAF}`);
    // The box of the chat has its own undo.
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await text.innerText(), was);
    await chat.getByLabel('Message').fill(`write:${LOAF}`);
    await chat.getByRole('button', { name: 'Send' }).click();
    await chat.getByRole('group', { name: `Change to ${LOAF}` }).getByRole('button').first().click();
    await page.waitForFunction((old) => document.querySelector('.tab-page:not([hidden]) .cm-content').innerText !== old, was);
    await undo.click();
    assert.equal(await text.innerText(), was);
    assert.equal(await title.inputValue(), 'Later title');
    // The menu of the app asks the browser for it.
    await text.click();
    await page.keyboard.press('ControlOrMeta+End');
    // At once: typed one by one on a slow moment, they are two steps.
    await page.keyboard.insertText('zz');
    await page.evaluate(() => document.execCommand('undo'));
    assert.equal(await text.innerText(), was);
  },

  async 'formatted: writing without seeing the Markdown'(t) {
    const { page } = t;
    const RICH = 'content/journal/rich.md';
    await page.getByRole('button', { name: /Everything in it/ }).first().click();
    const text = page.locator('.tab-page:not([hidden]) .cm-content');
    await text.waitFor();
    /** The text as it is kept, and as it can be seen. */
    const kept = () => page.evaluate(() => document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view.state.doc.toString());
    const caret = (after, by = 0) => page.evaluate(([find, more]) => {
      const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
      const at = view.state.doc.toString().indexOf(find);
      if (at < 0) throw new Error(`no ${find}`);
      view.dispatch({ selection: { anchor: at + find.length + more }, scrollIntoView: true });
      view.focus();
    }, [after, by]);
    const pick = (what) => page.evaluate((find) => {
      const { view } = document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile;
      const at = view.state.doc.toString().indexOf(find);
      view.dispatch({ selection: { anchor: at, head: at + find.length } });
      view.focus();
    }, what);
    const press = (key) => page.keyboard.press(key);
    const original = await kept();
    const toggle = page.getByRole('button', { name: 'Markdown', exact: true });
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    assert.ok((await text.innerText()).includes('**bold**'));
    await toggle.click();
    await text.getByRole('img').first().waitFor();
    const seen = await text.innerText();
    assert.doesNotMatch(seen, /\*\*|~~|`|^#|\]\(|^> |\{\{<|\| ---|data:image/m);
    assert.match(seen, /Some bold, italic, gone and code with a link in it\./);
    assert.equal(await kept(), original, 'looking changes nothing');
    await page.screenshot({ path: `${OUT}local-formatted.png`, fullPage: true });

    // Bold on for one word, off for a part, and off for the rest.
    await pick('plain words here');
    await press('ControlOrMeta+b');
    assert.ok((await kept()).includes('**plain words here**'));
    await pick('words');
    await press('ControlOrMeta+b');
    assert.ok((await kept()).includes('**plain** words **here**'), await kept());
    // Partly bold: first all of it, then none.
    await pick('plain** words **here');
    await press('ControlOrMeta+b');
    assert.ok((await kept()).includes('**plain words here**'), await kept());
    await press('ControlOrMeta+b');
    assert.ok((await kept()).includes('Just plain words here.'), await kept());
    // Typing in bold, with spaces, and out of it again. No mark is ever seen.
    await caret('Just plain words here.');
    await page.keyboard.type(' And ');
    await press('ControlOrMeta+b');
    assert.ok(!(await text.innerText()).includes('**'));
    await page.keyboard.type('two ');
    assert.ok(!(await text.innerText()).includes('**'));
    await page.keyboard.type('days ');
    await press('ControlOrMeta+b');
    await page.keyboard.type('later.');
    assert.ok((await kept()).includes('And **two days** later.'), await kept());
    // Backspace takes letters, not marks.
    await caret('**two days**');
    await press('Backspace');
    assert.ok((await kept()).includes('And **two day** later.'), await kept());
    for (let i = 0; i < 7; i++) await press('Backspace');
    assert.ok((await kept()).includes('And  later.'), await kept());
    assert.ok(!(await text.innerText()).includes('**'));
    // A piece with half of something bold in it.
    await pick('Some **bo');
    await press('Backspace');
    assert.ok((await kept()).includes('**ld**, _italic_'), await kept());
    await press('ControlOrMeta+z');
    assert.ok((await kept()).includes('Some **bold**'));
    // Enter is a new paragraph, also in the middle of bold, and Backspace takes that back.
    await caret('Some **bo');
    await press('Enter');
    assert.ok((await kept()).includes('Some **bo**\n\n**ld**'), await kept());
    await press('ControlOrMeta+z');
    await caret('later.');
    await press('Enter');
    await page.keyboard.type('Next');
    assert.ok((await kept()).includes('later.\n\nNext'), await kept());
    for (let i = 0; i < 5; i++) await press('Backspace');
    assert.ok((await kept()).includes('later.\n\n1. One'), await kept());
    // A heading and a list item go back to text, and "## " makes one.
    await caret('\n## Second ', -'Second '.length);
    await press('Backspace');
    assert.ok((await kept()).includes('\nSecond heading'), await kept());
    await page.keyboard.type('## ');
    assert.ok((await kept()).includes('\n## Second heading'));
    await caret('- Bullet ', -'Bullet '.length);
    await press('Backspace');
    assert.ok((await kept()).includes('\nBullet one'), await kept());
    await press('ControlOrMeta+z');
    assert.ok((await kept()).includes('\n- Bullet one') && (await kept()).includes('\n## Second heading'), 'two places are two steps');
    // A box is ticked.
    await text.getByLabel('Done').first().click();
    assert.ok((await kept()).includes('- [x] To do'));
    // A link: where it goes, another place, and none.
    await caret('[a li');
    const link = page.getByRole('group', { name: 'Link' });
    await link.getByText('https://example.com').waitFor();
    await page.screenshot({ path: `${OUT}local-formatted-link.png` });
    await link.getByRole('button', { name: 'Change' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change link' });
    assert.equal(await dialog.getByLabel('URL').inputValue(), 'https://example.com');
    await dialog.getByLabel('URL').fill('https://example.org');
    await dialog.getByRole('button', { name: 'Change link' }).click();
    await page.waitForFunction(() => document.querySelector('.tab-page:not([hidden]) .cm-content').cmTile.view.state.doc.toString().includes('example.org'));
    assert.ok((await kept()).includes('with [a link](https://example.org) in it.'), await kept());
    await caret('[a li');
    await link.getByRole('button', { name: 'Remove link' }).click();
    assert.ok((await kept()).includes('with a link in it.'));
    // The words of an image and of a block of the site.
    await text.getByLabel('Describe this image').fill('A [good] loaf');
    assert.ok((await kept()).includes('![A good loaf](/images/loaf.svg)'), await kept());
    const caption = text.getByLabel('Caption');
    assert.equal(await caption.inputValue(), "It's a loaf");
    await caption.click();
    await press('End');
    await page.keyboard.type(' "now"');
    assert.ok((await kept()).includes('"It&#39;s a loaf &quot;now&quot;" "data:image/png;base64,AAAA" "10"'), await kept());
    assert.ok(await caption.evaluate((e) => e === document.activeElement), 'one goes on typing');
    // A table is filled in in its cells.
    const table = text.locator('.cm-table');
    await table.getByLabel('Row 1, column 2').fill('Two | days');
    assert.ok((await kept()).includes('| Rye | Two \\| days |'), await kept());
    assert.equal(await table.getByLabel('Row 1, column 2').inputValue(), 'Two | days');
    await table.getByRole('button', { name: 'Add row' }).click();
    await table.getByLabel('Row 2, column 1').fill('Spelt');
    assert.match(await kept(), /days \|\n\| Spelt \|\s+\|/);
    await table.getByRole('button', { name: 'Edit as Markdown' }).click();
    assert.ok((await text.innerText()).includes('| --- | --- |'));
    await caret('later.');
    await table.waitFor();
    // Kept for the next time, the file has it all, and everything can be undone.
    await page.screenshot({ path: `${OUT}local-formatted-after.png`, fullPage: true });
    const now = await kept();
    await save(t);
    assert.ok(read(t, RICH).endsWith(now), read(t, RICH));
    const undo = page.getByRole('toolbar').getByRole('button', { name: 'Undo', exact: true });
    for (let i = 0; i < 200 && await undo.isEnabled(); i++) await undo.click();
    assert.equal(await kept(), original);
    await page.reload();
    await text.getByRole('img').first().waitFor();
    await toggle.click();
    assert.ok((await text.innerText()).includes('**bold**'));
  },

  async 'sidebar: only the icons, to have more room to write'(t) {
    const { page } = t;
    await openLoaf(t);
    const side = page.locator('.sidebar');
    const width = async () => (await side.boundingBox()).width;
    const toggle = page.getByRole('button', { name: 'Sidebar', exact: true });
    const wide = await width();
    const text = (await page.locator('.stage').boundingBox()).width;
    await append(t, ' More.');
    await toggle.click();
    assert.ok(await width() < 70);
    assert.ok((await page.locator('.stage').boundingBox()).width > text + 150);
    assert.match(await page.locator('.cm-content').innerText(), / More\./);
    // Each icon is in the middle, still has its name, and does the same.
    const nav = page.getByRole('navigation', { name: 'Main' });
    for (const b of await side.locator('button:visible').all()) {
      const [box, icon] = [await b.boundingBox(), await b.locator('svg, img').first().boundingBox()];
      assert.ok(box.x >= 0 && box.x + box.width <= 60 && Math.abs(icon.x + icon.width / 2 - 29.5) < 2 && (await b.getAttribute('title')), JSON.stringify({ box, icon, html: await b.innerHTML() }));
    }
    await page.screenshot({ path: `${OUT}local-rail.png` });
    await nav.getByRole('button', { name: 'Media' }).click();
    await page.getByRole('heading', { name: 'Media', level: 1 }).waitFor();
    // Remembered, and back with the keyboard.
    await page.reload();
    await toggle.waitFor();
    assert.ok(await width() < 70);
    await page.keyboard.press('ControlOrMeta+Alt+s');
    await page.waitForFunction((w) => document.querySelector('.sidebar').getBoundingClientRect().width === w, wide);
    // In a small window the menu always has its names.
    await toggle.click();
    await page.setViewportSize({ width: 700, height: 800 });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.waitForTimeout(300);
    assert.ok(await width() > 200 && await nav.getByText('Site settings').isVisible());
    assert.equal(await toggle.count(), 0);
  },

  async 'look: sees what others published, unless that is turned off'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    const latest = page.getByRole('button', { name: 'Bring in 1 change from others' });
    const other = (name) => elsewhere(remote, (copy) => writeFileSync(join(copy, name), 'x\n'));
    other('one.txt');
    await page.reload();
    await latest.waitFor();
    assert.ok(!existsSync(join(t.folder, 'one.txt')), 'it only looks');
    // A required field that is empty, and a draft: told before it goes online.
    writeFileSync(join(t.folder, LOAF), read(t, LOAF).replace(/^description: .*$/m, 'description: ""').replace('draft: false', 'draft: true'));
    await page.reload();
    const dialog = await publishing(t);
    await dialog.getByText('Still empty, but required: Description.').waitFor();
    await dialog.getByText(/Still a draft/).waitFor();
    await page.screenshot({ path: `${OUT}local-publish-hints.png` });
    await page.getByRole('button', { name: 'App preferences' }).click();
    await page.getByLabel(/Look for changes from others/).uncheck();
    other('two.txt');
    await page.reload();
    await latest.waitFor();
    await page.waitForTimeout(1500);
    assert.equal(git(t.folder, 'rev-list', '--count', 'HEAD..origin/main').trim(), '1', 'it did not ask');
  },
};

const options = {
  'templates: the one a new page starts with is a setting': { patch: (text) => text
    .replace('"path": "[[workspace]]/content/pages" },', '"path": "[[workspace]]/content/pages", "contentTypes": ["post", "recipe"] },\n    { "title": "Recipes", "path": "[[workspace]]/content/recipes", "contentTypes": ["recipe"] },')
    .replace('"frontMatter.taxonomy.contentTypes": [', '"frontMatter.taxonomy.contentTypes": [\n    { "name": "recipe", "fields": [{ "title": "Title", "name": "title", "type": "string" }] },'), more: { '.frontmatter/templates/Post.md': '---\ntitle: "{{title}}"\nfmContentType: post\n---\n\nFrom the template.\n', '.frontmatter/templates/Session.md': '---\ntitle: "{{title}}"\n---\n' } },
  'app update: from the first screen': { updates: true },
  'app settings: a menu with every section, and the one in view': { updates: true },
  ...editingOptions,
  ...easierOptions,
  ...fieldsOptions,
  'app update: a message for every step, and the preferences': { updates: true },
  'home: goes on where I left off, and says what is next': { home: true },
  'autosave: what I write is in the file, and I publish one page from its own screen': { remote: true, autosave: true },
  'undo: the text, the fields and what AI did, also after it was saved': { autosave: true, ai: true },
  'undo: while it is being saved': { autosave: true },
  'inline: the AI changes a line in the text, to keep or undo': { ai: true },
  'inline: a slash asks the AI for something on that line': { ai: true },
  'ask: the line or the selection under a right-click goes to the chat': { ai: true },
  'look: sees what others published, unless that is turned off': { remote: true },
  'start: get a site from another place': { remote: true },
  'raw: pages that save themselves wait for a line that is not finished': { autosave: true },
  'raw: its button is at the end of the row with the tabs, also in a small panel': { ai: true },
  'languages: turned on, translated with AI, found in the list, and renamed together': { ai: true },
  'languages: a translation that is cut off is not made, and unsaved words go along': {
    ai: true,
    patch: (text) => text
      .replace('"path": "[[workspace]]/content/journal",', '"path": "[[workspace]]/content/journal", "defaultLocale": "en",')
      .replace('{', '{ "frontMatter.content.i18n": [{ "locale": "en", "title": "English" }, { "locale": "nl", "title": "Dutch", "path": "nl" }],'),
  },
  'actions: other languages, and the page on the website': {
    patch: (text) => text
      .replace('"path": "[[workspace]]/content/journal",', '"path": "[[workspace]]/content/journal", "defaultLocale": "en", "locales": [{ "locale": "en", "title": "English" }, { "locale": "nl", "title": "Dutch", "path": "nl" }],')
      .replace('{', '{ "frontMatter.website.host": "https://bakery.example/",'),
  },
  'actions: a page with a folder of its own moves with its images': { more: { 'content/journal/rye-folder/index.md': '---\ntitle: Rye in a folder\ndate: 2026-05-05\n---\n\n![](./one.png)\n', 'content/journal/rye-folder/one.png': PNG } },
  'select: run a script for several images, and delete several': { more: { 'public/images/one.png': PNG, 'public/images/two.png': PNG } },
  'get latest: brings changes in, and leaves mine alone and unsent': { remote: true },
  'get latest: content in a submodule': { submodule: true },
  'get latest: with a version of my own that was not sent yet': { remote: true },
  'ai: an answer in the chat is shown without its Markdown': { ai: true },
  'ai: words selected in the chat are quoted in the next message': { ai: true },
  'ai: suggestions and a chat that proposes a change to the page': { ai: true },
  'ai: Claude Code, through its own command line': { ai: true },
  'ai: a chat from before is opened again, and goes on': { ai: true },
  'fields: relationship, data file, blocks, JSON and file can be edited': {
    patch: (text) => text
      .replace('{', '{\n  "frontMatter.taxonomy.fieldGroups": [{ "id": "quote", "fields": [{ "name": "text", "title": "Text", "type": "string", "single": true }] }, { "id": "step", "fields": [{ "name": "minutes", "title": "Minutes", "type": "number" }] }],')
      .replace(/("name": "post",\s*"fields": \[)/, `$1
        { "name": "related", "title": "Related", "type": "contentRelationship", "contentTypeName": "post", "contentTypeValue": "slug" },
        { "name": "openOn", "title": "Open on", "type": "dataFile", "dataFileId": "hours", "dataFileKey": "day", "dataFileValue": "day" },
        { "name": "extra", "title": "Extra", "type": "json" },
        { "name": "recipeCard", "title": "Recipe card", "type": "file" },
        { "name": "sections", "title": "Sections", "type": "block", "fieldGroup": ["quote", "step"] },`),
  },
  'extensibility: also when the site is chosen on the first screen, and after a failed download': {
    more: { '.frontmatter/ui/external.js': "import { footer } from 'https://blocks.example/kit.js';\n(window.fmExternal ??= {}).getCardFooter = async (path, data) => footer(data.title);\n" },
    patch: (text) => text.replace('{', '{\n  "frontMatter.extensibility.scripts": ["[[workspace]]/.frontmatter/ui/external.js"],'),
  },
  "extensibility: the site's scripts draw cards, a panel and a field once trusted": {
    more: {
      // What @frontmatter/extensibility does when a site registers something.
      '.frontmatter/ui/external.js': `
        const ext = (window.fmExternal = window.fmExternal || {});
        window.footerCalls = [];
        ext.getCardFooter = async (filePath, data) => (window.footerCalls.push({ slug: data.slug }), 0) || '<div class="ext-footer">' + filePath.split('/').pop() + ' · ' + data.title + ' · ' + data.type + '</div>';
        ext.getCardTitle = async (filePath, data) => '<strong class="ext-title">' + String(data.title).toUpperCase() + '</strong>';
        ext.getPanelView = async (data) => ({ title: 'From the site', content: '<p>Words in the title: ' + String(data.title).split(' ').length + '</p>' });
        // A custom element, as a site's script would use: inline handlers are not allowed.
        customElements.define('ext-rating', class extends HTMLElement {
          connectedCallback() {
            this.innerHTML = '<div class="ext-field">Rating: ' + this.getAttribute('value') + ' <button type="button">More</button></div>';
            this.querySelector('button').addEventListener('click', () => window.fmRate());
          }
        });
        ext.getCustomFields = [{ name: 'rating', html: async (value, onChange) => { window.fmRate = () => onChange((Number(value) || 0) + 1); return '<ext-rating value="' + (value ?? 0) + '"></ext-rating>'; } }];
      `,
    },
    patch: (text) => text.replace('{', '{\n  "frontMatter.extensibility.scripts": ["[[workspace]]/.frontmatter/ui/external.js"],').replace(/("name": "post",\s*"fields": \[)/, '$1 { "name": "rating", "title": "Rating", "type": "customField", "customType": "rating" },'),
  },
  'settings: every setting, saved to the file it is in': {
    more: { '.frontmatter/configuration/site.json': '{\n  // Kept apart\n  "frontMatter.website.host": "https://first.example",\n  "frontMatter.sponsors.ai.enabled": true\n}\n' },
    patch: (text) => text.replace('{', '{\n  "frontMatter.extends": ["./.frontmatter/configuration/site.json"],'),
  },
  'paths: chosen in the dialog of the computer': { dialog: true },
  "trust: the site's own settings code runs only after the person says so": {
    more: {
      'frontmatter.config.js': "module.exports = async (config) => { require('node:fs').writeFileSync(require('node:path').join(__dirname, '..', 'ran.txt'), 'x'); return { ...config, 'frontMatter.website.host': 'https://from-code.example' }; };\n",
    },
    patch: (text) => text.replace('{', '{\n  "frontMatter.config.dynamicFilePath": "./frontmatter.config.js",'),
  },
  'settings: the sections of a form are under its name, with the one in view': { patch: (text) => reviewed(text).replace('{', '{\n  "frontMatter.old.thing": true,') },
  'branches: make one, work on it, and go back': { remote: true },
  'pull request: asked once, sent, looked at, accepted, and back': { github: true },
  'pull request: without the tool of GitHub it is finished there': { github: true, patch: reviewed },
  'pull request: no is remembered here, and the setting turns it on': { github: true },
  'reviews: read one of someone else, ask for changes, approve and merge': { github: true, patch: reviewed },
  'reviews: say something about one line, and answer what is there': { github: true, patch: reviewed },
  'reviews: the site runs with the changes, in a copy that goes away again': { github: true, patch: reviewed },
  'reviews: who may only read can answer, and signing in comes first': { github: true, patch: reviewed },
  'reviews: content in a repository of its own, from sending it to using it': { github: true, submodule: true, patch: reviewed },
  'reviews: a site that cannot have them says why, in the settings and in the menu': { submodule: true },
  'pull request: a site that is not on GitHub publishes as usual': { remote: true, patch: reviewed },
  'publish: saved changes go to the repository': { remote: true },
  'publish: look at each change, leave one out, undo one': { remote: true },
  'changes: all of them on a page, for when there are many': { remote: true },
  'publish: brings in what others published': { remote: true },
  'publish: the same page changed elsewhere is not overwritten': { remote: true },
  'combine: two versions of a page are made into one, and published': { remote: true },
  'publish: content in a submodule goes first, then the site': { submodule: true },
  'review: a script in a folder without Git can be undone': { withGit: false }, 'review: the chat gives each answer once, and what I wrote since is kept': { ai: true },
  'without git: a plain folder works too': { withGit: false }, 'setup: a folder without settings gets the setup screen': { without: ['frontmatter.json'], setup: true } };
options['setup: a new Hugo site is set up from what it has, without AI'] = {
  setup: true, only: { 'hugo.toml': "baseURL = 'https://bakery.dev/'\ntitle = 'Bakery'\n", 'archetypes/default.md': "+++\ndate = '{{ .Date }}'\ndraft = true\ntitle = '{{ replace .File.ContentBaseName \"-\" \" \" | title }}'\n+++\n", 'content/.gitkeep': '', 'static/.gitkeep': '' },
};
options['setup: with AI, each suggestion can be left out'] = { without: ['frontmatter.json'], setup: true, ai: true };
options['ai: the model, how long it thinks and the mode are chosen where AI helps'] = { ai: true };
options['formatted: writing without seeing the Markdown'] = {
  more: {
    'content/journal/rich.md': `---
title: Everything in it
fmContentType: post
---

## First heading

Some **bold**, _italic_, ~~gone~~ and \`code\` with [a link](https://example.com) in it.

- Bullet one
- Bullet two that is so long that it has to go on at the next line of the text, right under where it started and not under the bullet
  - Inside
- [ ] To do

> A quote
> of two lines

Just plain words here.

1. One
2. Two

## Second heading

![A loaf](/images/loaf.svg)

{{< caption-new "/images/loaf.svg" "It&#39;s a loaf" "data:image/png;base64,AAAA" "10" >}}

| Bread | Time |
| --- | --- |
| Rye | One day |

\`\`\`js
const a = 1;
\`\`\`

---

{{< tip >}} A 2 * 3 * 4 [note] \\* end {{< /tip >}}
`,
  },
};
options['settings: suggestions of AI are changes to save, not saved ones'] = { ai: true };
options['first time: looks at this computer, and helps with what is missing'] = { computer: true };
options["fields: the site's own scripts fill in a field"] = {
  ai: true,
  more: {
    'scripts/shout.mjs': "const data = JSON.parse(process.argv[4].replace(/%27/g, \"'\"));\nconsole.log(JSON.stringify({ fmAction: 'fieldAction', fmFieldValue: data.title.toUpperCase() }));\n",
    'scripts/options.mjs': "const answer = process.argv.slice(5).find((a) => a.startsWith('pick='));\nconsole.log(JSON.stringify(answer ? { fmAction: 'fieldAction', fmFieldValue: answer.slice(5) } : { questions: [{ name: 'pick', message: 'Choose the best title', options: ['First one', 'Second one'] }] }));\n",
    'scripts/broken.mjs': "console.error('No model is running');\nprocess.exit(1);\n",
  },
  patch: (text) => {
    const config = parseJsonc(text, [], { allowTrailingComma: true });
    const title = config['frontMatter.taxonomy.contentTypes'].find((c) => c.name === 'post').fields.find((f) => f.name === 'title');
    title.actions = [{ title: 'Shout the title', script: './scripts/shout.mjs', command: '~/.nvm/versions/node/v1.0.0/bin/node' }, { title: 'Suggest titles', script: './scripts/options.mjs' }, { title: 'Broken one', script: './scripts/broken.mjs' }];
    return JSON.stringify(config, null, 2);
  },
};
options['placeholders: a script fills in a new page once the folder is trusted'] = {
  more: { 'scripts/card.mjs': "import { mkdirSync, writeFileSync } from 'node:fs';\nconst [, , root, , title] = process.argv;\nif (title.startsWith('Fail')) { console.error('The oven is off'); process.exit(1); }\nmkdirSync(`${root}/public/social`, { recursive: true });\nwriteFileSync(`${root}/public/social/card.svg`, `<svg>${title}</svg>`);\nconsole.log('/social/card.svg');\n" },
  patch: (text) => {
    const config = parseJsonc(text, [], { allowTrailingComma: true });
    config['frontMatter.content.placeholders'] = [{ id: 'card', script: './scripts/card.mjs' }, { id: 'sign', value: 'By the bakers' }];
    for (const type of config['frontMatter.taxonomy.contentTypes']) {
      type.fields.push({ name: 'card', title: 'Card', type: 'string', single: true, required: true, default: '{{card}}' }, { name: 'signed', title: 'Signed', type: 'string', single: true, default: '{{sign}}' });
    }
    return JSON.stringify(config, null, 2);
  },
};
options['new page: inside another one, and a script runs after it is made'] = {
  more: {
    'content/pages/book/index.md': '---\ntitle: The book\n---\n\nHi.\n',
    'scripts/stamp.mjs': "import { readFileSync, writeFileSync } from 'node:fs';\nconst file = process.argv[3];\nwriteFileSync(file, readFileSync(file, 'utf8').replace('---\\n', '---\\nstamped: yes\\n'));\n",
  },
  patch: (text) => {
    const config = parseJsonc(text, [], { allowTrailingComma: true });
    config['frontMatter.taxonomy.contentTypes'].push({ name: 'chapter', fields: [{ name: 'title', title: 'Title', type: 'string', single: true }] });
    config['frontMatter.custom.scripts'].push({ title: 'Stamp it', script: './scripts/stamp.mjs', command: 'node', hidden: true });
    return JSON.stringify(config, null, 2);
  },
};
options["list: the site's own filters"] = {
  more: { 'content/journal/featured-one.md': '---\ntitle: Featured one\nfmContentType: post\nfeatured: true\n---\n\nText.\n' },
  patch: (text) => JSON.stringify({ ...parseJsonc(text, [], { allowTrailingComma: true }), 'frontMatter.content.filters': ['contentFolders', { title: 'Content Type', name: 'fmContentType' }, { title: 'Featured', name: 'featured' }] }, null, 2),
};
options['usual: starts without Markdown marks, and remembers when someone wants them'] = { usual: true };
options['usual: an address is typed between its brackets, and hidden when it is done'] = { usual: true };
options['usual: Enter at a link or in bold keeps it whole, also in a list'] = { usual: true };
options['usual: Tab and Shift+Tab change the level in a list'] = { usual: true };
options['blocks: dragged to another place, with names people read'] = {
  patch: (text) => {
    const config = parseJsonc(text, [], { allowTrailingComma: true });
    config['frontMatter.taxonomy.fieldGroups'] = [{ id: 'pull_quote', fields: [{ name: 'text', title: 'Text', type: 'string', single: true }] }, { id: 'bakingStep', fields: [{ name: 'minutes', title: 'Minutes', type: 'number' }] }];
    config['frontMatter.taxonomy.contentTypes'].find((c) => c.name === 'post').fields.push({ name: 'sections', title: 'Sections', type: 'block', fieldGroup: ['pull_quote', 'bakingStep'] });
    return JSON.stringify(config, null, 2);
  },
};
options['start: a site can open by itself'] = { more: { 'public/favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#b4602a"/></svg>' } };
/** A computer where nothing is installed, and what installing would add. */
function computer(dir) {
  const [bin, home] = [join(dir, 'bin'), join(dir, 'home')];
  mkdirSync(bin, { recursive: true });
  mkdirSync(home, { recursive: true });
  const script = (name, text) => writeFileSync(join(bin, name), `#!/bin/sh\n${text}`, { mode: 0o755 });
  return {
    env: { HOME: home, PATH: bin },
    approve: () => writeFileSync(join(dir, 'approved'), ''),
    install: () => {
      script('node', 'echo v20.1.0\n');
      script('git', `PATH=/usr/bin:/bin
case "$1 $2" in
  "--version ") echo "git version 2.50.1" ;;
  "config --get") cat "${dir}/$3" ;;
  "config --global") echo "$4" > "${dir}/$3" ;;
  "credential fill") [ -f "${dir}/set-up" ] && printf 'username=ann\\npassword=very-secret\\n' ;;
esac
`);
      script('gh', `PATH=/usr/bin:/bin
if [ "$2" = setup-git ]; then touch "${dir}/set-up"; exit 0; fi
echo "! First copy your one-time code: AB12-CD34" >&2
echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
while [ ! -f "${dir}/approved" ]; do sleep 0.1; done
`);
    },
  };
}
const wanted = process.argv[2] ?? '';
const chosen = Object.entries({ ...scenarios, ...editing, ...easier, ...fields }).filter(([name]) => wanted.split('|').some((w) => name.includes(w)));
const started = Date.now();
const base = mkdtempSync(join(tmpdir(), 'frontmatter-local-'));
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;

async function runOne([name, run], index) {
  // What the dialog of the computer answers, and what it was asked.
  const [choice, asked] = [{ path: null }, []];
  // An update as the app around the server would tell it. What the page asks is in `commands`.
  const updates = { commands: [], now: { status: 'idle', currentVersion: '0.1.0', availableVersion: null, downloadedVersion: null, percent: null, notes: null, error: null, canRetry: false, disabledReason: null, channel: 'stable', checkedAt: null, updatedTo: null } };
  const host = {
    ...(options[name]?.dialog && {
      pickFolder: async (title, from) => (asked.push({ title, from }), choice.path),
      pickFile: async (title, from, extensions) => (asked.push({ title, from, extensions }), choice.path),
    }),
    ...(options[name]?.updates && { updates: { state: () => updates.now, run: (command) => void updates.commands.push(command) } }),
  };
  const folder = join(base, String(index), 'site');
  mkdirSync(folder, { recursive: true });
  makeSite(folder, options[name]);
  const hub = options[name]?.github && options[name].submodule ? fakeGitHubs(join(base, String(index), 'hub'), folder, { remotes: { site: join(base, String(index), 'site.git'), content: join(base, String(index), 'content.git') } }) : options[name]?.github ? fakeGitHub(join(base, String(index), 'hub'), join(base, String(index), 'site.git'), folder) : null;
  const machine = options[name]?.computer ? computer(join(base, String(index), 'computer')) : null;
  const launched = [];
  // Most scenarios are about what happens at the moment something is saved, so they do that themselves.
  mkdirSync(join(base, String(index), 'data'), { recursive: true });
  writeFileSync(join(base, String(index), 'data', 'preferences.json'), JSON.stringify({ autosave: options[name]?.autosave ? 'on' : 'off' }));
  const app = await startLocalApp({ dataDir: join(base, String(index), 'data'), folder, env: machine?.env ?? hub?.env, launch: async (program, args, cwd) => void launched.push({ program, args, cwd }), host, aiTools: options[name]?.ai ? [{ id: 'test', name: 'Test tool', command: process.execPath, args: [new URL('../ai/fake-agent.mjs', import.meta.url).pathname, '--models', '--long-names'] }, { id: 'claude', name: 'Claude Code', command: process.execPath, args: [new URL('../ai/fake-claude.mjs', import.meta.url).pathname], speaks: 'claude' }, ...['copilot', 'gemini', 'antigravity'].map((id) => ({ id, name: id, command: 'not-installed-here', args: [] }))] : [{ id: 'copilot', name: 'x', command: 'not-installed-here', args: [] }, { id: 'gemini', name: 'x', command: 'not-installed-here', args: [] }, { id: 'antigravity', name: 'x', command: 'not-installed-here', args: [] }, { id: 'claude', name: 'x', command: 'not-installed-here', args: [] }] });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  if (!options[name]?.usual) {
    // Most scenarios type Markdown, and look at it.
    await context.addInitScript(() => {
      try {
        if (!localStorage.getItem('editor-layout')) localStorage.setItem('editor-layout', '{"markdown":true}');
      } catch {
        // A page without storage, such as an empty one.
      }
    });
  }
  const page = onlySeen(await context.newPage());
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(process.env.STACK ? e.stack : e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of (4\d\d)/.test(m.text()) && problems.push(m.text()));
  try {
    await page.goto(options[name]?.setup || options[name]?.home ? app.url : `${app.url}&view=content`);
    if (!options[name]?.setup) {
      await page.getByRole('heading', { level: 1 }).waitFor();
    }
    const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    const t = { ...machine, hub, launched, updates, page, context, app, disk: diskOf(folder), choice, asked, folder, cookie, dataDir: join(base, String(index), 'data') };
    await run(t);
    assert.deepEqual(problems.filter((p) => !t.expected?.test(p)), [], 'errors in the browser console');
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    await page.screenshot({ path: `${OUT}local-failed-${index}.png` }).catch(() => {});
    const line = /(?:local|editing|easier|fields)\.mjs:\d+/.exec(e.stack ?? '')?.[0];
    console.log(`✗ ${name}${line ? ` (${line})` : ''}\n  ${String(e.message).split('\n').slice(0, 14).join('\n  ')}\n  ${problems.join('\n  ')}`);
  } finally {
    await context.close();
    await app.close();
  }
}

try {
  const queue = chosen.map((s, i) => [s, i]);
  await Promise.all(Array.from({ length: Math.max(2, Math.min(8, Math.floor(cpus().length / 2))) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await runOne(...next);
    }
  }));
} finally {
  await browser.close();
  rmSync(base, { recursive: true, force: true });
}
console.log(`${chosen.length - failed} of ${chosen.length} passed in ${((Date.now() - started) / 1000).toFixed(0)}s`);
process.exitCode = failed ? 1 : 0;
