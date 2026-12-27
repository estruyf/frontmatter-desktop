// The files of a new site: small, but one that works, with a first page to change.

import { SCHEMA } from './settings';

export type StarterKind = 'blog' | 'empty';

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const FIELDS = [
  { title: 'Title', name: 'title', type: 'string', single: true, required: true },
  { title: 'Description', name: 'description', type: 'string' },
  { title: 'Publishing date', name: 'date', type: 'datetime', default: '{{now}}', isPublishDate: true, required: true },
  { title: 'Cover image', name: 'cover', type: 'image', isPreviewImage: true },
  { title: 'Tags', name: 'tags', type: 'tags' },
  { title: 'Draft', name: 'draft', type: 'boolean', default: false },
];
const settings = (content: string, more: object) =>
  json({
    $schema: SCHEMA,
    ...more,
    'frontMatter.content.publicFolder': 'public',
    'frontMatter.content.pageFolders': [{ title: 'Blog', path: `[[workspace]]/${content}`, contentTypes: ['post'] }],
    'frontMatter.taxonomy.contentTypes': [{ name: 'post', pageBundle: false, clearEmpty: true, previewPath: 'blog', fields: FIELDS }],
  });
const first = (date: string) => `---
title: My first post
description: Change this text, or delete this page and start your own.
date: ${date}
tags:
  - welcome
draft: false
---

Welcome to your new site. Everything you write here is a page.

## What to try first

- Change this text and press **Save**.
- Add a picture with the image button above the text.
- Go to **Site** to see how it looks.
`;

const LAYOUT = `---
import settings from '../site.json';
const { title, description } = Astro.props;
---

<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width" />
    <link rel="icon" href="/favicon.svg" />
    <title>{title ? \`\${title} · \${settings.title}\` : settings.title}</title>
    {description && <meta name="description" content={description} />}
  </head>
  <body>
    <header><a href="/">{settings.title}</a></header>
    <main><slot /></main>
  </body>
</html>

<style is:global>
  :root { color-scheme: light dark; font: 18px/1.65 system-ui, sans-serif; }
  body { max-width: 42rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
  header { margin-bottom: 3rem; font-weight: 700; }
  header a { color: inherit; text-decoration: none; }
  h1 { font-size: 2.2rem; line-height: 1.2; text-wrap: balance; }
  img { max-width: 100%; height: auto; border-radius: 8px; }
  time { opacity: .65; font-size: .9rem; }
  .posts { list-style: none; padding: 0; display: grid; gap: 1.75rem; }
  .posts a { font-size: 1.25rem; font-weight: 650; }
  .posts p { margin: .25rem 0 0; }
</style>
`;
const INDEX = `---
import { getCollection } from 'astro:content';
import Layout from '../layouts/Layout.astro';
import settings from '../site.json';

// Drafts only show while you work on the site.
const posts = (await getCollection('blog', (post) => import.meta.env.DEV || !post.data.draft))
  .sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
---

<Layout>
  <h1>{settings.title}</h1>
  <ul class="posts">
    {posts.map((post) => (
      <li>
        <a href={\`/blog/\${post.id}/\`}>{post.data.title}</a>
        {post.data.description && <p>{post.data.description}</p>}
        <time datetime={post.data.date.toISOString()}>{post.data.date.toLocaleDateString('en', { dateStyle: 'long' })}</time>
      </li>
    ))}
  </ul>
</Layout>
`;
const POST = `---
import { getCollection, render } from 'astro:content';
import Layout from '../../layouts/Layout.astro';

export async function getStaticPaths() {
  const posts = await getCollection('blog', (post) => import.meta.env.DEV || !post.data.draft);
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}
const { post } = Astro.props;
const { Content } = await render(post);
---

<Layout title={post.data.title} description={post.data.description}>
  <article>
    <h1>{post.data.title}</h1>
    <time datetime={post.data.date.toISOString()}>{post.data.date.toLocaleDateString('en', { dateStyle: 'long' })}</time>
    {post.data.cover && <img src={post.data.cover} alt="" />}
    <Content />
  </article>
</Layout>
`;
const COLLECTIONS = `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// The fields of a page. They match the form in Front Matter (frontmatter.json).
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string().nullish(),
    date: z.coerce.date(),
    cover: z.string().nullish(),
    tags: z.array(z.string()).nullish(),
    draft: z.boolean().default(false),
  }),
});

export const collections = { blog };
`;
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#00747b"/><path d="M9 10h14M9 16h14M9 22h8" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>\n';

/** Every file of a new site, by path. `blog` is a small Astro site; `empty` only a place for
 *  pages, for someone who has another way to publish them. */
export function starter(kind: StarterKind, title: string, folder: string, now: Date): Record<string, string> {
  const date = now.toISOString();
  if (kind === 'empty') {
    return {
      'frontmatter.json': settings('content', {}),
      'content/my-first-post.md': first(date),
      'public/.gitkeep': '',
      '.gitignore': '.DS_Store\n.env\n',
    };
  }
  return {
    'frontmatter.json': settings('src/content/blog', { 'frontMatter.framework.id': 'astro', 'frontMatter.preview.host': 'http://localhost:4321', 'frontMatter.framework.startCommand': 'npm run dev' }),
    'package.json': json({ name: folder, private: true, type: 'module', scripts: { dev: 'astro dev', build: 'astro build', preview: 'astro preview' }, dependencies: { astro: '^7.0.0' } }),
    'astro.config.mjs': "import { defineConfig } from 'astro/config';\n\nexport default defineConfig({});\n",
    'src/site.json': json({ title }),
    'src/content.config.ts': COLLECTIONS,
    'src/layouts/Layout.astro': LAYOUT,
    'src/pages/index.astro': INDEX,
    'src/pages/blog/[...slug].astro': POST,
    'src/content/blog/my-first-post.md': first(date),
    'public/favicon.svg': ICON,
    '.gitignore': 'node_modules/\ndist/\n.astro/\n.DS_Store\n.env\n',
  };
}

/** The name of the folder for a site with this title. */
export const folderName = (title: string) =>
  title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'my-site';

/** What a new script starts as, so that it does something the first time it runs. */
export function scriptStarter(type: 'content' | 'mediaFile' | 'mediaFolder'): string {
  if (type !== 'content') {
    const what = type === 'mediaFile' ? 'file' : 'folder';
    return `// Front Matter runs this for every ${what} you pick.
// It gets: the folder of the site, and the full path of the ${what}.
const [, , site, ${what}] = process.argv;

// What you print is shown when the script is done.
console.log(\`Hello from \${${what}.replace(site, '')}\`);
`;
  }
  return `// Front Matter runs this for every page you pick.
// It gets: the folder of the site, the full path of the page, and its fields.
const [, , site, page, fields] = process.argv;
const data = JSON.parse(fields.replace(/%27/g, "'"));

// What you print is shown when the script is done. To fill in fields instead, print them
// like this:
//   console.log(JSON.stringify({ frontmatter: { description: 'A new text' } }));
console.log(\`Hello from “\${data.title}” (\${page.replace(site, '')})\`);
`;
}
