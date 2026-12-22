// Browser tests of the whole flow, in the installed Chrome. Each scenario has its own fake
// GitHub and browser session, and they run side by side against the production build.
//   npm run test:e2e            all scenarios
//   npm run test:e2e -- save    only scenarios with "save" in their name

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createGitHub, serve } from './fake-github.mjs';
import { startApp } from '../../scripts/app.mjs';
import { files } from './site.mjs';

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
  await page.getByRole('button', { name: 'Save…' }).click();
  await page.getByRole('button', { name: 'Commit to main' }).click();
};
const saved = ({ page }) => page.getByText(/^Saved/).waitFor();
const append = async ({ page }, text) => {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text);
};

const tab = ({ page }, name) => page.getByRole('navigation', { name: 'Dashboards' }).getByRole('button', { name }).click();
const site = (page) => page.frameLocator('iframe[title="Your site"]');
/** Start the site through the same requests the button makes, and wait until it runs. */
const start = async (t) => {
  await tab(t, 'Site').catch(() => t.page.getByRole('button', { name: 'All content' }).click().then(() => tab(t, 'Site')));
  await t.page.getByRole('button', { name: 'Start the site' }).click();
  await t.page.locator('iframe').waitFor({ timeout: 20000 });
  await tab(t, 'Content');
};
const script = async ({ page }, name) => {
  await page.locator('.menu summary').click();
  await page.locator('.menu').getByRole('button', { name }).click();
};

const scenarios = {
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
    await t.page.getByRole('button', { name: 'All content' }).click();
    await t.page.getByRole('button', { name: /Our loaf: step by step/ }).click();
    await t.page.getByLabel('Title *').fill('Second');
    await save(t);
    await saved(t);
    assert.equal(t.github.history().length, 3);
  },

  async 'nothing to save until something changed, and undoing a change counts'(t) {
    await openLoaf(t);
    const button = t.page.getByRole('button', { name: 'Save…' });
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
    await t.page.evaluate((b64) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
      document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, PNG.toString('base64'));
    await t.page.getByText('![](/images/image.png)').waitFor();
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

  async 'fields: tags, choices, dates, nested, conditional, read-only'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.getByRole('button', { name: 'Remove rye' }).click();
    await page.locator('.tags input').fill('winter');
    await page.keyboard.press('Enter');
    await page.getByLabel('Published on').fill('2026-12-24');
    await page.getByRole('switch', { name: 'Hide from search' }).check();
    await page.getByText('This field can only be edited in VS Code').waitFor();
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
    const other = await t.context.newPage();
    await other.goto(t.page.url());
    t.github.expireTokens();
    await Promise.all([t.page, other].map(async (p) => {
      await p.reload();
      await p.getByRole('heading', { name: 'Content' }).waitFor();
    }));
  },

  async 'list: search, folders, unsaved marker, back button, locked formats'(t) {
    const { page } = t;
    await page.screenshot({ path: `${OUT}list.png` });
    assert.equal(await page.locator('.pages li').count(), 5);
    assert.match(await page.locator('.pages li').first().innerText(), /Our country loaf/);
    await page.getByRole('button', { name: /^Pages/ }).click();
    assert.equal(await page.locator('.pages li').count(), 2);
    await page.getByRole('button', { name: /Terms/ }).click();
    await page.getByText('This file has TOML front matter.').waitFor();
    await page.goBack();
    await page.getByLabel('Search content').fill('starter');
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.locator('.pages button').click();
    await append(t, ' More.');
    await page.goBack();
    await page.locator('.pages li', { hasText: 'Unsaved' }).waitFor();
    await page.goForward();
    await page.locator('.cm-content').getByText('More.').waitFor();
    await page.getByRole('button', { name: 'Preview' }).click();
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

  async 'a repository without a configuration explains itself'(t) {
    await t.page.locator('.crumb').click();
    await t.page.getByRole('button', { name: /no-config/ }).click();
    await t.page.getByText('There is no frontmatter.json in this repository').waitFor();
  },

  async 'settings split over local files are combined'(t) {
    const { page } = t;
    t.github.push('config/shared.json', '{ "frontMatter.content.pageFolders": [{ "title": "Shared folder", "path": "[[workspace]]/content/journal" }] }');
    t.github.push('frontmatter.json', '{ "frontMatter.extends": ["./config/shared.json"], "frontMatter.taxonomy.dateFormat": "yyyy-MM-dd" }');
    await page.reload();
    await page.locator('.pages li').first().waitFor();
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
    await page.getByRole('button', { name: /^News/ }).click();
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
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Start the site' }).click();
    await site(page).getByRole('heading', { name: 'The corner bakery' }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}site.png` });
    await tab(t, 'Content');
    await openLoaf(t);
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Site' }).click();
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
    await page.getByRole('button', { name: 'Discard' }).click();
    await site(page).getByText('in a closed pot').waitFor();
    await site(page).getByText('Straight from the oven.').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: /Site running/ }).click();
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Start the site' }).waitFor();
  },

  async 'start the site from a post, also one that is not saved yet'(t) {
    const { page, github } = t;
    await openLoaf(t);
    await page.screenshot({ path: `${OUT}start-from-post.png` });
    await page.getByRole('button', { name: 'Start site' }).click();
    await site(page).getByRole('heading', { name: 'Our country loaf, step by step' }).waitFor({ timeout: 20000 });
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: 'Fields' }).click();
    assert.equal(await page.getByRole('button', { name: 'Start site' }).count(), 0, 'it already runs');
    await page.getByRole('button', { name: /Site running/ }).click();
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Start the site' }).waitFor();
    await tab(t, 'Content');
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByLabel('Title', { exact: true }).fill('Fresh today');
    await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Start site' }).click();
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
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Count all words' }).click();
    const text = await page.getByRole('dialog').locator('.result').innerText();
    assert.match(text, /country-loaf\.md: \d+ words/);
    assert.match(text, /about\.md: \d+ words/);
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    const copy = async () => {
      await tab(t, 'Media');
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
    await page.getByRole('button', { name: 'All content' }).click();
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Count all words' }).click();
    await page.getByText(`still unsaved: ${LOAF}.`).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Commit to main' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.match(String(github.read('content/pages/about.md')), /Signed/);
    assert.equal(String(github.read(LOAF)), files[LOAF]);
    await tab(t, 'Content');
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
    await page.getByRole('button', { name: 'All content' }).click();
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByLabel('Start command').fill('node nothing-here.mjs');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Get the latest' }).click();
    await page.locator('.frame').getByRole('alert').waitFor({ timeout: 20000 });
    await page.locator('.log').getByText('nothing-here.mjs').first().waitFor();
  },

  async 'variables reach the site, and the browser only keeps them encrypted'(t) {
    const { page, github } = t;
    github.push('scripts/count.mjs', "console.log('key=' + process.env.OVEN_KEY + ' github=' + Object.entries(process.env).some(([k, v]) => /ghu_|not-a-secret/.test(k + v)));\n");
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByLabel('Variables').fill('# comment\nOVEN_KEY="very hot"');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const kept = await page.evaluate(() => JSON.stringify(localStorage));
    assert.match(kept, /OVEN_KEY/);
    assert.ok(!kept.includes('very hot'));
    await start(t);
    await tab(t, 'Site');
    await page.getByRole('button', { name: 'Count all words' }).click();
    await page.getByRole('dialog').getByText('key=very hot github=false').waitFor();
  },

  async 'a new page: create, save, and throw one away'(t) {
    const { page, github } = t;
    const create = async (title) => {
      await page.getByRole('button', { name: 'New page' }).click();
      await page.getByLabel('Title', { exact: true }).fill(title);
      return page.getByRole('dialog');
    };
    let dialog = await create('Our country-loaf');
    await dialog.getByText('content/journal/our-country-loaf.md').waitFor();
    await dialog.getByLabel('Title').fill('Country loaf');
    await dialog.getByText('There already is a page with this name.').waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Create' }).isDisabled(), true);
    await dialog.getByLabel('Title').fill('Rye: a love story');
    await page.screenshot({ path: `${OUT}new-page.png` });
    await dialog.getByRole('button', { name: 'Create' }).click();
    await page.getByLabel('Description *').fill('It took years.');
    await append(t, 'It began with a **mistake**.');
    await page.getByRole('button', { name: 'All content' }).click();
    await page.locator('.pages li', { hasText: 'Rye: a love story' }).getByText('Unsaved').waitFor();
    assert.equal(github.history().length, 1);
    await page.getByRole('button', { name: /Rye: a love story/ }).click();
    await save(t);
    await saved(t);
    const path = 'content/journal/rye-a-love-story.md';
    assert.equal(github.history()[0].message, 'Add “Rye: a love story”');
    assert.deepEqual(github.history()[0].files, [path]);
    assert.match(String(github.read(path)), /^---\ntitle: "?Rye: a love story"?\ndescription: "?It took years\."?\n[^]*draft: true\n[^]*---\n\nIt began with a \*\*mistake\*\*\.\n?$/);
    await page.getByRole('button', { name: 'All content' }).click();
    dialog = await create('Never mind');
    await dialog.getByRole('button', { name: 'Create' }).click();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('heading', { name: 'Content' }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Never mind/ }).count(), 0);
    assert.equal(github.history().length, 2);
  },

  async 'delete a page'(t) {
    await openLoaf(t);
    await t.page.getByRole('button', { name: 'Delete page' }).click();
    await t.page.getByRole('button', { name: 'Delete from main' }).click();
    await t.page.getByRole('heading', { name: 'Content' }).waitFor();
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
    await page.getByText('Added 2 images.').waitFor();
    const added = github.history()[0].files;
    assert.equal(added.length, 2);
    assert.equal(github.history().length, 2);
    await page.screenshot({ path: `${OUT}media.png` });
    await page.getByLabel('Search images').fill('one');
    assert.equal(await page.locator('.grid button').count(), 1);
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByText('1 × 1').waitFor();
    await page.getByRole('button', { name: 'Copy path' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `/${added.find((f) => f.endsWith('one.png')).replace('public/', '')}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete from main' }).click();
    await page.getByText('No image matches.').waitFor();
    assert.equal(github.history().length, 3);
  },

  async 'data: JSON and YAML, with only the changed lines'(t) {
    const { page, github } = t;
    await tab(t, 'Data');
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
    await page.getByRole('button', { name: 'Move up' }).click();
    await page.getByRole('button', { name: 'Commit to main' }).click();
    await saved(t);
    assert.equal(String(github.read('data/team/bakers.yml')), '# Newest first\n- name: Ada\n  role: Baker # nights\n- name: Sam\n- name: Noor\n  role: Shop\n');
    // Leaving with changes asks first.
    await page.getByLabel('Name').fill('Samuel');
    page.once('dialog', (d) => d.dismiss());
    await page.getByRole('button', { name: 'Opening hours' }).click();
    assert.equal(await page.getByLabel('Name').inputValue(), 'Samuel');
  },

  async 'snippets: fill in and insert'(t) {
    const { page } = t;
    await tab(t, 'Snippets');
    await page.getByRole('button', { name: /^Tip/ }).waitFor();
    await page.screenshot({ path: `${OUT}snippets.png` });
    await tab(t, 'Content');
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

  async 'taxonomy: counts, and the pages behind a tag'(t) {
    const { page } = t;
    await tab(t, 'Taxonomy');
    await page.screenshot({ path: `${OUT}taxonomy.png` });
    assert.match(await page.locator('.terms li').first().innerText(), /sourdough\s+2 pages/);
    await page.getByRole('button', { name: /^starter/ }).click();
    await page.getByRole('heading', { name: 'Content' }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.getByLabel('Tag').selectOption('');
    await page.getByLabel('Status').selectOption('Draft');
    assert.equal(await page.locator('.pages li').count(), 1);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await page.getByText('content/journal/summer-hours.md').waitFor();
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
    await t.page.getByRole('button', { name: 'Preview' }).click();
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: `${OUT}dark.png` });
  },
};

const wanted = process.argv[2] ?? '';
const chosen = Object.entries(scenarios).filter(([name]) => name.includes(wanted));
const accounts = chosen.map((_, i) => createGitHub({ files, id: `s${i}`, others: { 'bakery-content': { 'posts/oven.md': '---\ntitle: A second oven\ndate: 2026-03-01\n---\n\nIt arrives in May.' } } }));
const started = Date.now();
const github = await serve(accounts);
// E2E_DEV=1 uses the dev server: no build, and readable errors.
const folder = mkdtempSync(join(tmpdir(), 'frontmatter-web-'));
const vars = { GITHUB_CLIENT_ID: 'demo', GITHUB_CLIENT_SECRET: 'not-a-secret', GITHUB_APP_SLUG: 'demo', GITHUB_API_URL: github.url, GITHUB_WEB_URL: github.url };
const app = await startApp({ vars, folder, production: !process.env.E2E_DEV });
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;

async function runOne([name, run], index) {
  const own = accounts[index];
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, extraHTTPHeaders: { 'x-account': own.id } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/status of (4\d\d)/.test(m.text()) && problems.push(m.text()));
  try {
    await page.goto(app.url);
    await page.getByRole('link', { name: 'Sign in with GitHub' }).click();
    await page.getByRole('button', { name: /my-site/ }).click();
    await page.getByRole('heading', { name: 'Content' }).waitFor();
    const t = { page, context, github: own, url: app.url, runner: app.runner };
    await run(t);
    assert.deepEqual(problems.filter((p) => !t.expected?.test(p)), [], 'errors in the browser console');
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    await page.screenshot({ path: `${OUT}failed-${index}.png` }).catch(() => {});
    console.log(`✗ ${name}\n  ${String(e.message).split('\n').slice(0, 14).join('\n  ')}\n  ${problems.join('\n  ')}`);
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
