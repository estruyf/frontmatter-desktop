// Browser tests of the fields that are more than a box to type in: a dropdown to search in, a text
// with formatting, a web address, a color and a list of groups. They run together with local.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyEdits, modify, parse } from 'jsonc-parser';
import { parse as parseText } from 'yaml';

const OUT = new URL('./output/', import.meta.url).pathname;
const TYPES = 'frontMatter.taxonomy.contentTypes';
const LOAF = 'content/journal/country-loaf.md';
const NOTE = 'content/journal/with-a-note.md';

const read = (t, path) => readFileSync(join(t.folder, path), 'utf8');
const settings = (t) => parse(read(t, 'frontmatter.json'), [], { allowTrailingComma: true });
const tab = ({ page }, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
const open = async ({ page }, name = /Our country loaf/) => {
  await page.getByRole('button', { name }).first().click();
  await page.locator('.writing .cm-content').waitFor();
};
const save = async ({ page }) => {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('status').filter({ hasText: /^Saved\.$/ }).waitFor();
};
const field = ({ page }, name) => page.locator(`[data-field="${name}"]`);
/** The page type of the journal with these fields too. */
const withFields = (...more) => ({
  patch: (text) => {
    const at = parse(text, [], { allowTrailingComma: true })[TYPES][0].fields.length;
    return more.reduce((all, f, i) => applyEdits(all, modify(all, [TYPES, 0, 'fields', at + i], f, { isArrayInsertion: true, formattingOptions: { insertSpaces: true, tabSize: 2 } })), text);
  },
});
const MANY = Array.from({ length: 30 }, (_, i) => ({ id: `c${i + 1}`, title: ['Belgium', 'Brazil', 'Denmark'][i] ?? `Country ${i + 1}` }));

export const fields = {
  async 'fields: a web address, a color, formatting, a list and own answers are set up in the form'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name: 'Page types', exact: true }).click();
    const form = page.locator('.form-preview');
    const add = async (title, type) => {
      await page.getByRole('button', { name: 'Add a field', exact: true }).first().click();
      await form.getByLabel('Title', { exact: true }).first().fill(title);
      await form.getByLabel('Type', { exact: true }).first().selectOption({ label: type });
    };
    await add('Shop', 'Web address');
    assert.equal(await form.getByText('Check what is typed').count(), 0, 'it is checked by itself');
    await add('Accent', 'Color');
    await add('Story', 'Text');
    await form.getByLabel('Formatting').selectOption('markdown');
    await add('Mood', 'Choice');
    await form.getByRole('button', { name: 'Add a choice' }).click();
    await form.getByLabel('Choice 1', { exact: true }).fill('Happy');
    await form.getByRole('switch', { name: 'Also allow something else' }).check();
    await add('Questions', 'Group of fields');
    await form.getByRole('button', { name: 'Add a field' }).click();
    await form.locator('.field-list').getByLabel('Title', { exact: true }).fill('Question');
    // From one group to a list of them, its fields stay.
    await form.getByLabel('Type', { exact: true }).first().selectOption({ label: 'List of groups' });
    await form.getByText('A writer can add as many of these').waitFor();
    await page.screenshot({ path: `${OUT}fields-settings.png` });
    await page.locator('.field-list > li').filter({ hasText: 'Questions' }).first().getByText('List of groups').waitFor();
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    assert.deepEqual(settings(t)[TYPES][0].fields.slice(-5), [
      { title: 'Shop', name: 'shop', type: 'string', single: true, format: 'url' },
      { title: 'Accent', name: 'accent', type: 'string', single: true, format: 'color' },
      { title: 'Story', name: 'story', type: 'string', wysiwyg: 'markdown' },
      { title: 'Mood', name: 'mood', type: 'choice', choices: ['Happy'], freeform: true },
      { title: 'Questions', name: 'questions', type: 'block', fields: [{ title: 'Question', name: 'question', type: 'string', single: true }] },
    ]);
  },

  async 'fields: a long list is searched, and a short one stays as it was'(t) {
    const { page } = t;
    await open(t);
    const [country, places] = [field(t, 'country'), field(t, 'places')];
    assert.equal(await field(t, 'short').locator('select').count(), 1);
    await country.getByRole('button', { name: 'Country' }).click();
    const box = country.getByRole('combobox');
    await box.fill('br');
    assert.deepEqual(await country.getByRole('option').allInnerTexts(), ['Brazil']);
    await page.screenshot({ path: `${OUT}fields-search.png` });
    await box.press('Enter');
    await country.getByText('Brazil').waitFor();
    assert.equal(await country.locator('.combo-button').evaluate((b) => b === document.activeElement), true, 'the focus goes back');
    // Just start to type, as in any dropdown.
    await page.keyboard.type('denm');
    await page.keyboard.press('Escape');
    assert.equal(await country.getByRole('option').count(), 0);
    await country.getByText('Brazil').waitFor();
    // Several.
    for (const name of ['Belgium', 'Denmark']) {
      await places.locator('.combo-button').click();
      await places.getByRole('combobox').fill(name);
      await places.getByRole('option', { name }).click();
    }
    await places.getByRole('button', { name: 'Remove Belgium' }).click();
    await save(t);
    assert.match(read(t, LOAF), /country: c2\nplaces:\n {2}- c3\n/);
    await country.locator('.combo-button').click();
    await country.getByRole('option', { name: 'None' }).click();
    await save(t);
    assert.doesNotMatch(read(t, LOAF), /country: c2/);
  },

  async 'fields: something that is not in the list, and it is there the next time'(t) {
    const { page } = t;
    await open(t);
    const mood = field(t, 'mood');
    await mood.locator('.combo-button').click();
    await mood.getByRole('combobox').fill('happy');
    assert.deepEqual(await mood.getByRole('option').allInnerTexts(), ['Happy'], 'not twice');
    await mood.getByRole('combobox').fill('Curious');
    await mood.getByRole('option', { name: 'Use “Curious”' }).click();
    await mood.getByText('“Curious” is not in the list.').waitFor();
    await page.screenshot({ path: `${OUT}fields-other.png` });
    await mood.getByRole('button', { name: 'Add it for next time' }).click();
    await mood.getByText('is not in the list').waitFor({ state: 'detached' });
    assert.deepEqual(settings(t)[TYPES][0].fields.at(-1).choices, ['Happy', 'Curious']);
    assert.ok(read(t, 'frontmatter.json').includes('// Shared with the VS Code extension'));
    await save(t);
    assert.match(read(t, LOAF), /mood: Curious/);
  },

  async 'fields: a web address and a color'(t) {
    const { page } = t;
    await open(t);
    const [link, color] = [field(t, 'link'), field(t, 'color')];
    const input = link.getByLabel('Link', { exact: true });
    await input.fill('example.com/bread');
    await link.getByText('A link to another site starts with https://.').waitFor();
    await link.getByRole('button', { name: 'Use https://example.com/bread' }).click();
    assert.equal(await link.getByRole('link', { name: 'Open the link' }).getAttribute('href'), 'https://example.com/bread');
    await input.fill('keeping');
    await link.getByRole('option', { name: /Keeping a starter/ }).waitFor();
    await page.screenshot({ path: `${OUT}fields-address.png` });
    await input.press('ArrowDown');
    await input.press('Enter');
    const address = await input.inputValue();
    assert.match(address, /^\/journal\/keeping-a-starter\/?$/);
    await link.getByRole('button', { name: 'Open “Keeping a starter alive”' }).waitFor();
    await color.getByLabel('Color', { exact: true }).fill('teal');
    assert.equal(await color.getByLabel('Pick a color').inputValue(), '#008080');
    await color.getByLabel('Pick a color').fill('#ff8800');
    await color.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}fields-color.png` });
    await save(t);
    assert.ok(read(t, LOAF).includes(`link: ${address}\ncolor: "#ff8800"`), read(t, LOAF));
  },

  async 'fields: a text with formatting, kept as Markdown'(t) {
    const { page } = t;
    await open(t);
    const story = field(t, 'story');
    const text = story.locator('.cm-content');
    await text.click();
    await page.keyboard.type('First ');
    await story.getByRole('button', { name: 'Bold' }).click();
    await page.keyboard.type('bold');
    await story.getByRole('button', { name: 'Bold' }).click();
    await page.keyboard.type(' word');
    await page.keyboard.press('Enter');
    await story.getByRole('button', { name: 'List', exact: true }).click();
    await page.keyboard.type('one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('two');
    await page.screenshot({ path: `${OUT}fields-markdown.png` });
    assert.doesNotMatch(await text.innerText(), /\*\*/);
    await story.getByRole('button', { name: 'Markdown' }).click();
    assert.match(await text.innerText(), /First \*\*bold\*\* word/);
    await save(t);
    assert.match(read(t, LOAF), /story: \|-?\n {2}First \*\*bold\*\* word\n\n {2}- one\n {2}- two\n/);
    // An undo of the page goes for this too, and the text of the page is not touched.
    const body = await page.locator('.writing .cm-content').innerText();
    await text.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Gone');
    assert.match(await text.innerText(), /^Gone/);
    for (let i = 0; i < 6 && !(await text.innerText()).includes('- one'); i++) {
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForTimeout(80);
    }
    assert.match(await text.innerText(), /First \*\*bold\*\* word/);
    assert.equal(await page.locator('.writing .cm-content').innerText(), body);
  },

  async 'fields: a text with formatting, kept as HTML, and what it does not know stays'(t) {
    const { page } = t;
    await open(t, /With a note/);
    const note = field(t, 'note');
    const text = note.getByRole('textbox', { name: 'Note' });
    assert.equal(await text.locator('.html-kept').count(), 2);
    await text.locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' and more');
    await page.keyboard.press('Enter');
    await note.getByRole('button', { name: 'Italic' }).click();
    await page.keyboard.type('slanted');
    await page.screenshot({ path: `${OUT}fields-html.png` });
    await note.getByRole('button', { name: 'Italic' }).click();
    await save(t);
    const html = parseYaml(read(t, NOTE), 'note');
    assert.equal(html, '<p class="lead">Hello <strong>you</strong> all and more</p><p class="lead"><em>slanted</em></p>\n<!-- keep --><video src="/a.mp4" controls=""></video>\n<p>End</p>');
    // A link, by its address and its words.
    await text.locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+ControlOrMeta+ArrowLeft');
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Insert link' });
    assert.equal(await dialog.getByLabel('Link text').inputValue(), 'End');
    await dialog.getByLabel('URL').fill('https://example.com');
    await dialog.getByRole('button', { name: 'Insert link' }).click();
    await text.locator('a').waitFor();
    // What is pasted leaves its looks behind, and anything that runs.
    await text.locator('p').first().click();
    await page.keyboard.press('Home');
    await text.evaluate((el) => {
      const data = new DataTransfer();
      data.setData('text/html', '<div style="color:red" onclick="x()"><span style="font-weight:700">Bold</span> <script>x()</script><a href="javascript:x()">no</a></div>');
      data.setData('text/plain', 'Bold no');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await note.getByRole('button', { name: 'HTML' }).click();
    const source = await note.getByRole('textbox').inputValue();
    assert.match(source, /<strong>Bold<\/strong> no/);
    assert.doesNotMatch(source, /color:red|onclick|script/);
    assert.match(source, /<p><a href="https:\/\/example\.com">End<\/a><\/p>$/);
    // One that would not come out as it went in is only shown as it is written.
    const odd = field(t, 'odd');
    await odd.getByText('something in it that would change').waitFor();
    assert.equal(await odd.getByRole('textbox').inputValue(), '<Callout kind="tip">Hi</Callout>');
  },

  async 'fields: a list of groups is added to, sorted and checked'(t) {
    const { page } = t;
    await open(t);
    const links = page.getByRole('group', { name: 'Links', exact: true });
    await links.getByRole('button', { name: 'Add to Links' }).click();
    await links.getByLabel('Text').fill('Our shop');
    await links.getByLabel('Address').fill('shop.example.com');
    await links.getByRole('button', { name: 'Add to Links' }).click();
    await links.getByLabel('Text').fill('Starter');
    await links.getByLabel('Address').fill('keeping');
    await links.getByRole('option', { name: /Keeping a starter/ }).click();
    await page.screenshot({ path: `${OUT}fields-list.png` });
    await links.getByRole('group', { name: 'Links 2' }).getByRole('button', { name: 'Move up' }).click();
    await page.getByRole('group', { name: 'Side' }).getByRole('button', { name: /^Check/ }).click();
    await page.getByText('Links 2 → Address').first().waitFor();
    await save(t);
    assert.match(read(t, LOAF), /links:\n {2}- title: Starter\n {4}url: \/journal\/keeping-a-starter\/?\n {2}- title: Our shop\n {4}url: shop\.example\.com\n/);
  },

  async 'fields: records with a form of the site, as in the extension'(t) {
    const { page } = t;
    await open(t);
    const reviews = page.getByRole('group', { name: 'Reviews', exact: true });
    await reviews.getByRole('button', { name: 'Add review' }).click();
    await reviews.getByLabel('Who').fill('Ann');
    await reviews.getByLabel('Stars').fill('4');
    await reviews.getByRole('button', { name: 'Add quote' }).click();
    await reviews.getByLabel('Words').fill('Best bread in town');
    await page.screenshot({ path: `${OUT}fields-records.png` });
    await reviews.getByRole('group', { name: 'Reviews 2' }).getByRole('button', { name: 'Move up' }).click();
    await save(t);
    assert.deepEqual(parseYaml(read(t, LOAF), 'reviews'), [{ words: 'Best bread in town', dataType: 'quote' }, { stars: 4, who: 'Ann', dataType: 'review' }]);
    // One that the settings have no form for can still be changed.
    await tab(t, 'Pages');
    await open(t, /With a note/);
    const other = page.locator('.tab-page:not([hidden])').getByRole('group', { name: 'Reviews', exact: true });
    await other.getByRole('button', { name: /^old/ }).click();
    await other.getByText('The form “old” is not in the settings.').waitFor();
    assert.match(await other.getByLabel('As JSON').inputValue(), /"a": 1/);
  },

  async 'fields: an entry of a data file with more than its key, and a list of texts'(t) {
    const { page } = t;
    await open(t);
    const day = field(t, 'day');
    await day.getByRole('combobox').selectOption({ index: 1 });
    const [first] = JSON.parse(read(t, 'data/hours.json'));
    const words = field(t, 'words');
    const more = words.getByLabel('Words', { exact: true });
    for (const w of ['one', 'two, and more']) {
      await more.fill(w);
      await more.press('Enter');
    }
    await words.getByLabel('Words 1', { exact: true }).fill('first');
    await words.getByRole('button', { name: 'Move Words 2 up' }).click();
    await page.screenshot({ path: `${OUT}fields-entry.png` });
    await save(t);
    assert.deepEqual(parseYaml(read(t, LOAF), 'day'), { day: first.day, open: first.open });
    assert.deepEqual(parseYaml(read(t, LOAF), 'words'), ['two, and more', 'first']);
    await day.getByRole('button', { name: `Remove ${first.day}` }).click();
    await save(t);
    assert.equal(parseYaml(read(t, LOAF), 'day'), undefined);
  },

  async 'fields: emoji as codes, a slug from the title only, and a field that goes away'(t) {
    const { page } = t;
    await open(t);
    const mood = field(t, 'mood').getByLabel('Mood');
    await mood.fill('Warm 🍞 bread');
    assert.equal(await mood.inputValue(), 'Warm 🍞 bread');
    await page.getByText('Web address and other details').click();
    const address = field(t, 'address');
    assert.equal(await address.getByRole('textbox').isDisabled(), true);
    await address.getByRole('button', { name: /slug/ }).click();
    assert.match(await address.getByRole('textbox').inputValue(), /country-loaf/);
    await page.getByRole('switch', { name: 'Shop' }).check();
    await field(t, 'price').getByLabel('Price').fill('12');
    await save(t);
    assert.ok(read(t, LOAF).includes('Warm \\u1F35E bread'), read(t, LOAF));
    assert.match(read(t, LOAF), /price: "?12"?/);
    await page.getByRole('switch', { name: 'Shop' }).uncheck();
    await field(t, 'price').waitFor({ state: 'detached' });
    await save(t);
    assert.doesNotMatch(read(t, LOAF), /price:/);
    await page.getByRole('switch', { name: 'Shop' }).check();
    assert.equal(await field(t, 'price').getByLabel('Price').inputValue(), '12', 'it is back');
  },

  async 'fields: what the extension can set for a field is in the form'(t) {
    const { page } = t;
    await tab(t, 'Site settings');
    await page.getByRole('navigation', { name: 'Part of the settings' }).getByRole('button', { name: 'Page types', exact: true }).click();
    const form = page.locator('.form-preview');
    const add = async (title, type) => {
      await page.getByRole('button', { name: 'Add a field', exact: true }).first().click();
      await form.getByLabel('Title', { exact: true }).first().fill(title);
      await form.getByLabel('Type', { exact: true }).first().selectOption({ label: type });
    };
    await add('Reviews', 'Records or JSON');
    await form.getByRole('checkbox', { name: 'Review' }).check();
    await page.screenshot({ path: `${OUT}fields-settings-records.png` });
    await add('Hours', 'Entry of a data file');
    await form.getByLabel('Data file').selectOption('hours');
    await form.getByLabel('Kept in the page', { exact: true }).selectOption('day');
    await form.getByRole('checkbox', { name: 'open' }).check();
    await page.screenshot({ path: `${OUT}fields-settings-entry.png` });
    await add('Baked', 'Date');
    await form.getByLabel('Written as').fill('yyyy');
    await form.getByText(/^Such as 20\d\d$/).waitFor();
    await form.getByLabel('Starts with').selectOption({ label: 'The current date and time' });
    await page.screenshot({ path: `${OUT}fields-settings-date.png` });
    await add('Grams', 'Number');
    await form.getByLabel('Steps of').fill('50');
    await add('Address', 'Slug');
    await form.getByRole('switch', { name: 'Can be typed too' }).uncheck();
    await add('Comments', 'Yes or no');
    await form.getByLabel('Starts with').selectOption({ label: 'Yes' });
    await add('Sizes', 'Choice');
    for (const [i, size] of ['small', 'large'].entries()) {
      await form.getByRole('button', { name: 'Add a choice' }).click();
      await form.getByLabel(`Choice ${i + 1}`, { exact: true }).fill(size);
    }
    await form.getByLabel('Starts with').selectOption('large');
    // With more than one it is a list.
    await form.getByRole('switch', { name: 'More than one' }).check();
    const start = form.getByRole('group', { name: 'Starts with' });
    assert.equal(await start.getByLabel('large').isChecked(), true);
    await start.getByLabel('small').check();
    await page.screenshot({ path: `${OUT}fields-settings-start.png` });
    await add('Labels', 'Tags');
    await form.getByLabel('Starts with').fill('bread');
    await form.getByLabel('Starts with').press('Enter');
    await form.getByText('bread', { exact: true }).waitFor();
    await page.screenshot({ path: `${OUT}fields-settings-tags.png` });
    await add('State', 'Draft');
    await form.getByLabel('Starts with').selectOption({ label: 'Published' });
    await add('Mood', 'Text');
    await form.getByRole('switch', { name: 'Emoji as codes in the file' }).check();
    await form.getByLabel('Show only when').selectOption('title');
    await form.getByLabel('Value', { exact: true }).fill('bread');
    await form.getByRole('switch', { name: 'Capitals matter' }).uncheck();
    await page.screenshot({ path: `${OUT}fields-settings-more.png` });
    await page.getByRole('button', { name: 'Save…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /^Saved/ }).waitFor();
    assert.deepEqual(settings(t)[TYPES][0].fields.slice(-10), [
      { title: 'Reviews', name: 'reviews', type: 'json', dataType: ['review'] },
      { title: 'Hours', name: 'hours', type: 'dataFile', dataFileId: 'hours', dataFileKey: 'day', dataFileAdditionalFields: ['open'] },
      { title: 'Baked', name: 'baked', type: 'datetime', dateFormat: 'yyyy', default: '{{now}}' },
      { title: 'Grams', name: 'grams', type: 'number', numberOptions: { step: 50 } },
      { title: 'Address', name: 'address', type: 'slug', editable: false },
      { title: 'Comments', name: 'comments', type: 'boolean', default: true },
      { title: 'Sizes', name: 'sizes', type: 'choice', choices: ['small', 'large'], multiple: true, default: ['large', 'small'] },
      { title: 'Labels', name: 'labels', type: 'tags', default: ['bread'] },
      { title: 'State', name: 'state', type: 'draft', default: false },
      { title: 'Mood', name: 'mood', type: 'string', single: true, encodeEmoji: true, when: { fieldRef: 'title', operator: 'eq', value: 'bread', caseSensitive: false } },
    ]);
  },
};
/** One value of the front matter, as it is read. */
const parseYaml = (text, name) => parseText(/^---\n([\s\S]*?)\n---/.exec(text)[1])[name];

const DATA_TYPES = [
  { id: 'review', schema: { title: 'Review', type: 'object', required: ['who'], properties: { who: { type: 'string', title: 'Who' }, stars: { type: 'number', title: 'Stars', default: 5 } } } },
  { id: 'quote', schema: { title: 'Quote', type: 'object', properties: { words: { type: 'string', title: 'Words' } } } },
];
/** The same, for a site with forms for its data. */
const withForms = (...more) => ({ patch: (text) => {
  const next = withFields(...more).patch(text);
  return applyEdits(next, modify(next, ['frontMatter.data.types'], DATA_TYPES, { formattingOptions: { insertSpaces: true, tabSize: 2 } }));
} });

export const fieldsOptions = {
  'fields: a long list is searched, and a short one stays as it was': withFields({ title: 'Short', name: 'short', type: 'choice', choices: ['A', 'B'] }, { title: 'Country', name: 'country', type: 'choice', choices: MANY }, { title: 'Places', name: 'places', type: 'choice', multiple: true, choices: MANY }),
  'fields: something that is not in the list, and it is there the next time': withFields({ title: 'Mood', name: 'mood', type: 'choice', freeform: true, choices: ['Happy'] }),
  'fields: a web address and a color': withFields({ title: 'Link', name: 'link', type: 'string', format: 'url' }, { title: 'Color', name: 'color', type: 'string', format: 'color' }),
  'fields: a text with formatting, kept as Markdown': withFields({ title: 'Story', name: 'story', type: 'string', wysiwyg: 'markdown' }),
  'fields: a text with formatting, kept as HTML, and what it does not know stays': { ...withFields({ title: 'Note', name: 'note', type: 'string', wysiwyg: true }, { title: 'Odd', name: 'odd', type: 'string', wysiwyg: 'html' }), more: { [NOTE]: '---\ntitle: With a note\nnote: |-\n  <p class="lead">Hello <strong>you</strong> all</p>\n  <!-- keep --><video src="/a.mp4" controls></video>\n  <p>End</p>\nodd: <Callout kind="tip">Hi</Callout>\n---\n\nText.\n' } },
  'fields: a list of groups is added to, sorted and checked': withFields({ title: 'Links', name: 'links', type: 'block', fields: [{ title: 'Text', name: 'title', type: 'string', single: true, required: true }, { title: 'Address', name: 'url', type: 'string', single: true, format: 'url' }] }),
  'fields: records with a form of the site, as in the extension': { ...withForms({ title: 'Reviews', name: 'reviews', type: 'json', dataType: ['review', 'quote'] }), more: { [NOTE]: '---\ntitle: With a note\nreviews:\n  - a: 1\n    dataType: old\n---\n\nText.\n' } },
  'fields: an entry of a data file with more than its key, and a list of texts': withFields({ title: 'Day', name: 'day', type: 'dataFile', dataFileId: 'hours', dataFileKey: 'day', dataFileAdditionalFields: ['open'] }, { title: 'Words', name: 'words', type: 'list' }),
  'fields: emoji as codes, a slug from the title only, and a field that goes away': withFields({ title: 'Mood', name: 'mood', type: 'string', single: true, encodeEmoji: true }, { title: 'Address', name: 'address', type: 'slug', editable: false }, { title: 'Shop', name: 'shop', type: 'boolean' }, { title: 'Price', name: 'price', type: 'string', single: true, when: { fieldRef: 'shop', operator: 'eq', value: true } }),
  'fields: what the extension can set for a field is in the form': withForms(),
};
