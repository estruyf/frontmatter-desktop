// The sample site behind `npm run demo` and the browser tests: a small bakery blog that
// uses most field types.

import { crc32, deflateSync } from 'node:zlib';

const svg = (a, b, shape) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="${a}"/>${shape(b)}</svg>`;
const loaf = (c) => `<path d="M120 250q0-120 200-120t200 120q0 30-40 30H160q-40 0-40-30z" fill="${c}"/><path d="M230 160l40 60M310 150l40 70M390 160l40 60" stroke="#fff8" stroke-width="12" stroke-linecap="round"/>`;
const jar = (c) => `<rect x="240" y="90" width="160" height="200" rx="24" fill="${c}"/><rect x="230" y="70" width="180" height="34" rx="8" fill="#fff9"/><circle cx="290" cy="210" r="10" fill="#fff8"/><circle cx="340" cy="180" r="14" fill="#fff8"/><circle cx="350" cy="240" r="8" fill="#fff8"/>`;
const sun = (c) => `<circle cx="320" cy="200" r="80" fill="${c}"/><path d="M0 230h640v130H0z" fill="#0003"/>`;

const config = `{
  // Shared with the VS Code extension
  "$schema": "https://frontmatter.codes/frontmatter.schema.json",
  "frontMatter.taxonomy.dateFormat": "yyyy-MM-dd",
  "frontMatter.templates.prefix": "",
  "frontMatter.content.publicFolder": "public",
  "frontMatter.content.autoUpdateDate": true,
  "frontMatter.content.pageFolders": [
    { "title": "Journal", "path": "[[workspace]]/content/journal", "contentTypes": ["post"] },
    { "title": "Pages", "path": "[[workspace]]/content/pages" },
  ],
  "frontMatter.framework.startCommand": "npm run dev",
  "frontMatter.preview.pathName": "/journal",
  "frontMatter.custom.scripts": [
    { "title": "Write a description", "script": "./scripts/describe.mjs", "command": "~/.nvm/versions/node/v20/bin/node" },
    { "title": "Make a social image", "script": "./scripts/social-image.mjs", "command": "node" },
    { "title": "Count all words", "script": "./scripts/count.mjs", "bulk": true },
    { "title": "Copy image", "script": "./scripts/copy-image.mjs", "type": "mediaFile" },
  ],
  "frontMatter.content.snippets": {
    "Tip": {
      "description": "A highlighted tip",
      "body": ["> **[[kind]]:** [[&selection]]"],
      "fields": [
        { "name": "kind", "title": "Kind", "type": "choice", "choices": ["Tip", "Warning"], "default": "Tip" },
        { "name": "selection", "title": "Text", "type": "string", "default": "FM_SELECTED_TEXT" },
      ],
    },
    "Captioned image": { "description": "An image with a line under it", "body": ["![]([[&mediaUrl]])", "*[[caption]]*"], "isMediaSnippet": true },
    "Video player": { "body": "<video src=\\"[[&mediaUrl]]\\" title=\\"[[caption]]\\" controls></video>", "isMediaSnippet": true },
  },
  "frontMatter.data.files": [
    {
      "id": "hours", "title": "Opening hours", "file": "[[workspace]]/data/hours.json", "fileType": "json", "labelField": "day",
      "schema": { "type": "object", "required": ["day"], "properties": {
        "day": { "type": "string", "title": "Day" },
        "open": { "type": "string", "title": "Opens at" },
        "close": { "type": "string", "title": "Closes at" },
        "closed": { "type": "boolean", "title": "Closed all day" },
      } },
    },
  ],
  "frontMatter.data.folders": [
    {
      "id": "team", "path": "[[workspace]]/data/team", "labelField": "name",
      "schema": { "type": "object", "properties": {
        "name": { "type": "string", "title": "Name" },
        "role": { "type": "string", "title": "Role", "enum": ["Baker", "Shop"] },
        "links": { "type": "array", "title": "Links", "items": { "type": "object", "properties": { "title": { "type": "string" }, "url": { "type": "string" } } } },
      } },
    },
  ],
  "frontMatter.taxonomy.contentTypes": [
    {
      "name": "post",
      "fields": [
        { "title": "Title", "name": "title", "type": "string", "single": true, "required": true },
        { "title": "Description", "name": "description", "type": "string", "required": true },
        { "title": "Cover", "name": "cover", "type": "image" },
        { "title": "Published on", "name": "date", "type": "datetime", "isPublishDate": true },
        { "title": "Last changed", "name": "lastmod", "type": "datetime", "isModifiedDate": true, "hidden": true },
        { "title": "Draft", "name": "draft", "type": "draft" },
        { "title": "Tags", "name": "tags", "type": "tags" },
        { "title": "Kind", "name": "kind", "type": "choice", "choices": ["Recipe", "Story"] },
        { "title": "Baking time", "name": "minutes", "type": "number", "description": "In minutes", "when": { "fieldRef": "kind", "operator": "eq", "value": "Recipe" } },
        { "title": "Search engines", "name": "seo", "type": "fields", "fields": [
          { "title": "Title", "name": "title", "type": "string", "single": true },
          { "title": "Hide from search", "name": "noindex", "type": "boolean" },
        ] },
        { "title": "Ingredients", "name": "ingredients", "type": "block", "fieldGroup": ["ingredient"] },
      ],
    },
  ],
}
`;

const post = (fields, body) => `---\n${fields}---\n\n${body}\n`;

/** A tiny site generator with live reload, so the demo needs nothing installed. */
const serve = `import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, watch } from 'node:fs';
import { extname } from 'node:path';

const read = (folder) => readdirSync('content/' + folder).filter((f) => f.endsWith('.md')).map((f) => {
  const [, head = '', ...rest] = readFileSync('content/' + folder + '/' + f, 'utf8').split(/^(?:---|\\+\\+\\+)$/m);
  const get = (k) => (new RegExp('^' + k + '\\\\s*[:=]\\\\s*"?(.*?)"?$', 'm').exec(head) ?? [])[1] ?? '';
  return { name: f.slice(0, -3), title: get('title'), description: get('description'), cover: get('cover'), draft: get('draft') === 'true', body: rest.join('---') };
});
const safe = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const html = (t) => safe(t)
  .replace(/!\\[(.*?)\\]\\((.*?)\\)/g, '<img src="$2" alt="$1">')
  .replace(/\\*\\*(.+?)\\*\\*/g, '<b>$1</b>').replace(/\\*(.+?)\\*/g, '<i>$1</i>')
  .split(/\\n{2,}/).map((p) => p.trim()).filter(Boolean)
  .map((p) => (p.startsWith('## ') ? '<h2>' + p.slice(3) + '</h2>' : p.startsWith('- ') ? '<ul><li>' + p.slice(2).split('\\n- ').join('</li><li>') + '</li></ul>' : p.startsWith('&gt; ') || p.startsWith('> ') ? '<blockquote>' + p.replace(/^(&gt;|>) /, '') + '</blockquote>' : '<p>' + p + '</p>')).join('');
const page = (title, body) => '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + safe(title) + '</title><style>body{font:18px/1.6 Georgia,serif;max-width:38rem;margin:0 auto;padding:2rem 1.2rem;background:#fffaf2;color:#3a2413}nav{font-style:italic;margin-bottom:2rem}h1{line-height:1.15}img{width:100%;border-radius:8px}a{color:#a8622a}blockquote{margin:0;padding-left:1rem;border-left:4px solid #e3b98a}</style><nav><a href="/">The corner bakery</a></nav>' + body + '<script>new EventSource("/events").onmessage=()=>location.reload()</script>';

const listening = new Set();
let timer;
watch('.', { recursive: true }, () => (clearTimeout(timer), (timer = setTimeout(() => listening.forEach((r) => r.write('data: x\\n\\n')), 50))));

createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/\\/$/, '') || '/';
  const send = (status, type, body) => (res.writeHead(status, { 'content-type': type, 'x-frame-options': 'DENY' }), res.end(body));
  if (path === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(': hello\\n\\n');
    listening.add(res);
    return res.on('close', () => listening.delete(res));
  }
  if (path === '/') {
    return send(200, 'text/html', page('The corner bakery', '<h1>The corner bakery</h1>' + read('journal').map((p) => '<h2><a href="/journal/' + p.name + '">' + safe(p.title) + '</a></h2><p>' + safe(p.description) + '</p>').join('')));
  }
  const post = [...read('journal').map((p) => ['/journal/' + p.name, p]), ...read('pages').map((p) => ['/journal/' + p.name, p])].find(([url]) => url === path)?.[1];
  if (post) {
    return send(200, 'text/html', page(post.title, (post.cover ? '<img src="' + post.cover + '" alt="">' : '') + '<h1>' + safe(post.title) + '</h1><p><i>' + safe(post.description) + '</i></p>' + html(post.body)));
  }
  const file = 'public' + path;
  if (!path.includes('..') && existsSync(file) && extname(file)) {
    return send(200, { '.svg': 'image/svg+xml', '.png': 'image/png' }[extname(file)] ?? 'application/octet-stream', readFileSync(file));
  }
  send(404, 'text/html', page('Not found', '<h1>Not found</h1>'));
}).listen(0, '127.0.0.1', function () {
  console.log('Bakery site ready on http://localhost:' + this.address().port + '/');
});
`;

export const files = {
  'frontmatter.json': config,
  '.frontmatter/database/taxonomyDb.json': JSON.stringify({ taxonomy: { tags: ['sourdough', 'rye', 'starter', 'summer', 'shop'], categories: [] } }),
  '.frontmatter/database/mediaDb.json': JSON.stringify({ public: { images: { 'morning.svg': { alt: 'The sun coming up', caption: 'Half past six, "the best hour"' } } } }),
  'public/videos/oven.mp4': 'Not a real video',
  '.github/workflows/deploy.yml': 'name: deploy\n',
  'package.json': `{
  "name": "bakery",
  "private": true,
  "scripts": { "dev": "node scripts/serve.mjs" }
}
`,
  '.gitignore': 'node_modules\n',
  'data/hours.json': `[
  { "day": "Monday", "open": "", "close": "", "closed": true },
  { "day": "Tuesday", "open": "6:30", "close": "18:00", "closed": false },
  { "day": "Saturday", "open": "6:30", "close": "16:00", "closed": false }
]
`,
  'data/team/bakers.yml': '# Newest first\n- name: Ada\n  role: Baker # nights\n- name: Noor\n  role: Baker\n',
  'scripts/serve.mjs': serve,
  'scripts/describe.mjs': `const [workspace, file, fields, ...answers] = process.argv.slice(2);
const given = (name) => answers.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
const { title } = JSON.parse(fields.replace(/%27/g, "'"));
if (!given('tone')) {
  console.log(JSON.stringify({ questions: [
    { name: 'tone', message: 'Which tone?', options: ['Friendly', 'Short'] },
    { name: 'end', message: 'How should it end?', default: 'Come by.' },
  ] }));
} else {
  console.log(JSON.stringify({ frontmatter: { description: (given('tone') === 'Short' ? '' : 'Hello! ') + title + '. ' + given('end') } }));
}
`,
  'scripts/social-image.mjs': `import { mkdirSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
const [workspace, file] = process.argv.slice(2);
const name = basename(file, '.md') + '-social.png';
mkdirSync(workspace + '/public/social', { recursive: true });
// One grey pixel stands in for a real picture.
writeFileSync(workspace + '/public/social/' + name, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mOsr6//DwAGgAKA0J3VgwAAAABJRU5ErkJggg==', 'base64'));
console.log(JSON.stringify({ frontmatter: { cover: '/social/' + name } }));
`,
  'scripts/count.mjs': `import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
console.log(basename(process.argv[3]) + ': ' + readFileSync(process.argv[3], 'utf8').split(/\\s+/).length + ' words');
`,
  'scripts/copy-image.mjs': `import { copyFileSync } from 'node:fs';
const image = process.argv[3];
copyFileSync(image, image.replace(/(\\.\\w+)$/, '-copy$1'));
console.log('Copied.');
`,
  'public/images/loaf.svg': svg('#f2dcb8', '#a8622a', loaf),
  'public/images/starter.svg': svg('#d5e6de', '#4d8a76', jar),
  'public/images/morning.svg': svg('#ffd9c2', '#f08a4b', sun),
  'content/journal/country-loaf.md': post(
    `# The recipe people ask for most
title: "Our country loaf, step by step"
description: The bread we have baked every morning since we opened.
cover: /images/loaf.svg
date: 2026-11-18
lastmod: 2026-11-18
draft: false
tags:
  - sourdough
  - rye # a little
kind: Recipe
minutes: 45
seo:
  title: Country loaf recipe
  noindex: false
ingredients:
  - name: Wheat flour
    grams: 800
  - name: Rye flour
    grams: 200
`,
    `This is the loaf we sell out of first. It takes **two days**, most of which is waiting.

![A round loaf with three cuts](/images/loaf.svg)

## The evening before

- Feed your starter at six
- Mix flour and water, and leave it alone
- Add the starter and salt before bed

> Warm kitchen? Cut the overnight rest by two hours.

## In the morning

Shape it, let it rise once more, and bake it at \`240 °C\` in a closed pot.`,
  ),
  'content/journal/keeping-a-starter.md': post(
    `title: Keeping a starter alive
description: Flour, water and a little patience.
cover: /images/starter.svg
date: 2026-10-02
draft: false
tags: [sourdough, starter]
kind: Story
`,
    `A starter is hard to kill. We once forgot one for *five weeks* and it came back in two days.`,
  ),
  'content/journal/summer-hours.md': post(
    `title: We open earlier this summer
description: From June, the door opens at half past six.
cover: /images/morning.svg
date: 2026-05-28
draft: true
tags:
  - shop
  - summer
kind: Story
`,
    `Until the end of August we open at **6:30**, so you can be home before the heat.`,
  ),
  'content/pages/about.md': post(`title: About the bakery\ndescription: Who we are.\ndraft: false\n`, `Three bakers, one oven, no hurry.`),
  'content/pages/legal.md': `+++\ntitle = "Terms"\n+++\n\nThe small print.\n`,
};

/** An Astro site that was never set up. */
export const newSite = {
  'package.json': '{ "name": "new-site", "dependencies": { "astro": "^7.0.0" } }\n',
  'README.md': '# New site\n',
  'src/content.config.ts': `import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';
import { LEVELS } from './levels';

const guides = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/guides' }),
  schema: ({ image }) => z.object({
    title: z.string(),
    summary: z.string().describe('One or two sentences'),
    pubDate: z.coerce.date(),
    cover: image().optional(),
    level: z.enum(LEVELS).default('Easy'),
    tags: z.array(z.string()).default([]),
    ratings: z.record(z.string(), z.number()).optional(),
  }),
});
export const collections = { guides };
`,
  'src/levels.ts': "export const LEVELS = ['Easy', 'Hard'] as const;\n",
  'src/assets/oven.svg': svg('#f2dcb8', '#a8622a', loaf),
  'src/content/guides/first.md': post('title: Your first loaf\nsummary: Start here.\npubDate: 2026-04-01\ncover: ../../assets/oven.svg\nlevel: Easy\n', 'Flour first.'),
  'src/content/guides/second.md': post('title: Your second loaf\nsummary: Go on.\npubDate: 2026-05-01\nlevel: Hard\n', 'More flour.'),
  'notes/ideas.md': 'Not a page of the site.\n',
};

/** A photo that can't be packed small. */
function photo(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  let seed = 7;
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 1; x <= width * 3; x++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      rows[y * (width * 3 + 1) + x] = ((x / 12 + y / 4) % 200) + (seed >> 16) % 48;
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** A blog with many posts: one every ten days up to the end of 2025, three drafts, and two
 *  that wait for their date. */
export const bigSite = {
  'frontmatter.json': `{
  "frontMatter.content.publicFolder": "public",
  "frontMatter.content.pageFolders": [
    { "title": "Blog", "path": "[[workspace]]/content/blog" },
    { "title": "Notes", "path": "[[workspace]]/content/notes" }
  ],
  "frontMatter.taxonomy.contentTypes": [{ "name": "default", "fields": [
    { "title": "Title", "name": "title", "type": "string" },
    { "title": "Date", "name": "date", "type": "datetime", "isPublishDate": true },
    { "title": "Cover", "name": "cover", "type": "image", "isPreviewImage": true },
    { "title": "Draft", "name": "draft", "type": "draft" },
    { "title": "Tags", "name": "tags", "type": "tags" }
  ] }]
}
`,
  'public/photo.png': photo(1000, 600),
  'public/shots/2024/old.svg': svg('#fff', '#a8622a', loaf),
  ...Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`public/shots/2025/12/shot-${i + 1}.svg`, svg(`hsl(${i * 5} 60% 80%)`, '#a8622a', loaf)])),
  ...Object.fromEntries(Array.from({ length: 130 }, (_, i) => {
    const n = i + 1;
    const date = n > 128 ? `2099-01-0${n - 127}` : new Date(Date.UTC(2025, 11, 31) - (128 - n) * 864e6).toISOString().slice(0, 10);
    return [`content/${n % 10 ? 'blog' : 'notes'}/post-${n}.md`, post(`title: Post number ${n}\ndate: ${date}\n${n === 128 ? 'cover: /photo.png\n' : ''}draft: ${[5, 50, 100].includes(n)}\ntags: [${n % 2 ? 'odd' : 'even'}]\n`, `Text ${n}.`)];
  })),
};
