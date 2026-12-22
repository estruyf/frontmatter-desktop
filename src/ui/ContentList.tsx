import { FileText, LayoutGrid, List, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { folderFor } from '../core/config';
import { isDateOnly, parseDate, toInput } from '../core/dates';
import { asList, contentTypeFor, draftState } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { pageOf, statusName, statusOf } from '../core/list';
import { basename, dirname } from '../core/paths';
import type { PageFile, Site, SiteConfig } from '../core/types';
import { smallUrl } from './api';
import { NewPage } from './NewPage';
import { Pager } from './Pager';
import { imageUrl, store, stored } from './site';

/** Cards are large, and each has a picture to load. */
const PER_PAGE = { cards: 24, list: 50 };
const RECENT = 4;

const cache = new WeakMap<PageFile, { config: SiteConfig; summary: ReturnType<typeof read> }>();
export function summarise(page: PageFile, site: Site) {
  let found = cache.get(page);
  if (found?.config !== site.config) {
    found = { config: site.config, summary: read(page, site) };
    cache.set(page, found);
  }
  return found!.summary;
}

function read(page: PageFile, site: Site) {
  const { data } = parseFile(page.head);
  const { config } = site;
  const type = contentTypeFor(data, page.path, config);
  const dateField = type.fields.find((f) => f.isPublishDate) ?? type.fields.find((f) => f.type === 'datetime');
  const value = data[dateField?.name ?? 'date'];
  const options = { format: dateField?.dateFormat ?? config.dateFormat, timezone: config.timezone };
  const date = parseDate(value, options);
  const folder = folderFor(page.path, config);
  const name = /^_?index\./.test(basename(page.path)) ? basename(dirname(page.path)) || basename(page.path) : basename(page.path);
  const images = type.fields.filter((f) => f.type === 'image');
  const image = images.find((f) => f.isPreviewImage) ?? images.find((f) => f.name === 'preview') ?? images[0];
  const namesOf = (kind: string) => type.fields.filter((f) => f.type === kind).map((f) => f.name);
  const collect = (names: string[], fallback: string) => [...new Set((names.length ? names : [fallback]).flatMap((n) => asList(data[n])))];
  const title = String(data[config.seo.titleField] || data.title || name);
  const description = typeof data[config.seo.descriptionField] === 'string' ? String(data[config.seo.descriptionField]) : '';
  const [tags, categories] = [collect(namesOf('tags'), 'tags'), collect(namesOf('categories'), 'categories')];
  return {
    path: page.path,
    data,
    type: type.name,
    title,
    description,
    image: image ? data[image.name] : undefined,
    date,
    day: date ? toInput(date, true, isDateOnly(value) ? config.timezone : options.timezone) : '',
    draft: draftState(data, config),
    published: !!page.sha,
    folder: folder ? `${folder.title}${folder.locale ? ` (${folder.locale})` : ''}` : '',
    tags,
    categories,
    words: [title, description, page.path, ...tags, ...categories].join(' ').toLowerCase(),
  };
}

/** What is shown of a list. It is part of the address, so that going back returns to it. */
export interface ListQuery {
  q?: string;
  folder?: string;
  tag?: string;
  status?: string;
  sort?: string;
  page?: string;
}

export type OnQuery = (change: ListQuery, step?: boolean) => void;

interface Props {
  site: Site;
  pages: PageFile[];
  query: ListQuery;
  onQuery: OnQuery;
  unsaved: string[];
  /** Paths of the pages opened last, newest first. */
  recent: string[];
  onOpen: (path: string) => void;
  onCreate: (path: string, text: string) => void;
}

export function ContentList({ site, pages: files, query, onQuery, unsaved, recent, onOpen, onCreate }: Props) {
  const { q = '', folder = '', tag = '', status = '', sort = 'date' } = query;
  const [layout, setLayout] = useState<'cards' | 'list'>(() => stored('layout', 'cards'));
  const [creating, setCreating] = useState(false);

  const pages = useMemo(() => files.map((p) => summarise(p, site)), [files, site]);
  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    pages.forEach((p) => counts.set(p.folder, (counts.get(p.folder) ?? 0) + 1));
    return [...counts];
  }, [pages]);
  const tags = useMemo(() => [...new Set([...pages.flatMap((p) => [...p.tags, ...p.categories]), ...(tag ? [tag] : [])])].sort((a, b) => a.localeCompare(b)), [pages, tag]);
  const drafts = useMemo(() => new Set(site.drafts.map((d) => d.path)), [site.drafts]);
  // Everything that matches, by status, so that the counts are about what you look for.
  const { found, states } = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const names = site.config.draftField.type === 'choice' ? [...new Set(pages.flatMap((p) => (p.draft ? [`is:${p.draft}`] : []))), 'none'] : ['published', 'draft', 'scheduled'];
    const states = new Map(['', ...names, 'changes'].map((s) => [s, { all: 0, found: [] as typeof pages }]));
    for (const p of pages) {
      const matches = (!folder || p.folder === folder) && (!tag || p.tags.includes(tag) || p.categories.includes(tag)) && words.every((w) => p.words.includes(w));
      const own = statusOf(p, site.config);
      for (const s of ['', ...(own ? [own] : []), ...(drafts.has(p.path) || unsaved.includes(p.path) ? ['changes'] : [])]) {
        const state = states.get(s)!;
        state.all++;
        if (matches) {
          state.found.push(p);
        }
      }
    }
    const time = (p: (typeof pages)[number]) => p.date?.getTime() ?? 0;
    const order = { title: () => 0, oldest: (a, b) => time(a) - time(b), date: (a, b) => time(b) - time(a) } as Record<string, (a: (typeof pages)[number], b: (typeof pages)[number]) => number>;
    const compare = order[sort] ?? order.date;
    return { states, found: [...(states.get(status) ?? states.get('')!).found].sort((a, b) => compare(a, b) || a.title.localeCompare(b.title)) };
  }, [pages, q, folder, tag, status, sort, drafts, unsaved, site.config]);
  const shown = pageOf(found, PER_PAGE[layout], query.page);

  const start = !q && !folder && !tag && !status && shown.page === 1;
  const goOn = useMemo(() => {
    const byPath = new Map(pages.map((p) => [p.path, p]));
    return [...new Set([...unsaved, ...recent, ...drafts])].flatMap((path) => byPath.get(path) ?? []).slice(0, RECENT);
  }, [pages, unsaved, recent, drafts]);

  // The first page again, because what was on this one is somewhere else now.
  const change = (next: ListQuery) => onQuery({ page: undefined, ...next });
  const badges = (p: (typeof pages)[number]) => (
    <>
      {unsaved.includes(p.path) && <span className="pill warn">Unsaved</span>}
      {drafts.has(p.path) && <span className="pill info">Unpublished changes</span>}
      {p.draft && <span className="pill">{p.draft}</span>}
      {statusOf(p, site.config) === 'scheduled' && <span className="pill">Scheduled</span>}
    </>
  );

  return (
    <main className="list">
      <div className="list-head">
        <h1>Content</h1>
        <input type="search" aria-label="Search content" placeholder="Search by title, tag or file name" value={q} onChange={(e) => change({ q: e.target.value })} />
        {site.canPush && <button className="button primary" onClick={() => setCreating(true)}><Plus size={16} /> New page</button>}
      </div>
      {!site.canPush && <p className="notice">You can read this repository but not change it.</p>}
      {site.config.notices.length > 0 && (
        <details className="notice">
          <summary>Some settings of this site only work in VS Code</summary>
          <ul>{site.config.notices.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
      {start && shown.pages > 1 && goOn.length > 0 && (
        <section className="go-on" aria-labelledby="go-on">
          <h2 id="go-on">Pick up where you left off</h2>
          <ul>
            {goOn.map((p) => (
              <li key={p.path}><button onClick={() => onOpen(p.path)}><span className="page-title">{p.title}</span><span className="row wrap">{badges(p)}<time>{p.day}</time></span></button></li>
            ))}
          </ul>
        </section>
      )}
      <div className="filters">
        <div className="tabs" role="group" aria-label="Status">
          {[...states].filter(([s, { all }]) => !s || all > 0 || s === status).map(([s, { found: { length } }]) => (
            <button key={s} aria-pressed={status === s} onClick={() => change({ status: s })}>{s ? statusName(s) : 'All'} <span className="muted">{length}</span></button>
          ))}
        </div>
        <span className="grow" />
        {folders.length > 1 && (
          <select aria-label="Folder" value={folder} onChange={(e) => change({ folder: e.target.value })}>
            <option value="">All folders</option>
            {folders.map(([f, count]) => <option key={f} value={f}>{f} ({count})</option>)}
          </select>
        )}
        {tags.length > 0 && (
          <select aria-label="Tag" value={tag} onChange={(e) => change({ tag: e.target.value })}>
            <option value="">Any tag</option>
            {tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <select aria-label="Sort" value={sort} onChange={(e) => change({ sort: e.target.value === 'date' ? '' : e.target.value })}>
          <option value="date">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="title">By title</option>
        </select>
        <div className="switcher" role="group" aria-label="Layout">
          {([['cards', LayoutGrid, 'Cards'], ['list', List, 'List']] as const).map(([id, Icon, label]) => (
            <button key={id} aria-pressed={layout === id} aria-label={label} title={label} onClick={() => (setLayout(id), store('layout', id), change({}))}><Icon size={16} /></button>
          ))}
        </div>
      </div>
      <ul className={layout === 'cards' ? 'pages cards' : 'pages rows'}>
        {shown.items.map((p) => {
          const url = layout === 'cards' ? imageUrl(site, p.image, p.path) : null;
          return (
            <li key={p.path}>
              <button onClick={() => onOpen(p.path)}>
                {layout === 'cards' && <span className="thumb">{url ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <FileText size={26} />}</span>}
                <span className="page-name">
                  <span className="page-title">{p.title}</span>
                  {badges(p)}
                </span>
                {layout === 'cards' ? p.description && <span className="page-text">{p.description}</span> : <span className="page-path">{p.path}</span>}
                <time>{p.day}</time>
              </button>
            </li>
          );
        })}
      </ul>
      <Pager of={shown} onPage={(page) => onQuery({ page: page > 1 ? String(page) : '' }, true)} />
      {found.length === 0 && (
        <p className="hint">{pages.length === 0 ? 'No Markdown files were found in the folders set in frontmatter.json.' : 'Nothing matches.'}</p>
      )}
      {creating && <NewPage site={site} paths={files.map((f) => f.path)} folder={folder} onClose={() => setCreating(false)} onCreate={onCreate} />}
    </main>
  );
}
