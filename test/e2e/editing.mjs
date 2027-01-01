// Browser tests of writing, managing and setting up a site, next to those in local.mjs. They run
// together: `npm run test:e2e`. Each one has its own copy of the sample site.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bigSite, files } from './site.mjs';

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
const save = async ({ page }) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
};
const saved = ({ page }) => page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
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
/** The site as it is in the folder now, and not as it was the last time. */
const checked = ({ page }) => page.waitForFunction(() => document.querySelector('.sidebar') && !document.querySelector('.checking'));
const openFolder = ({ page }, name) => page.getByRole('list', { name: 'Folders' }).getByRole('button', { name }).click();
const status = ({ page }, name) => page.getByRole('group', { name: 'Status' }).getByRole('button', { name }).click();
/** The titles in the list, in order. */
const titles = ({ page }) => page.locator('.pages .page-title').allInnerTexts();
const posts = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => `Post number ${from - i}`);
const cards = async ({ page }) => {
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await page.locator('.pages li').first().waitFor();
};
/** What changes is shown before settings are saved. */
const confirmSave = ({ page }) => page.getByRole('dialog', { name: 'Save the settings' }).getByRole('button', { name: 'Save', exact: true }).click();
const script = async ({ page }, name) => {
  await more({ page }, name);
};

/** The folder of the site, as someone with another program sees and changes it. */
export function diskOf(folder) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: folder, encoding: 'utf8' });
  return {
    read: (path) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path)) : undefined),
    /** A change by someone else, that is not in `changed`. */
    push(path, content) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
      git('add', '--', path);
      git('commit', '-q', '-m', 'Elsewhere', '--', path);
    },
    /** What the app wrote or deleted. */
    changed: () => git('status', '--porcelain', '-uall').split('\n').filter(Boolean).map((l) => l.slice(3)).sort(),
  };
}

export const editing = {
  async 'corrections: marks mistakes, and corrects, learns or ignores them'(t) {
    const { page } = t;
    await openLoaf(t);
    const marks = page.locator('.cm-proof');
    const text = page.locator('.sheet .cm-content');
    const card = page.getByRole('group', { name: 'Correction' });
    const mark = (word) => marks.filter({ hasText: new RegExp(`^${word}$`) });
    await append(t, '\n\nThis is an test 🍞 of teh loaf with Zorblax and `teh code` in {{< box teh="abcz" >}} here. {{< box text="Read: [a loaf](https://example.com/a/)" >}} ');
    await mark('teh').waitFor();
    // Not in code or in what the site fills in.
    assert.equal(await mark('teh').count(), 1);
    assert.equal(await marks.filter({ hasText: 'abcz' }).count(), 0);
    assert.equal(await marks.filter({ hasText: '"' }).count(), 0, 'also with a link in it');
    assert.equal(await text.getAttribute('spellcheck'), 'false', 'one kind of line under a word');
    await mark('teh').click();
    await card.getByText('Did you mean').waitFor();
    await page.screenshot({ path: `${OUT}local-corrections.png` });
    await card.getByRole('button', { name: 'the', exact: true }).click();
    await text.getByText('🍞 of the loaf').waitFor();
    await card.waitFor({ state: 'detached' });
    // A name.
    await mark('Zorblax').click();
    await card.getByRole('button', { name: 'Add to my words' }).click();
    await mark('Zorblax').waitFor({ state: 'detached' });
    // With the pointer on it, and only this once.
    await mark('an').hover();
    await card.getByRole('button', { name: 'Ignore' }).click();
    await mark('an').waitFor({ state: 'detached' });
    const kept = () => JSON.parse(readFileSync(join(t.dataDir, 'words.json'), 'utf8'));
    await page.waitForTimeout(300);
    assert.deepEqual([kept().words, kept().ignored.length], [['Zorblax'], 1]);
    // Two letters that changed places: what people mean is first.
    await append(t, 'One fo them. ');
    await mark('fo').click();
    assert.equal(await card.getByRole('button').first().innerText(), 'of');
    // A click below the text closes the card, straight under the word too, and so does one outside the editor.
    const [word, all] = [await mark('fo').boundingBox(), await text.boundingBox()];
    await page.mouse.click(word.x + word.width / 2, all.y + all.height + 12);
    await card.waitFor({ state: 'detached', timeout: 3000 });
    await mark('fo').click();
    await card.waitFor();
    await page.getByText('Your site', { exact: true }).click();
    await card.waitFor({ state: 'detached', timeout: 3000 });
    // With the keyboard only, and from the list of the check.
    await append(t, 'It dont work. ');
    await mark('dont').waitFor();
    // The number below the text still goes from one to the next.
    const next = page.getByRole('button', { name: /^\d+ corrections$/ });
    await next.click();
    const first = await page.locator('.cm-proof.open').innerText();
    await next.click();
    assert.notEqual(await page.locator('.cm-proof.open').innerText(), first);
    // So do the arrows in the card, back and forth and around, and the focus stays on them.
    const opened = () => page.locator('.cm-proof.open').innerText();
    const second = await opened();
    await page.screenshot({ path: `${OUT}local-corrections-steps.png` });
    await card.getByRole('button', { name: 'Previous correction' }).click();
    assert.equal(await opened(), first);
    await card.getByRole('button', { name: 'Next correction' }).click();
    assert.equal(await opened(), second);
    const [, at, total] = /(\d+) of (\d+)/.exec(await card.innerText()).map(Number);
    for (let i = at; i < total; i++) {
      await page.keyboard.press('Enter');
    }
    await card.getByText(`${total} of ${total}`).waitFor();
    await page.keyboard.press('Enter');
    await card.getByText(`1 of ${total}`).waitFor();
    await page.keyboard.press('Shift+F8');
    await card.getByText(`${total} of ${total}`).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Home');
    for (let i = 0; i < 20 && !(await card.getByText('“dont”').count()); i++) {
      await page.keyboard.press('F8');
    }
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    assert.ok(await text.evaluate((e) => e === document.activeElement), 'back in the text');
    await page.getByRole('button', { name: /^Check/ }).click();
    const list = page.getByRole('region', { name: 'Corrections' });
    await page.screenshot({ path: `${OUT}local-corrections-check.png` });
    await list.getByRole('button', { name: /“dont”/ }).click();
    await card.getByRole('button', { name: "don't", exact: true }).click();
    await text.getByText("It don't work.").waitFor();
    // The same after a restart.
    await save(t);
    await saved(t);
    await reopen(t);
    await page.getByText(/^(\d+ corrections?|No corrections)$/).waitFor();
    assert.equal(await mark('Zorblax').count() + (await mark('an').count()), 0);
    // Another language has nothing to say.
    await text.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Dit is een tekst over het bakken van brood in een oven, want dat is wat we hier elke dag doen.');
    await list.or(page.getByRole('button', { name: /^Check/ })).first().waitFor();
    await page.waitForFunction(() => document.querySelector('.sheet .cm-content').getAttribute('spellcheck') === 'true');
    assert.equal(await marks.count(), 0);
  },

  async 'corrections: AI looks at the whole text, also with the corrections off'(t) {
    const { page } = t;
    await page.evaluate(() => fetch('/api/local/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"proof":"off"}' }));
    await page.reload();
    await openLoaf(t);
    await page.getByRole('button', { name: /^Check/ }).click();
    const look = page.getByRole('region', { name: 'Look at the text with AI' });
    const marks = page.locator('.cm-proof');
    await look.getByRole('button', { name: 'Tone' }).click();
    await look.getByText('It reads warm.').waitFor();
    await look.getByText('Found 1 suggestion, marked in the text and listed under Corrections. 2 could not be placed in the text, so they are left out.').waitFor();
    assert.equal(await marks.count(), 1);
    await page.getByRole('region', { name: 'Corrections' }).getByRole('button', { name: /This is easier to read/ }).click();
    const card = page.getByRole('group', { name: 'Correction' });
    await card.getByRole('button', { name: 'Ignore' }).waitFor();
    await page.screenshot({ path: `${OUT}local-review-ai.png` });
    // Another look takes the place of the one before.
    await look.getByRole('button', { name: 'Sounds like AI?' }).click();
    await look.getByText('Nobody can tell for sure').waitFor();
    assert.equal(await marks.count(), 1);
    await marks.click();
    await card.getByRole('button', { name: 'and most of that is waiting' }).click();
    await page.locator('.cm-content').getByText('and most of that is waiting').waitFor();
    assert.equal(await marks.count(), 0);
    // A paragraph can be rewritten in another tone.
    await page.locator('.cm-line', { hasText: 'Mix flour and water' }).click();
    await page.keyboard.press('ControlOrMeta+j');
    const box = page.getByRole('group', { name: 'Change with AI' });
    await box.getByRole('button', { name: 'Sound more human' }).waitFor();
    await page.screenshot({ path: `${OUT}local-review-ai-tone.png` });
    await box.getByLabel('Tone').selectOption('Friendly');
    await box.getByRole('button', { name: 'Keep' }).click();
    await page.locator('.cm-content').getByText('cold water').waitFor();
    // An answer that is none.
    await append(t, ' nonsense');
    await look.getByRole('button', { name: 'Proofread' }).click();
    await look.getByText('The tool gave no usable answer.').waitFor();
  },

  async 'corrections: the preferences'(t) {
    const { page } = t;
    await openLoaf(t);
    const marks = page.locator('.cm-proof');
    await append(t, '\n\nThe colour of teh loaf. ');
    await marks.filter({ hasText: 'colour' }).waitFor();
    const settings = page.locator('.settings-panel');
    await page.keyboard.press('ControlOrMeta+,');
    await settings.getByLabel('Kind of English').selectOption('british');
    await settings.getByLabel('Add a word').fill('Zorblax');
    await page.keyboard.press('Enter');
    await settings.getByRole('listitem').filter({ hasText: 'Zorblax' }).waitFor();
    await page.screenshot({ path: `${OUT}local-corrections-settings.png` });
    await settings.getByRole('button', { name: 'Remove Zorblax' }).click();
    await settings.getByRole('list', { name: 'My words' }).waitFor({ state: 'detached' });
    const back = async () => (await tab(t, 'Pages'), await openLoaf(t));
    await back();
    await marks.filter({ hasText: 'teh' }).waitFor();
    await marks.filter({ hasText: 'colour' }).waitFor({ state: 'detached' });
    await page.keyboard.press('ControlOrMeta+,');
    await settings.getByLabel(/Look at spelling and grammar/).uncheck();
    assert.equal(await settings.getByLabel('Kind of English').count(), 0);
    await back();
    await page.locator('.sheet .cm-content').waitFor();
    assert.equal(await marks.count(), 0);
    assert.equal(await page.locator('.sheet .cm-content').getAttribute('spellcheck'), 'true');
  },

  async 'local recovery: restore a new page with an upload, then discard it'(t) {
    const { page, disk } = t;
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
    assert.deepEqual(disk.changed(), []);
  },

  async 'local recovery: restore unsaved text and fields after a failed save'(t) {
    const { page, disk } = t;
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Still here');
    await append(t, 'Local only.');
    await page.getByText('Saved on this device').waitFor();
    t.expected = /status of 500/;
    await page.route('**/api/commit', (r) => r.fulfill({ status: 500, json: { error: 'The disk is full.' } }));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'The disk is full.' }).waitFor();
    await page.unroute('**/api/commit');
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await page.getByRole('button', { name: 'Restore local edits' }).click();
    await page.locator('.cm-content').getByText('Local only.').waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Still here');
    assert.deepEqual(disk.changed(), []);
    await save(t);
    await saved(t);
    await reopen(t);
    await checked(t);
    assert.equal(await page.getByText('Restore local edits').count(), 0);
  },

  async 'Markdown links to another page heading and the current document'(t) {
    const { page, disk } = t;
    disk.push('content/pages/about.md', '---\ntitle: About the bakery\n---\n\n## Opening hours\n\n## Opening hours');
    for (const [name, date] of [['a-first', '2010-08-26'], ['b-last', '2030-01-02'], ['c-middle', '2020-05-05']]) {
      disk.push(`content/journal/${name}.md`, `---\ntitle: Dated ${name}\ndate: ${date}\n---\n\nHi.`);
    }
    await page.reload();
    await openLoaf(t);
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('# Our bread\n\n');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Insert link' });
    // The newest first, and those without a date last. Also while searching.
    const listed = async () => (await dialog.locator('.link-results button').allInnerTexts()).map((l) => l.split(/\s*content\//)[0].trim());
    await dialog.getByRole('button', { name: /Dated b-last/ }).waitFor();
    assert.equal((await listed())[0], 'Dated b-last');
    assert.deepEqual((await listed()).slice(-2), ['About the bakery', 'Terms']);
    await dialog.getByLabel('Search pages').fill('dated');
    assert.deepEqual(await listed(), ['Dated b-last', 'Dated c-middle', 'Dated a-first']);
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

  async 'write: the line at the end stays above the bar at the bottom'(t) {
    const { page } = t;
    await openLoaf(t);
    await page.locator('.writing .cm-content').click();
    await page.keyboard.press('ControlOrMeta+End');
    for (let i = 1; i <= 12; i++) {
      await page.keyboard.type(`\n\nLine ${i}`);
      const [line, bar] = [await page.locator('.writing .cm-line', { hasText: new RegExp(`^Line ${i}$`) }).boundingBox(), await page.locator('.writing-foot').boundingBox()];
      assert.ok(line.y + line.height <= bar.y + 1, JSON.stringify({ i, line, bar }));
    }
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
    assert.deepEqual(t.disk.changed(), [LOAF]);
    assert.deepEqual(lines(files[LOAF], t.disk.read(LOAF)), {
      gone: ['title: "Our country loaf, step by step"', 'lastmod: 2026-11-18', 'draft: false', 'minutes: 45'],
      added: ['title: "Our loaf: step by step"', `lastmod: ${today()}`, 'draft: true', 'minutes: 50', 'Enjoy.'],
    });
    // The list shows the saved version, and saving again builds on it.
    await t.page.getByRole('button', { name: 'Pages', exact: true }).click();
    await t.page.getByRole('button', { name: /Our loaf: step by step/ }).click();
    await t.page.getByLabel('Title *').fill('Second');
    await save(t);
    await saved(t);
    assert.match(String(t.disk.read(LOAF)), /^title: "?Second"?$/m);
  },

  async 'nothing to save until something changed, and undoing a change counts'(t) {
    await openLoaf(t);
    const button = t.page.getByRole('button', { name: 'Save', exact: true });
    assert.equal(await button.isDisabled(), true);
    await t.page.getByLabel('Title *').fill('x');
    assert.equal(await button.isEnabled(), true);
    await t.page.getByLabel('Title *').fill('Our country loaf, step by step');
    assert.equal(await button.isDisabled(), true);
  },

  async 'upload a cover and paste an image into the text'(t) {
    await openLoaf(t);
    await t.page.getByRole('button', { name: 'Replace', exact: true }).click();
    const window = t.page.getByRole('dialog', { name: 'Choose an image' });
    await window.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    await window.getByText('loaf.svg').waitFor();
    await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: `${OUT}images.png` });
    await t.page.locator('input[type=file]').setInputFiles({ name: 'New Cover (1).png', mimeType: 'image/png', buffer: PNG });
    await window.getByRole('button', { name: 'Use this image' }).click();
    await t.page.locator('.images figcaption').filter({ hasText: '/images/New-Cover-1.png' }).waitFor();
    await t.page.locator('.cm-content').click();
    await t.page.keyboard.press('ControlOrMeta+End');
    await paste(t, ['image.png']);
    await t.page.getByRole('button', { name: 'Plain image' }).click();
    await t.page.getByRole('button', { name: 'Insert', exact: true }).click();
    await t.page.locator('.cm-content').getByText('![](/images/image.png)').waitFor();
    // Shown before they exist in the folder.
    const width = await t.page.locator('.images img').evaluate((i) => i.decode().then(() => i.naturalWidth));
    assert.equal(width, 1);
    await save(t);
    await saved(t);
    assert.deepEqual(t.disk.changed(), [LOAF, 'public/images/New-Cover-1.png', 'public/images/image.png']);
    assert.deepEqual(t.disk.read('public/images/image.png'), PNG);
    assert.match(String(t.disk.read(LOAF)), /^cover: \/images\/New-Cover-1\.png$/m);
    // And served from the folder afterwards.
    assert.match(await t.page.locator('.images img').getAttribute('src'), /^\/api\/asset/);
    assert.equal(await t.page.locator('.images img').evaluate((i) => i.decode().then(() => i.naturalWidth)), 1);
  },

  async 'fields: generate and update a slug from the current title and page template'(t) {
    const { page, disk } = t;
    disk.push('frontmatter.json', JSON.stringify({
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
    await save(t);
    await saved(t);
    assert.match(String(disk.read(LOAF)), /slug: \/posts\/2026\/fresh_bread\//);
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
    const { gone, added } = lines(files[LOAF], t.disk.read(LOAF));
    assert.deepEqual(added, ['date: 2026-12-24', `lastmod: ${today()}`, '  - winter', 'kind: Story', '  noindex: true']);
    assert.deepEqual(gone, ['date: 2026-11-18', 'lastmod: 2026-11-18', '  - rye # a little', 'kind: Recipe', 'minutes: 45', '  noindex: false'], 'what is no longer shown goes along, as in the extension');
  },

  async 'list: search, folders, unsaved marker, back button, locked formats'(t) {
    const { page } = t;
    await page.screenshot({ path: `${OUT}list.png` });
    assert.equal(await page.locator('.pages li').count(), 5);
    assert.match(await page.locator('.pages li').first().innerText(), /Our country loaf/);
    await filters(t);
    await page.getByLabel('Folder', { exact: true }).selectOption('Pages');
    assert.equal(await page.locator('.pages li').count(), 2);
    await page.getByRole('button', { name: /Terms/ }).click();
    await page.getByText('This file has TOML front matter.').waitFor();
    await page.goBack();
    // The list is as it was.
    assert.equal(await page.locator('.pages li').count(), 2);
    await filters(t);
    await page.getByLabel('Folder', { exact: true }).selectOption('All folders');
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

  async 'settings: change a content type, and the rest of the file stays'(t) {
    const { page, disk } = t;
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
    await page.getByRole('dialog').getByText('Show details').click();
    await page.getByRole('dialog').getByText('"News"').waitFor();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}settings-save.png` });
    await confirmSave(t);
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    const text = String(disk.read('frontmatter.json'));
    assert.match(text, /\/\/ Shared with the VS Code extension/);
    const { gone, added } = lines(files['frontmatter.json'], text);
    assert.deepEqual(gone, ['        { "title": "Kind", "name": "kind", "type": "choice", "choices": ["Recipe", "Story"] },']);
    assert.deepEqual(added.slice(0, 1), ['        { "title": "Kind", "name": "kind", "type": "choice", "choices": ["Recipe", "Story", "News"] },']);
    assert.ok(added.length < 20, `${added.length} lines`);
    assert.deepEqual(disk.changed(), ['frontmatter.json']);
    // The site uses it right away.
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('spinbutton', { name: 'Oven temperature' }).fill('240');
    await save(t);
    await saved(t);
    assert.match(String(disk.read(LOAF)), /^ovenTemperature: 240$/m);
  },

  async 'settings: suggestions, renaming and deleting content types'(t) {
    const { page, disk } = t;
    disk.push('content/pages/about.md', '---\ntitle: About\nrating: 5\nphoto: /images/loaf.svg\n---\n\nHello.');
    disk.push('content/journal/typed.md', '---\ntitle: Typed\nfmContentType: post\n---\n\nHello.');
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
    await confirmSave(t);
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    let text = String(disk.read('frontmatter.json'));
    assert.match(text, /"title": "Journal".*"contentTypes": \["story"\]/);
    assert.match(text, /"photo"/);
    await page.getByRole('button', { name: 'Delete…' }).click();
    await page.getByRole('dialog').getByText('3 pages use it').waitFor();
    await page.getByRole('dialog').getByText('It is also taken off Journal').waitFor();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    assert.equal(await page.getByRole('list', { name: 'Page types' }).getByRole('button').count(), 1);
    await page.getByRole('button', { name: 'Save…' }).click();
    await confirmSave(t);
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    text = String(disk.read('frontmatter.json'));
    assert.doesNotMatch(text, /story/);
    assert.match(text, /\/\/ Shared with the VS Code extension/);
  },

  async 'settings: folders and general'(t) {
    const { page, disk } = t;
    disk.push('content/recipes/rye.md', '---\ntitle: Rye bread\nhours: 12\n---\n\nSlow.');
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
    await confirmSave(t);
    await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
    const text = String(disk.read('frontmatter.json'));
    for (const part of [/"title": "Our recipes"/, /"filePrefix": ""/, /"frontMatter\.website\.host": "https:\/\/bakery\.example"/, /"frontMatter\.taxonomy\.seoTitleLength": 50/, /"name": "hours"/]) {
      assert.match(text, part);
    }
    assert.doesNotMatch(text, /autoUpdateDate/);
    await tab(t, /^Pages/);
    await page.getByRole('button', { name: /Rye bread/ }).click();
    await page.getByRole('spinbutton', { name: 'Hours' }).waitFor();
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
    const { page, disk } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByLabel('Name', { exact: true }).fill('story');
    disk.push('frontmatter.json', files['frontmatter.json'].replace('"Journal"', '"Diary"'));
    await page.getByRole('button', { name: 'Save…' }).click();
    await confirmSave(t);
    await page.getByText('Someone else changed the settings').waitFor();
    assert.match(String(disk.read('frontmatter.json')), /"Diary"/);
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Load them again' }).click();
    await page.getByText('Used for Diary').waitFor();
    assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'post');
  },

  async 'settings split over local files are combined'(t) {
    const { page } = t;
    t.disk.push('config/shared.json', '{ "frontMatter.content.pageFolders": [{ "title": "Shared folder", "path": "[[workspace]]/content/journal" }] }');
    t.disk.push('frontmatter.json', '{ "frontMatter.extends": ["./config/shared.json"], "frontMatter.taxonomy.dateFormat": "yyyy-MM-dd" }');
    await page.reload();
    await checked(t);
    assert.equal(await page.locator('.pages li').count(), 3);
    // The only thing to say is that these settings leave the other folder out.
    await page.getByRole('group', { name: 'Pages in content/pages' }).waitFor();
    assert.equal(await page.locator('.notice').count(), 1);
  },

  async 'a script asks questions and fills in a field'(t) {
    const { page, disk } = t;
    await openLoaf(t);
    await script(t, 'Write a description');
    await page.getByLabel('Which tone?').selectOption('Short', { timeout: 20000 });
    assert.equal(await page.getByLabel('How should it end?').inputValue(), 'Come by.');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByText('The page is updated.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.getByLabel('Description *').inputValue(), 'Our country loaf, step by step. Come by.');
    assert.deepEqual(disk.changed(), []);
    await save(t);
    await saved(t);
    assert.match(String(disk.read(LOAF)), /^description: Our country loaf, step by step\. Come by\.$/m);
  },

  async 'a script makes an image, saved together with the page'(t) {
    const { page, disk } = t;
    await openLoaf(t);
    await script(t, 'Make a social image');
    await page.getByText('The page is updated.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Keep' }).click();
    await page.locator('.images figcaption').filter({ hasText: '/social/country-loaf-social.png' }).waitFor();
    await save(t);
    await saved(t);
    assert.deepEqual(disk.changed(), [LOAF, 'public/social/country-loaf-social.png']);
  },

  async 'a failing script shows its error, a broken start command shows the log'(t) {
    const { page, disk } = t;
    disk.push('scripts/social-image.mjs', "throw new Error('no oven');\n");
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
    await page.getByRole('button', { name: 'Start the site' }).click();
    await page.locator('.frame').getByRole('alert').waitFor({ timeout: 20000 });
    await page.locator('.log').getByText('nothing-here.mjs').first().waitFor();
  },

  async 'variables reach the site and its scripts'(t) {
    const { page, disk } = t;
    disk.push('scripts/count.mjs', "console.log('key=' + process.env.OVEN_KEY);\n");
    await tab(t, 'Preview');
    await details(t);
    await page.getByRole('button', { name: 'Start settings' }).click();
    await page.getByLabel('Variables').fill('# comment\nOVEN_KEY="very hot"');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const kept = await page.evaluate(() => JSON.stringify(localStorage));
    assert.match(kept, /OVEN_KEY/);
    assert.ok(!kept.includes('very hot'));
    await page.getByRole('button', { name: 'Start the site' }).click();
    await page.locator('iframe').waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Count all words' }).click();
    await page.getByRole('dialog').getByText('key=very hot').waitFor();
  },

  async 'a new page: create, save, and throw one away'(t) {
    const { page, disk } = t;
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
    assert.deepEqual(disk.changed(), []);
    await page.getByRole('button', { name: /Rye: a love story/ }).click();
    await save(t);
    await saved(t);
    const path = 'content/journal/rye-a-love-story.md';
    assert.deepEqual(disk.changed(), [path]);
    assert.match(String(disk.read(path)), /^---\ntitle: "?Rye: a love story"?\ndescription: "?It took years\."?\n[^]*draft: true\n[^]*---\n\nIt began with a \*\*mistake\*\*\.\n?$/);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    dialog = await create('Never mind');
    await dialog.getByRole('button', { name: 'Start writing' }).click();
    page.once('dialog', (d) => d.accept());
    await more(t, /^(Discard|Throw away)/);
    await page.getByRole('heading', { name: 'Pages', level: 1 }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Never mind/ }).count(), 0);
    assert.deepEqual(disk.changed(), [path]);
  },

  async 'media: search, folders, upload, copy the path, delete'(t) {
    const { page, disk, context } = t;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await tab(t, 'Media');
    await page.locator('input[type=file]').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: PNG },
      { name: 'two.png', mimeType: 'image/png', buffer: PNG },
    ]);
    await page.getByText('Added 2 files.').waitFor();
    const added = disk.changed();
    assert.equal(added.length, 2);
    await page.screenshot({ path: `${OUT}media.png` });
    await page.getByLabel('Search media').fill('one');
    assert.equal(await page.locator('.grid .tile > button:first-child').count(), 1);
    await page.getByRole('button', { name: 'one.png' }).click();
    await page.getByText('1 × 1').waitFor();
    await page.getByRole('button', { name: 'Copy path' }).click();
    await page.getByRole('button', { name: 'Copied' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `/${added.find((f) => f.endsWith('one.png')).replace('public/', '')}`);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('Nothing matches.').waitFor();
    assert.equal(disk.changed().length, 1);
  },

  async 'media: browse folders, page by page'(t) {
    const { page } = t;
    await cards(t);
    await tab(t, 'Media');
    const grid = page.locator('.grid .tile > button:first-child');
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
    const { page, disk } = t;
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
    await page.getByText('This folder is empty. It is made with the first file').waitFor();
    assert.deepEqual(disk.changed(), []);

    // Still there after a reload, and to choose in a page.
    await page.reload();
    await page.getByText('This folder is empty.').waitFor();
    await page.getByRole('navigation', { name: 'Folder' }).getByRole('button', { name: 'images' }).click();
    await openFolder(t, /^Ete-2026 Empty$/);
    await tab(t, 'Pages');
    await openLoaf(t);
    await page.getByRole('button', { name: 'Replace', exact: true }).click();
    const window = page.getByRole('dialog', { name: 'Choose an image' });
    await window.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /^images/ }).click();
    await window.getByRole('button', { name: /^Ete-2026/ }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();

    // Media opens where it was left, also in a folder without files.
    await tab(t, 'Media');
    await page.getByText('This folder is empty.').waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'one.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('button', { name: 'one.png' }).waitFor();
    assert.deepEqual(disk.changed(), ['public/images/Ete-2026/one.png']);

    // One that isn't needed after all.
    await create('mistake');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('button', { name: 'Remove folder' }).click();
    await page.getByRole('button', { name: 'one.png' }).waitFor();
    assert.equal(await page.locator('.folders button').count(), 0);
  },

  async 'data: JSON and YAML, with only the changed lines'(t) {
    const { page, disk } = t;
    await tab(t, 'Site data');
    await page.getByRole('button', { name: 'Saturday' }).click();
    await page.getByLabel('Closes at').fill('17:00');
    await page.screenshot({ path: `${OUT}data.png` });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await saved(t);
    const hours = JSON.parse(String(disk.read('data/hours.json')));
    assert.equal(hours[2].close, '17:00');
    assert.equal(hours.length, 3);
    await page.getByRole('group', { name: 'File' }).getByRole('button', { name: /bakers/i }).click();
    await page.getByRole('button', { name: 'Noor' }).click();
    await page.getByLabel('Role').selectOption('Shop');
    await page.getByRole('button', { name: 'Add' }).first().click();
    await page.getByLabel('Name').fill('Sam');
    await page.getByRole('button', { name: 'Move entry up' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await saved(t);
    assert.equal(String(disk.read('data/team/bakers.yml')), '# Newest first\n- name: Ada\n  role: Baker # nights\n- name: Sam\n- name: Noor\n  role: Shop\n');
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
    assert.match(String(t.disk.read(LOAF)), /\n> \*\*Warning:\*\* Use \*cold\* water\n?$/);
  },

  async 'media snippets: saved captions, videos, paste, and from the puzzle button'(t) {
    const { page, disk, context } = t;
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
    await pickFile(dialog, /morning\.svg/);
    assert.equal(await dialog.getByLabel('caption').inputValue(), 'Half past six, "the best hour"');
    assert.equal(await dialog.getByLabel('mediaUrl').count(), 0, 'the address is known already');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}media-snippet.png` });
    await insert();
    await end();
    await page.getByRole('button', { name: 'Insert image' }).click();
    await pickFile(dialog, /oven\.mp4/, /^videos/);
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
    await pickFile(dialog, /starter\.svg/);
    await dialog.getByLabel('caption').fill('A jar');
    await insert();
    await save(t);
    await saved(t);
    const text = String(disk.read(LOAF));
    for (const line of ['![](/images/morning.svg)\n*Half past six, &quot;the best hour&quot;*', '<video src="/videos/oven.mp4" title="Our oven" controls></video>', '![](/images/second.png)\n*Second*', '![](/images/starter.svg)\n*A jar*']) {
      assert.ok(`${text}\n`.includes(`\n${line}\n`), `${line} in\n${text}`);
    }
    assert.deepEqual(disk.changed(), [LOAF, 'public/images/second.png']);
    // The cover can only be an image.
    await page.getByRole('button', { name: 'Replace', exact: true }).click();
    await dialog.getByRole('button', { name: /morning\.svg/ }).waitFor();
    await dialog.getByLabel('Search media').fill('oven');
    await dialog.getByText('Nothing matches.').waitFor();
    // Escape in a search with text only clears it.
    await dialog.getByLabel('Search media').fill('');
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

  async 'save several: two pages at once, from the sidebar'(t) {
    const { page, disk } = t;
    const button = page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: /^Save \d change/ });
    assert.equal(await button.count(), 0);
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Loaf two');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Save 1 change', exact: true }).waitFor();
    await page.getByRole('button', { name: /Keeping a starter/ }).click();
    await append(t, ' Really.');
    await paste(t, ['jar.png']);
    await page.getByRole('button', { name: 'Plain image' }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: 'Save 2 changes' }).waitFor();
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await tab(t, 'Media');
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Save changes' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}save-several.png` });
    await dialog.getByRole('button', { name: 'Save 2 pages' }).click();
    await page.getByRole('status').filter({ hasText: 'Saved 2 pages.' }).waitFor();
    assert.deepEqual(disk.changed(), [LOAF, 'content/journal/keeping-a-starter.md', 'public/images/jar.png']);
    // Like saving one: the date of the last change is filled in.
    assert.deepEqual(lines(files[LOAF], disk.read(LOAF)), { gone: ['title: "Our country loaf, step by step"', 'lastmod: 2026-11-18'], added: ['title: "Loaf two"', `lastmod: ${today()}`] });
    assert.equal(await button.count(), 0);
    await tab(t, /^Pages/);
    assert.equal(await page.getByText('Unsaved', { exact: true }).count(), 0);
    await page.getByRole('button', { name: /Loaf two/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
  },

  async 'save several: a file changed in the meantime, all or nothing'(t) {
    const { page, disk } = t;
    const STARTER = 'content/journal/keeping-a-starter.md';
    const button = page.getByRole('region', { name: 'Your site online' }).getByRole('button', { name: /^Save \d change/ });
    await openLoaf(t);
    await page.getByLabel('Title *').fill('Mine');
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    await page.getByRole('button', { name: /Keeping a starter/ }).click();
    await page.getByLabel('Title *').fill('Starter care');
    disk.push(LOAF, files[LOAF].replace('Our country loaf, step by step', 'Theirs'));
    disk.push(STARTER, files[STARTER].replace('a little patience', 'a lot of patience'));
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Save changes' });
    await dialog.getByRole('button', { name: 'Save 2 pages' }).click();
    await dialog.getByText('Someone else also changed “Title”').waitFor();
    assert.deepEqual(disk.changed(), [], 'nothing is saved');
    await page.screenshot({ path: `${OUT}save-clash.png` });
    // The other page can go on its own, with their change in it.
    await dialog.getByRole('button', { name: 'Save 1 page' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.deepEqual(disk.changed(), [STARTER]);
    assert.match(String(disk.read(STARTER)), /title: Starter care\ndescription: Flour, water and a lot of patience/);
    assert.match(String(disk.read(LOAF)), /Theirs/);
    // The page that is open shows what was combined.
    assert.match(await page.getByLabel('Description *').inputValue(), /a lot of patience/);
    await button.click();
    await dialog.getByRole('button', { name: 'Save 1 page' }).click();
    await dialog.getByRole('button', { name: 'Open the page' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Title *').inputValue(), 'Mine');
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
    // On a phone only the header stays, with the button of the page below it.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('Title *').fill('Small');
    await scroll();
    assert.equal((await box('.topbar'))[0], 0);
    await page.screenshot({ path: `${OUT}header-phone.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, true);
    await save(t);
    await saved(t);
    assert.match(String(t.disk.read(LOAF)), /title: "?Small/);
  },

  async 'many posts: pages, and going back to the same place'(t) {
    const { page } = t;
    await cards(t);
    assert.deepEqual(await titles(t), posts(130, 107));
    await page.screenshot({ path: `${OUT}dashboard.png` });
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
    await page.getByLabel('Folder', { exact: true }).selectOption('Blog');
    await pager.getByRole('button', { name: 'Page 2' }).click();
    const [there, address] = [await titles(t), page.url()];
    assert.deepEqual([...new URL(address).searchParams].sort(), [['folder', 'Blog'], ['page', '2'], ['q', 'number even'], ['repo', `local/${t.app.id}`], ['view', 'content']]);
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
    await page.goto(`${t.app.url}&page=99`);
    await pager.getByText('121–130 of 130').waitFor();
    await filters(t);
    await page.getByLabel('Sort', { exact: true }).selectOption('oldest');
    await pager.getByText('1–24 of 130').waitFor();
    assert.equal((await titles(t))[0], 'Post number 1');
  },

  async 'many posts: drafts, scheduled posts and unpublished changes'(t) {
    const { page } = t;
    await cards(t);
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

  async 'a site that can no longer be opened is not shown from memory'(t) {
    const { page } = t;
    await cards(t);
    await page.waitForTimeout(300);
    await page.route('**/api/site', (r) => r.fulfill({ status: 404, json: { error: 'This folder is gone.' } }));
    await page.reload();
    await page.getByRole('heading', { name: 'This site can’t be opened' }).waitFor();
    assert.equal(await page.locator('.pages li').count(), 0);
    await page.unroute('**/api/site');
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.locator('.pages li').first().waitFor();
  },

  async 'taxonomy: counts, and the pages behind a tag'(t) {
    const { page } = t;
    await tab(t, 'Tags');
    await page.screenshot({ path: `${OUT}taxonomy.png` });
    assert.match(await page.locator('.terms li').first().innerText(), /sourdough\s+2 pages/);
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
    const { page, disk } = t;
    disk.push('content/journal/first.md', '---\ntitle: The first\ndate: 2023-12-31\ntags: [shop]\n---\n\nHi.');
    disk.push('content/journal/later.md', '---\ntitle: Later\ndate: 2999-01-01\n---\n\nNot yet.');
    // The pages are from 2026, and it opens with the year it is.
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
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

export const editingOptions = {
  'corrections: AI looks at the whole text, also with the corrections off': { ai: true },
  'media: browse folders, page by page': { only: bigSite },
  'many posts: pages, and going back to the same place': { only: bigSite },
  'many posts: drafts, scheduled posts and unpublished changes': { only: bigSite },
  'a site that can no longer be opened is not shown from memory': { only: bigSite },
};
