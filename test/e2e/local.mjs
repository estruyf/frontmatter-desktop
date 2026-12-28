// Browser tests of the desktop app's server: a site in a folder on this computer, in the
// installed Chrome. Each scenario has its own copy of the sample site and its own server.
//   npm run desktop:build && npm run test:local            all scenarios
//   npm run test:local -- save                              only scenarios with "save" in their name

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { startLocalApp } from '../../scripts/local.mjs';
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
function makeSite(folder, { withGit = true, without = [], remote = false, submodule = false, more = {}, patch } = {}) {
  const all = Object.entries({ ...files, ...more, ...(patch ? { 'frontmatter.json': patch(files['frontmatter.json']) } : {}) }).filter(([path]) => !without.includes(path));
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
  if (remote || submodule) {
    bare(folder, join(folder, '..', 'site.git'));
  }
}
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
const saved = ({ page }) => page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
const save = async (t) => {
  await t.page.getByRole('button', { name: 'Save', exact: true }).click();
  await saved(t);
};
const append = async ({ page }, text) => {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text);
};
const tab = ({ page }, name) => page.getByRole('navigation', { name: 'Dashboards' }).getByRole('button', { name }).click();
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
    await page.getByRole('button', { name: /Our country loaf/ }).waitFor();
    assert.equal(await page.locator('.crumb').innerText(), 'site');
    // No GitHub in sight: no sign out, no draft, no branch to publish to.
    assert.equal(await page.getByLabel('Sign out').count(), 0);
    await openLoaf(t);
    assert.equal(await page.getByRole('button', { name: 'Save draft' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Publish…' }).count(), 0);
    await page.screenshot({ path: `${OUT}local-editor.png` });
    await page.locator('.crumb').click();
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
    await page.getByRole('button', { name: /^Publish/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish' });
    await dialog.getByText(LOAF).waitFor();
    await page.screenshot({ path: `${OUT}local-publish.png` });
    await dialog.getByLabel(/Describe the change/).fill('A better title');
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 1 change.' }).waitFor();
    assert.equal(git(remote, 'log', '-1', '--format=%s', 'main').trim(), 'A better title');
    assert.match(git(remote, 'show', `main:${LOAF}`), /Published loaf/);
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    // Nothing left to send: the dialog says so.
    await page.getByRole('button', { name: /^Publish/ }).click();
    await dialog.getByText('Nothing has changed since the last time.').waitFor();
  },

  async 'publish: brings in what others published'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    elsewhere(remote, (copy) => writeFileSync(join(copy, 'content/journal/from-afar.md'), '---\ntitle: From afar\ndate: 2026-12-01\n---\n\nHello.\n'));
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine too');
    await save(t);
    await page.getByRole('button', { name: /^Publish/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish' });
    await dialog.getByText('1 change from others will be brought in first.').waitFor();
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('status').filter({ hasText: /Published 1 change\. Received 1 change from others\./ }).waitFor();
    assert.ok(existsSync(join(t.folder, 'content/journal/from-afar.md')));
    assert.match(git(remote, 'show', `main:${LOAF}`), /Mine too/);
    await page.getByRole('button', { name: 'All content' }).click();
    await page.getByRole('button', { name: /From afar/ }).waitFor();
  },

  async 'publish: the same page changed elsewhere is not overwritten'(t) {
    const { page } = t;
    const remote = join(t.folder, '..', 'site.git');
    elsewhere(remote, (copy) => writeFileSync(join(copy, LOAF), readFileSync(join(copy, LOAF), 'utf8').replace(/^title: .*$/m, 'title: Theirs')));
    const theirs = git(remote, 'rev-parse', 'main').trim();
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await save(t);
    await page.getByRole('button', { name: /^Publish/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish' });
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
    await page.getByRole('button', { name: /^Publish/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish' });
    await dialog.getByText('content/journal/country-loaf.md').waitFor();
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
    await page.getByRole('button', { name: /^Publish/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish' });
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
    await tab(t, 'Settings');
    await page.getByText(/That runs once you trust this folder/).first().waitFor().catch(() => {});
    await tab(t, 'Content');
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
    await page.getByRole('heading', { name: 'Content' }).waitFor();
    assert.equal(await banner.count(), 0);
  },

  async 'settings: every setting, saved to the file it is in'(t) {
    const { page } = t;
    const extended = '.frontmatter/configuration/site.json';
    await tab(t, 'Settings');
    await part(t, 'All settings');
    await page.getByRole('status').filter({ hasText: /98 of 98/ }).waitFor();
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
    await dialog.getByText(extended).waitFor();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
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
    await page.locator('.ext-footer').first().waitFor();
    assert.equal(asked, 2);
    const note = page.getByRole('note', { name: 'This site’s own cards and fields' });
    assert.equal(await note.count(), 0);
    // Nothing of it stays behind for another site.
    await page.getByTitle('Choose another site').click();
    await page.getByRole('heading', { name: 'Your sites' }).waitFor();
    assert.equal(await page.evaluate(() => typeof window.fmExternal), 'undefined');
    // Without the internet it is said, and can be tried again.
    down = true;
    await page.getByRole('button', { name: /^site/ }).first().click();
    await note.getByText(/could not be loaded/).waitFor();
    down = false;
    await note.getByRole('button', { name: 'Try again' }).click();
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
    await page.getByLabel('Sort').selectOption('title');
    await page.getByLabel('Sort').selectOption('date');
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
    await page.screenshot({ path: `${OUT}local-extensibility-panel.png` });
    await save(t);
    assert.match(read(t, LOAF), /^rating: 1$/m);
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
    await sections.getByRole('button', { name: 'quote' }).click();
    await page.getByRole('group', { name: 'Sections 1' }).getByLabel('Text').fill('Crust first.');
    await sections.getByRole('button', { name: 'step' }).click();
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
    await tab(t, 'Settings');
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
    await tab(t, 'Content');
    await openLoaf(t);
    // A suggestion for the title is only in the page once it is picked.
    const title = page.locator('.field', { has: page.getByLabel('Title *') });
    await title.getByRole('button', { name: 'Suggest' }).click();
    await title.getByRole('group', { name: 'Suggestions' }).getByRole('button', { name: 'Hello, world.' }).click();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Hello, world.');
    // The chat reads the page as it is in the editor, not as it is on disk.
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill(`read:${LOAF}`);
    await chat.getByRole('button', { name: 'Send' }).click();
    await chat.getByText(/\[read: ---[\s\S]*title: "?Hello, world\."?/).waitFor();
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
    // The message box stays in view however long the conversation gets; the page stays put.
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).click();
    const ask = await chat.getByLabel('Message').boundingBox();
    const tabs = await page.getByRole('group', { name: 'Side' }).boundingBox();
    assert.ok(ask.y + ask.height < 860 && tabs.y < 220, JSON.stringify({ ask, tabs }));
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
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).click();
    await chat.getByLabel('Message').fill('permission');
    await chat.getByRole('button', { name: 'Send' }).click();
    await chat.getByRole('group', { name: 'Permission' }).getByRole('button', { name: 'Reject' }).click();
    await chat.getByText('[permission: no]').waitFor();
  },

  async 'ai: Claude Code, through its own command line'(t) {
    const { page } = t;
    await tab(t, 'Settings');
    await part(t, 'AI assistant');
    await page.getByRole('radio', { name: /Claude Code/ }).check();
    await tab(t, 'Content');
    await openLoaf(t);
    const before = read(t, LOAF);
    const title = page.locator('.field', { has: page.getByLabel('Title *') });
    await title.getByRole('button', { name: 'Suggest' }).click();
    await title.getByRole('group', { name: 'Suggestions' }).getByRole('button', { name: 'Not saved yet' }).click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).click();
    const chat = page.getByRole('group', { name: 'Chat' });
    await chat.getByLabel('Message').fill(`edit ${LOAF}: Not saved yet => Better title`);
    await chat.getByRole('button', { name: 'Send' }).click();
    const card = chat.getByRole('group', { name: `Change to ${LOAF}` });
    await card.getByRole('button', { name: 'Use this' }).click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Fields' }).click();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Better title');
    assert.equal(read(t, LOAF), before, 'nothing is written to disk');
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
    near(await width('.editor'), 1320);
    near(await width('.panes > .fields'), 512);
    await page.locator('.view-menu summary').click();
    await page.getByRole('button', { name: 'Use the full width' }).click();
    assert.ok((await width('.panes')) > 1800);
    near(await width('.panes > .fields'), 560);
    // Going to another tab moves nothing: not the panel, and not the text next to it.
    const side = page.getByRole('group', { name: 'Side' });
    const same = async () => {
      const at = () => page.locator('.panes').evaluate((e) => [...e.children].map((c) => { const { left, top, width: w } = c.getBoundingClientRect(); return [left, top, w]; }));
      const before = await at();
      await side.getByRole('button', { name: 'Site' }).click();
      assert.deepEqual(await at(), before);
      await side.getByRole('button', { name: 'Fields' }).click();
      assert.deepEqual(await at(), before);
    };
    await same();
    await drag(-340);
    near(await width('.panes > .fields'), 900);
    await same();
    await page.screenshot({ path: `${OUT}local-layout.png` });
    // Neither side can be pushed away.
    await drag(-3000);
    assert.ok((await width('.panes > .sheet')) >= 358);
    await drag(3000);
    near(await width('.panes > .fields'), 300);
    await page.getByRole('separator').dblclick();
    near(await width('.panes > .fields'), 560);
    await drag(-40);
    await page.getByRole('separator').press('ArrowRight');
    near(await width('.panes > .fields'), 576);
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
      assert.ok((await width('.panes')) > 1800);
      near(await width('.panes > .fields'), 576);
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
    const menu = page.locator('.view-menu');
    const choose = async (name) => {
      await menu.locator('summary').click();
      await menu.getByRole('button', { name }).click();
    };
    const fields = page.getByLabel('Title *');
    const text = page.locator('.cm-content');
    const width = (selector) => page.locator(selector).evaluate((e) => Math.round(e.getBoundingClientRect().width));
    await menu.locator('summary').click();
    await page.screenshot({ path: `${OUT}local-view-menu.png` });
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate((e) => e.open), false);

    // The markdown, and how it reads, which follows while typing and scrolling.
    await append(t, `\n\n${Array.from({ length: 40 }, (_, i) => `## Part ${i + 1}\n\nSome text for part ${i + 1}.`).join('\n\n')}`);
    await choose(/^Writing preview/);
    const preview = page.getByRole('article', { name: 'Preview' });
    await preview.getByRole('heading', { name: 'Part 40' }).waitFor();
    assert.equal(await fields.isVisible(), false);
    assert.equal(await page.getByRole('button', { name: 'Preview', exact: true }).count(), 0);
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
    await choose(/^Focus/);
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
    await choose(/^Site preview/);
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
    await page.getByRole('button', { name: 'All content' }).click();
    await page.getByRole('button', { name: /Keeping a starter alive/ }).first().click();
    await page.locator('iframe[title="Your site"]').waitFor();

    // With the keyboard, and back to how it was.
    const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
    await page.keyboard.press(mac ? 'Control+Meta+Digit2' : 'Alt+Digit2');
    await page.locator('.view-focus').waitFor();
    await page.keyboard.press(mac ? 'Control+Meta+Digit1' : 'Alt+Digit1');
    await fields.waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    await choose(/^Writing preview/);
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
    await page.getByLabel('Title', { exact: true }).fill('Fresh soup');
    await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
    await append(t, 'Lunch.');
    const path = (await page.locator('.page-path').first().innerText()).trim();
    assert.ok(!existsSync(join(t.folder, path)));
    await save(t);
    assert.match(read(t, path), /title: Fresh soup/);
    assert.match(read(t, path), /Lunch\./);
    await page.getByRole('button', { name: 'All content' }).click();
    await page.getByRole('button', { name: /Fresh soup/ }).waitFor();
  },

  async 'image: pasted into the text, saved next to the others'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.evaluate(([b64]) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'crumb.png', { type: 'image/png' }));
      document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [PNG.toString('base64')]);
    await page.getByRole('button', { name: 'Plain image' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await save(t);
    const image = /!\[[^\]]*\]\(([^)]+crumb\.png)\)/.exec(read(t, LOAF))?.[1];
    assert.ok(image, 'the image is in the text');
    assert.deepEqual(readFileSync(join(t.folder, 'public', image)), PNG);
    await tab(t, 'Media').catch(() => page.getByRole('button', { name: 'All content' }).click().then(() => tab(t, 'Media')));
    await page.getByPlaceholder('Search by name or folder').fill('crumb');
    await page.getByText('crumb.png').first().waitFor();
  },

  async 'delete: removes the file'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByLabel('Delete page').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: /starter/i }).first().waitFor();
    assert.ok(!existsSync(join(t.folder, LOAF)));
  },

  async 'settings: saved to frontmatter.json, comments kept'(t) {
    const { page } = t;
    const before = read(t, 'frontmatter.json');
    await tab(t, 'Settings');
    await part(t, 'General');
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
    await page.locator('.menu:not(.view-menu) summary').click();
    await page.locator('.menu:not(.view-menu)').getByRole('button', { name: 'Write a description' }).click();
    await page.getByRole('dialog').getByText(/description/i).first().waitFor();
    await page.screenshot({ path: `${OUT}local-script.png` });
    // The folder is the person's own: the run leaves nothing behind in it.
    assert.equal(git(t.folder, 'status', '--porcelain').trim(), '');
    assert.ok(existsSync(join(t.folder, '.git', 'HEAD')));
  },

  async 'site: runs from the folder and shows the page'(t) {
    const { page } = t;
    const head = git(t.folder, 'rev-parse', 'HEAD').trim();
    await tab(t, 'Site');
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
    const next = page.getByRole('button', { name: 'Next' });
    await next.click();
    await page.getByRole('heading', { name: 'Which folders have your pages?' }).waitFor();
    await page.getByRole('checkbox', { name: /Journal/ }).check();
    await page.screenshot({ path: `${OUT}local-setup-pages.png` });
    await next.click();
    await next.click();
    await page.getByRole('heading', { name: 'Ready to start' }).waitFor();
    await page.screenshot({ path: `${OUT}local-setup-ready.png` });
    await page.getByRole('button', { name: 'Save and start writing' }).click();
    await page.getByRole('heading', { name: 'Content' }).waitFor();
    await page.getByRole('button', { name: /Our country loaf/ }).first().waitFor();
    assert.ok(existsSync(join(t.folder, 'frontmatter.json')));
    // What to do next is told once, and can be put away.
    const guide = page.getByRole('region', { name: 'Getting started' });
    await guide.getByRole('button', { name: 'Open a page' }).click();
    await page.getByLabel(/^Title/).first().waitFor();
    await page.getByRole('button', { name: 'All content' }).click();
    await guide.getByText('Done:').or(guide.getByLabel('Done:')).first().waitFor();
    await page.screenshot({ path: `${OUT}local-guide.png` });
    await guide.getByRole('button', { name: 'Hide' }).click();
    await page.reload();
    await page.getByRole('button', { name: /Our country loaf/ }).first().waitFor();
    assert.equal(await guide.count(), 0);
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
    await tab(t, 'Settings');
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
    await tab(t, 'Content');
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
    const menu = page.locator('.page-menu');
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
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1360 && box.y + box.height <= 860, JSON.stringify(box));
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
    await page.getByLabel('Search content').fill(last);
    await pinned.waitFor({ state: 'detached' });
    await page.getByLabel('Search content').fill('');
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
    await page.getByRole('button', { name: 'All content' }).click();
    await actions('Our country loaf');
    assert.ok(await item('Rename…').isDisabled() && await item('Move to another folder…').isDisabled());
    await page.keyboard.press('Escape');
    await card('Our country loaf').getByRole('button').first().click();
    await save(t);
    await page.getByRole('button', { name: 'All content' }).click();

    // Move, from a row this time.
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await actions('Our country loaf');
    await page.screenshot({ path: `${OUT}local-actions-rows.png` });
    await item('Move to another folder…').click();
    await dialog.getByLabel('Folder').selectOption('content/pages');
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(existsSync(join(t.folder, `content/pages/${name}.md`)));
    await card('Our country loaf').getByText(`content/pages/${name}.md`).waitFor();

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
    await page.locator('.page-menu').getByRole('button', { name: 'Rename…' }).click();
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
    const menu = page.locator('.page-menu');
    const actions = () => page.locator('.pages > li').filter({ hasText: 'Our country loaf' }).getByRole('button', { name: 'Actions', exact: true }).click();
    await actions();
    assert.match(await menu.getByRole('link', { name: 'Open on the website' }).getAttribute('href'), /^https:\/\/bakery\.example\/.*country-loaf\/?$/);
    await menu.getByRole('button', { name: 'Start a translation in Dutch' }).click();
    await page.getByLabel('Title *').fill('Ons boerenbrood');
    await save(t);
    assert.match(read(t, 'content/journal/nl/country-loaf.md'), /Ons boerenbrood/);
    assert.match(read(t, LOAF), /Our country loaf/);
    await page.getByRole('button', { name: 'All content' }).click();
    await actions();
    await menu.getByRole('button', { name: 'Open in Dutch' }).click();
    await page.getByLabel('Title *').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Ons boerenbrood');
  },

  async 'paths: chosen in the dialog of the computer'(t) {
    const { page, asked } = t;
    await tab(t, 'Settings');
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
    await part(t, 'General');
    t.choice.path = join(t.folder, 'content/journal');
    await page.getByRole('region', { name: 'Images' }).getByRole('button', { name: 'Choose…' }).click();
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
    await tab(t, 'Settings');
    await page.getByRole('heading', { name: 'General', exact: true }).waitFor();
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
    await tab(t, 'Data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    await page.getByLabel('Closes at').fill('17:30');
    await tab(t, 'Media');
    await page.getByRole('heading', { name: 'Media' }).waitFor();
    await tab(t, 'Data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    assert.equal(await page.getByLabel('Closes at').inputValue(), '17:30');
    // On this computer it is a save, not a commit.
    assert.equal(await page.getByRole('button', { name: /^Commit/ }).count(), 0);
    await save(t);
    assert.match(read(t, 'data/hours.json'), /17:30/);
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

  async 'review: snippets are renamed and deleted by name'(t) {
    const { page } = t;
    await tab(t, 'Settings');
    await part(t, 'Snippets');
    const list = page.getByRole('list', { name: 'Snippets' });
    await list.getByRole('button', { name: 'Captioned image' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await name.click();
    await name.press('ControlOrMeta+a');
    // A name that is a number goes to the front of the file's list.
    await page.keyboard.type('2');
    await page.keyboard.type('nd image');
    assert.equal(await name.inputValue(), '2nd image');
    await list.getByRole('button', { name: '2nd image' }).waitFor();
    assert.deepEqual((await list.getByRole('button').allInnerTexts()).sort(), ['2nd image', 'Tip', 'Video player']);
    await list.getByRole('button', { name: 'Tip' }).click();
    assert.equal(await name.inputValue(), 'Tip');
    // Not finished: said, not a blank screen.
    await page.getByLabel('Text', { exact: true }).fill('Hello [[#name]]');
    await page.getByText('not closed').first().waitFor();
    await tab(t, 'Snippets');
    await page.getByRole('heading', { name: 'Snippets' }).waitFor();
  },

  async 'review: the code of a script stays while I look at another part'(t) {
    const { page } = t;
    await tab(t, 'Settings');
    await part(t, 'Scripts');
    await page.getByRole('button', { name: /^Count all words/ }).click();
    const code = page.getByLabel('Code', { exact: true });
    await page.getByText('Show the code').click();
    await code.fill('// mine');
    await part(t, 'General');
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
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Chat' }).click();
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
    for (const name of ['Content', 'Media', 'Data', 'Snippets', 'Insights', 'Site', 'Settings']) {
      await tab(t, name);
      await page.waitForTimeout(250);
      assert.equal(await wide(), 0, `${name} is wider than the screen`);
      // The tab that is open can be seen, in a row that scrolls.
      const at = await page.getByRole('navigation', { name: 'Dashboards' }).getByRole('button', { name }).boundingBox();
      assert.ok(at.x >= -1 && at.x + at.width <= 391, `${name}: ${JSON.stringify(at)}`);
    }
    await tab(t, 'Content');
    await openLoaf(t);
    assert.equal(await wide(), 0, 'the editor is wider than the screen');
    await page.screenshot({ path: `${OUT}local-editor-phone.png` });
  },

  async 'review: a script in a folder without Git can be undone'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.menu:not(.view-menu) summary').click();
    await page.locator('.menu:not(.view-menu)').getByRole('button', { name: 'Make a social image' }).click();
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
};

const options = {
  'start: get a site from another place': { remote: true },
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
  'ai: suggestions and a chat that proposes a change to the page': { ai: true },
  'ai: Claude Code, through its own command line': { ai: true },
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
  'publish: saved changes go to the repository': { remote: true },
  'publish: brings in what others published': { remote: true },
  'publish: the same page changed elsewhere is not overwritten': { remote: true },
  'publish: content in a submodule goes first, then the site': { submodule: true },
  'review: a script in a folder without Git can be undone': { withGit: false }, 'review: the chat gives each answer once, and what I wrote since is kept': { ai: true },
  'without git: a plain folder works too': { withGit: false }, 'setup: a folder without settings gets the setup screen': { without: ['frontmatter.json'], setup: true } };
const wanted = process.argv[2] ?? '';
const chosen = Object.entries(scenarios).filter(([name]) => wanted.split('|').some((w) => name.includes(w)));
const started = Date.now();
const base = mkdtempSync(join(tmpdir(), 'frontmatter-local-'));
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;

async function runOne([name, run], index) {
  // What the dialog of the computer answers, and what it was asked.
  const [choice, asked] = [{ path: null }, []];
  const host = options[name]?.dialog && {
    pickFolder: async (title, from) => (asked.push({ title, from }), choice.path),
    pickFile: async (title, from, extensions) => (asked.push({ title, from, extensions }), choice.path),
  };
  const folder = join(base, String(index), 'site');
  mkdirSync(folder, { recursive: true });
  makeSite(folder, options[name]);
  const app = await startLocalApp({ dataDir: join(base, String(index), 'data'), folder, host: host || undefined, aiTools: options[name]?.ai ? [{ id: 'test', name: 'Test tool', command: process.execPath, args: [new URL('../ai/fake-agent.mjs', import.meta.url).pathname] }, { id: 'claude', name: 'Claude Code', command: process.execPath, args: [new URL('../ai/fake-claude.mjs', import.meta.url).pathname], speaks: 'claude' }, ...['copilot', 'gemini', 'antigravity'].map((id) => ({ id, name: id, command: 'not-installed-here', args: [] }))] : [{ id: 'copilot', name: 'x', command: 'not-installed-here', args: [] }, { id: 'gemini', name: 'x', command: 'not-installed-here', args: [] }, { id: 'antigravity', name: 'x', command: 'not-installed-here', args: [] }, { id: 'claude', name: 'x', command: 'not-installed-here', args: [] }] });
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(process.env.STACK ? e.stack : e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of (4\d\d)/.test(m.text()) && problems.push(m.text()));
  try {
    await page.goto(app.url);
    if (!options[name]?.setup) {
      await page.getByRole('heading', { name: 'Content' }).waitFor();
    }
    const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    const t = { page, context, app, choice, asked, folder, cookie, dataDir: join(base, String(index), 'data') };
    await run(t);
    assert.deepEqual(problems.filter((p) => !t.expected?.test(p)), [], 'errors in the browser console');
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    await page.screenshot({ path: `${OUT}local-failed-${index}.png` }).catch(() => {});
    const line = /local\.mjs:(\d+)/.exec(e.stack ?? '')?.[1];
    console.log(`✗ ${name}${line ? ` (line ${line})` : ''}\n  ${String(e.message).split('\n').slice(0, 14).join('\n  ')}\n  ${problems.join('\n  ')}`);
  } finally {
    await context.close();
    await app.close();
  }
}

try {
  const queue = chosen.map((s, i) => [s, i]);
  await Promise.all(Array.from({ length: 4 }, async () => {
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
