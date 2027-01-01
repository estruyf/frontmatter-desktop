// Browser tests of setting up a site without knowing its settings, and of what keeps a site whole:
// links, tables and the check of all pages. They run together with local.mjs.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'jsonc-parser';

const OUT = new URL('./output/', import.meta.url).pathname;
const TYPES = 'frontMatter.taxonomy.contentTypes';
const GROUPS = 'frontMatter.taxonomy.fieldGroups';

const read = (t, path) => readFileSync(join(t.folder, path), 'utf8');
const settings = (t) => parse(read(t, 'frontmatter.json'), [], { allowTrailingComma: true });
const tab = ({ page }, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
const part = ({ page }, name) => page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name, exact: true }).click();
const fieldNames = (page) => page.locator('.field-list > li .field-name strong').allInnerTexts();
/** What the save says it does, and then save it. */
const saveSettings = async ({ page }) => {
  await page.getByRole('button', { name: 'Save…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save the settings' });
  const said = await dialog.getByRole('list', { name: 'What changes' }).getByRole('listitem').allInnerTexts();
  assert.equal(await dialog.locator('.diff').first().isVisible(), false, 'the lines of the file are behind “Show details”');
  await dialog.getByText('Show details').click();
  await dialog.locator('.diff').first().waitFor();
  await page.screenshot({ path: `${OUT}easier-save.png` });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
  return said;
};
const page_ = (title, body, more = '') => `---\ntitle: ${title}\ndescription: About it.\n${more}---\n\n${body}\n`;

export const easier = {
  async 'easier: make a block, use it in a page type, and fill it in'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Blocks');
    // The sample site names a block it does not have.
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const form = page.locator('section.entry');
    await form.getByLabel('Title', { exact: true }).first().fill('Pull quote');
    assert.equal(await form.getByLabel('Name in the page').first().inputValue(), 'pullQuote');
    await form.getByRole('button', { name: 'Add a field' }).click();
    const field = page.getByRole('region', { name: 'New field' });
    await field.getByLabel('Title', { exact: true }).fill('Words');
    await page.screenshot({ path: `${OUT}easier-block.png` });
    await part(t, 'Page types');
    await page.getByRole('button', { name: 'Add a field' }).click();
    const added = page.locator('.form-preview');
    await added.getByLabel('Title', { exact: true }).fill('Quotes');
    await added.getByLabel('Type', { exact: true }).selectOption('block');
    await added.getByRole('checkbox', { name: 'Pull quote' }).check();
    await page.screenshot({ path: `${OUT}easier-block-field.png` });
    // Another name is followed by the field.
    await part(t, 'Blocks');
    await form.getByLabel('Name in the page').first().fill('quote');
    const said = await saveSettings(t);
    assert.deepEqual(said, ['New field “Quotes” in “post”.', 'New block “Pull quote”.']);
    const saved = settings(t);
    assert.deepEqual(saved[GROUPS], [{ id: 'quote', title: 'Pull quote', fields: [{ title: 'Words', name: 'words', type: 'string', single: true }] }]);
    assert.deepEqual(saved[TYPES][0].fields.at(-1).fieldGroup, ['quote']);
    await tab(t, /^Pages/);
    await page.getByRole('button', { name: /Our country loaf/ }).first().click();
    const quotes = page.getByRole('group', { name: 'Quotes', exact: true });
    await quotes.getByRole('button', { name: /^Add pull quote/ }).click();
    await quotes.getByLabel('Words').fill('Best bread');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    assert.match(read(t, 'content/journal/country-loaf.md'), /quotes:\n {2}- fieldGroup: quote\n {4}words: Best bread/);
  },

  async 'easier: a field for another page, for data and for a file'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    const form = page.locator('.form-preview');
    const add = async (title, type) => {
      await page.getByRole('button', { name: 'Add a field' }).click();
      await form.getByLabel('Title', { exact: true }).fill(title);
      await form.getByLabel('Type', { exact: true }).selectOption(type);
    };
    await add('Next', 'contentRelationship');
    await form.getByLabel('Which pages').selectOption('post');
    await form.getByLabel('Kept in the page').selectOption('slug');
    await add('Open on', 'dataFile');
    await form.getByLabel('Data file').selectOption('hours');
    await form.getByLabel('Kept in the page').selectOption('day');
    await page.screenshot({ path: `${OUT}easier-data-field.png` });
    await add('Recipe card', 'file');
    await form.getByLabel('Only these kinds of files').pressSequentially('pdf, .ZIP');
    await saveSettings(t);
    assert.deepEqual(settings(t)[TYPES][0].fields.slice(-3), [
      { title: 'Next', name: 'next', type: 'contentRelationship', contentTypeName: 'post', contentTypeValue: 'slug' },
      { title: 'Open on', name: 'openOn', type: 'dataFile', dataFileId: 'hours', dataFileKey: 'day' },
      { title: 'Recipe card', name: 'recipeCard', type: 'file', fileExtensions: ['pdf', 'zip'] },
    ]);
  },

  async 'easier: a rule for a text, tried in the settings and told at the field'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    await page.getByRole('button', { name: 'Add a field' }).click();
    const form = page.locator('.form-preview');
    await form.getByLabel('Title', { exact: true }).fill('Shop link');
    await form.getByText('Check what is typed').click();
    await form.getByLabel('It should be').selectOption('url');
    await form.getByLabel('Try it').fill('bakery');
    await form.getByRole('status').getByText('This should be a web address').waitFor();
    await form.getByLabel('Try it').fill('https://bakery.example');
    await form.getByRole('status').getByText('This is fine.').waitFor();
    await form.getByLabel('What the writer reads').fill('Paste the link to our shop.');
    await page.screenshot({ path: `${OUT}easier-rule.png` });
    // My own pattern: one that is not finished is said, and does no harm.
    await form.getByLabel('It should be').selectOption('own');
    await form.getByLabel('Pattern').fill('https://shop\\.([a-z');
    await form.getByRole('alert').getByText('can’t be read').waitFor();
    await form.getByLabel('Pattern').fill('https://shop\\.[a-z./]+');
    await saveSettings(t);
    await tab(t, /^Pages/);
    await page.getByRole('button', { name: /Our country loaf/ }).first().click();
    await page.getByLabel('Shop link').fill('https://other.example');
    await page.locator('[data-field="shopLink"]').getByText('Paste the link to our shop.').waitFor();
    await page.screenshot({ path: `${OUT}easier-rule-page.png` });
    await page.getByLabel('Shop link').fill('https://shop.example/loaf');
    await page.locator('[data-field="shopLink"]').getByText('Paste the link').waitFor({ state: 'detached' });
  },

  async 'easier: fields are dragged, duplicated, copied and added as a set'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'Page types');
    const row = (name) => page.locator('.field-list > li').filter({ has: page.locator('.field-name strong', { hasText: new RegExp(`^${name}$`) }) });
    const before = await fieldNames(page);
    assert.deepEqual(before.slice(0, 4), ['Title', 'Description', 'Cover', 'Published on']);
    await row('Published on').locator('.block-handle').dragTo(row('Description'), { targetPosition: { x: 60, y: 4 } });
    assert.deepEqual((await fieldNames(page)).slice(0, 4), ['Title', 'Published on', 'Description', 'Cover']);
    const copy = async (name, item) => {
      await row(name).getByRole('button', { name: `Copy ${name}` }).or(row(name).locator('summary')).first().click();
      await row(name).getByRole('button', { name: item }).click();
    };
    await copy('Cover', 'Duplicate');
    await row('Cover 2').waitFor();
    assert.deepEqual((await fieldNames(page)).slice(3, 5), ['Cover', 'Cover 2']);
    // To another page type, made for this.
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /Start empty/ }).click();
    await page.getByLabel('Name', { exact: true }).fill('event');
    await page.locator('summary', { hasText: 'Add a set' }).click();
    await page.screenshot({ path: `${OUT}easier-sets.png` });
    await page.getByRole('button', { name: 'Event', exact: true }).click();
    assert.deepEqual(await fieldNames(page), ['Title', 'Starts', 'Ends', 'Place', 'Tickets']);
    await page.getByRole('list', { name: 'Page types' }).getByRole('button', { name: 'post' }).click();
    await copy('Kind', 'Copy to “event”');
    await page.getByRole('status').getByText('“Kind” is in “event” too now.').waitFor();
    const said = await saveSettings(t);
    assert.deepEqual(said, ['New page type “event”.', 'New field “Cover 2” in “post”.', 'Another order of the fields in “post”.']);
    const [post, event] = settings(t)[TYPES];
    assert.deepEqual(post.fields.slice(0, 5).map((f) => f.name), ['title', 'date', 'description', 'cover', 'cover2']);
    assert.deepEqual(event.fields.at(-1).choices, ['Recipe', 'Story']);
  },

  async 'easier: all settings by a name that says something, without what only VS Code uses'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await part(t, 'All settings');
    await page.getByRole('status').filter({ hasText: /\d+ settings, and \d+ only for VS Code/ }).waitFor();
    assert.equal(await page.getByText('Address on your computer', { exact: true }).count(), 0);
    await page.getByRole('switch', { name: 'Also what only VS Code uses' }).check();
    await page.getByText('Address on your computer', { exact: true }).waitFor();
    await page.getByRole('switch', { name: 'Also what only VS Code uses' }).uncheck();
    // Someone who looks for one finds it.
    await page.getByLabel('Search the settings').fill('minimap highlight fields');
    await page.getByLabel('Search the settings').fill('hide the fields');
    const one = page.getByRole('group', { name: 'frontMatter.content.hideFm', exact: true });
    await one.getByText('Only in VS Code').waitFor();
    await page.screenshot({ path: `${OUT}easier-all-settings.png` });
  },

  async 'easier: pages in a folder that is not shown are offered, once'(t) {
    const { page } = t;
    const offer = page.getByRole('group', { name: 'Pages in content/guides' });
    await offer.getByText('3 pages in content/guides aren’t shown here.').waitFor();
    await page.screenshot({ path: `${OUT}easier-unshown.png` });
    await offer.getByRole('button', { name: 'Add this folder…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText(/^With the fields these pages have/).waitFor();
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: /Guide 1/ }).first().waitFor();
    await offer.waitFor({ state: 'detached' });
    const folder = settings(t)['frontMatter.content.pageFolders'].at(-1);
    assert.equal(folder.path, '[[workspace]]/content/guides');
    assert.deepEqual(settings(t)[TYPES].at(-1).fields.map((f) => f.name), ['title', 'description', 'level']);
    assert.ok(read(t, 'frontmatter.json').includes('// Shared with the VS Code extension'));
  },

  async 'links: follow when a page gets another name, and the page says who links to it'(t) {
    const { page } = t;
    await page.getByRole('button', { name: /Keeping a starter/ }).first().click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: /^Check/ }).click();
    const linked = page.getByRole('region', { name: 'Pages that link here' });
    await linked.getByRole('button', { name: 'Links' }).waitFor();
    assert.equal(await linked.getByRole('listitem').count(), 1);
    await linked.scrollIntoViewIfNeeded();
    assert.ok((await linked.getByRole('listitem').boundingBox()).height < 40, 'on one line');
    await page.screenshot({ path: `${OUT}links-here.png` });
    await page.locator('.tab-page:not([hidden]) .page-more > summary').click();
    await page.locator('.tab-page:not([hidden]) .page-more').getByRole('button', { name: /^Rename/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('File name').fill('starter');
    await dialog.getByRole('checkbox', { name: 'Change the links too, in 1 page' }).waitFor();
    await page.screenshot({ path: `${OUT}links-rename.png` });
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    const text = read(t, 'content/pages/links.md');
    assert.ok(text.includes('[one](../journal/starter.md) [two](/journal/starter/#feed) and /journal/keeping-a-starter as words'), text);
    assert.ok(existsSync(join(t.folder, 'content/journal/starter.md')));
    // To another folder: what it points at from its own goes along.
    await tab(t, /^Pages/);
    await page.locator('.pages > li').filter({ hasText: 'Links' }).getByRole('button', { name: 'Actions', exact: true }).click();
    await page.locator('.page-menu:popover-open').getByRole('button', { name: 'Move to another folder…' }).click();
    await dialog.getByLabel('Folder').selectOption('content/journal');
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.ok(read(t, 'content/journal/links.md').includes('[one](starter.md)') || read(t, 'content/journal/links.md').includes('[one](./starter.md)'), read(t, 'content/journal/links.md'));
  },

  async 'links: without changing them, and who is told when a page is deleted'(t) {
    const { page } = t;
    const act = async (name) => {
      await page.locator('.pages > li').filter({ hasText: 'Keeping a starter' }).getByRole('button', { name: 'Actions', exact: true }).click();
      await page.locator('.page-menu:popover-open').getByRole('button', { name }).click();
    };
    const dialog = page.getByRole('dialog');
    await act('Delete…');
    await dialog.getByText('1 page links to it: content/pages/links.md. That link stops working.').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    const before = read(t, 'content/pages/links.md');
    await act('Rename…');
    await dialog.getByLabel('File name').fill('starter');
    await dialog.getByRole('checkbox', { name: /Change the links too/ }).uncheck();
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(read(t, 'content/pages/links.md'), before);
  },

  async 'site check: every page at once, by what it is about'(t) {
    const { page } = t;
    await tab(t, 'Site check');
    await page.getByRole('status').filter({ hasText: /pages checked/ }).waitFor();
    const list = page.getByRole('list', { name: 'Pages to look at' });
    const show = (name) => page.getByRole('group', { name: 'What to show' }).getByRole('button', { name }).click();
    await page.screenshot({ path: `${OUT}site-check.png` });
    await show(/^Links/);
    await list.getByText('The page this links to is not there: ./gone.md').waitFor();
    await show(/^Images without a description/);
    await list.getByText('This image has no description').waitFor();
    assert.equal(await list.locator('> li').count(), 1);
    await show(/^Fields/);
    await list.getByText('Still empty, but required: Description.').first().waitFor();
    await page.getByRole('button', { name: 'Broken', exact: true }).first().click();
    await page.getByLabel('Title *').waitFor();
  },

  async 'links: pages with the same words are offered, and the ones nothing links to'(t) {
    const { page } = t;
    await page.getByRole('button', { name: /Baking in winter/ }).first().click();
    const editor = page.locator('.tab-page:not([hidden]) .cm-content');
    await editor.waitFor();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: /^Check/ }).click();
    const could = page.getByRole('region', { name: 'Links you could add' });
    await could.getByRole('button', { name: 'Slow rye bread at home', exact: true }).waitFor();
    assert.equal(await could.getByRole('listitem').count(), 1);
    await page.screenshot({ path: `${OUT}link-ideas.png` });
    const linked = () => /I bake \[slow rye bread\]\(\S*slow-rye\S*\) today/.test(readFileSync(join(t.folder, 'content/pages/winter.md'), 'utf8'));
    await could.getByRole('button', { name: 'Link “slow rye bread”' }).click();
    await could.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    for (let i = 0; i < 60 && !linked(); i++) {
      await page.waitForTimeout(100);
    }
    assert.ok(linked(), 'the link is in the text, and saved');
    // The other way around: which pages have words of this title.
    await page.getByRole('button', { name: 'Find pages that could link here' }).click();
    await page.getByText('has “baking in winter”').waitFor();
    await page.screenshot({ path: `${OUT}link-ideas-here.png` });
    await tab(t, 'Site check');
    await page.getByRole('group', { name: 'What to show' }).getByRole('button', { name: /^No page links to it/ }).click();
    const list = page.getByRole('list', { name: 'Pages to look at' });
    await list.getByText('Baking in winter').waitFor();
    assert.equal(await list.getByText('Slow rye bread at home').count(), 0);
    await page.screenshot({ path: `${OUT}site-check-alone.png` });
  },

  async 'tables: rows and columns are added, moved, sorted and removed'(t) {
    const { page } = t;
    await page.getByRole('button', { name: /Price list/ }).first().click();
    const table = page.locator('.tab-page:not([hidden]) .cm-table');
    const cell = (row, column) => table.locator('tr').nth(row).locator('textarea').nth(column);
    const menu = async (which, item) => {
      await table.getByRole('button', { name: which, exact: true }).click();
      await page.locator('.page-menu:popover-open').getByRole('button', { name: item, exact: true }).click();
    };
    const values = async () => {
      const rows = [];
      for (const tr of await table.locator('tr').all()) rows.push(await tr.locator('textarea').evaluateAll((all) => all.map((x) => x.value)));
      return rows;
    };
    await cell(1, 1).click();
    await table.getByRole('button', { name: 'Column', exact: true }).click();
    await page.screenshot({ path: `${OUT}table-menu.png` });
    await page.locator('.page-menu:popover-open').getByRole('button', { name: 'Sort from low to high' }).click();
    assert.deepEqual(await values(), [['Bread', 'Price'], ['Bun', '€ 1'], ['Rye', '€ 4'], ['Baguette', '€ 12']]);
    await cell(1, 0).click();
    await menu('Row', 'Move down');
    await page.keyboard.type('!');
    assert.deepEqual((await values()).map((r) => r[0]), ['Bread', 'Rye', 'Bun!', 'Baguette'], 'the cell that moved is the one to go on in');
    await menu('Row', 'Add a row above');
    await page.keyboard.type('Bagel');
    await cell(1, 0).click();
    await menu('Row', 'Remove this row');
    await cell(0, 1).click();
    await menu('Column', 'Add a column to the left');
    await cell(0, 1).fill('Weight');
    await cell(0, 2).click();
    await menu('Column', 'Move to the left');
    await cell(0, 1).click();
    await menu('Column', 'Align to the right');
    assert.equal(await cell(1, 1).evaluate((x) => getComputedStyle(x).textAlign), 'right');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    assert.ok(read(t, 'content/pages/prices.md').includes('| Bread | Price | Weight |\n| --- | --: | --- |\n| Bagel |  |  |\n| Bun! | € 1 |  |\n| Baguette | € 12 |  |'), read(t, 'content/pages/prices.md'));
  },
};

const linking = {
  'content/pages/links.md': page_('Links', '[one](../journal/keeping-a-starter.md) [two](/journal/keeping-a-starter/#feed) and /journal/keeping-a-starter as words'),
};
export const easierOptions = {
  'easier: pages in a folder that is not shown are offered, once': { more: Object.fromEntries([1, 2, 3].map((n) => [`content/guides/guide-${n}.md`, page_(`Guide ${n}`, 'Text.', 'level: Easy\n')])) },
  'links: follow when a page gets another name, and the page says who links to it': { more: linking },
  'links: without changing them, and who is told when a page is deleted': { more: linking },
  'site check: every page at once, by what it is about': { more: { 'content/journal/broken.md': '---\ntitle: Broken\n---\n\n[x](./gone.md) ![](/images/loaf.svg)\n' } },
  'links: pages with the same words are offered, and the ones nothing links to': { more: {
    'content/pages/winter.md': page_('Baking in winter', 'I bake slow rye bread today.\n\n## Slow rye bread\n\nIt takes long.'),
    'content/pages/slow-rye.md': page_('Slow rye bread at home', 'More on baking in winter later.'),
  } },
  'tables: rows and columns are added, moved, sorted and removed': { usual: true, more: { 'content/pages/prices.md': page_('Price list', 'What it costs.\n\n| Bread | Price |\n| --- | --- |\n| Rye | € 4 |\n| Baguette | € 12 |\n| Bun | € 1 |') } },
};
