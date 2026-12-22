import { FileText, LayoutGrid, List, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { folderFor } from '../core/config';
import { isDateOnly, parseDate, toInput } from '../core/dates';
import { asList, contentTypeFor, draftState } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { basename, dirname } from '../core/paths';
import type { PageFile, Site } from '../core/types';
import { NewPage } from './NewPage';
import { imageUrl, store, stored } from './site';

const STEP = 60;

const cache = new WeakMap<PageFile, ReturnType<typeof read>>();
export function summarise(page: PageFile, site: Site) {
  let found = cache.get(page);
  if (!found) {
    found = read(page, site);
    cache.set(page, found);
  }
  return found;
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
  return {
    path: page.path,
    data,
    type: type.name,
    title: String(data[config.seo.titleField] || data.title || name),
    description: typeof data[config.seo.descriptionField] === 'string' ? String(data[config.seo.descriptionField]) : '',
    image: image ? data[image.name] : undefined,
    date,
    day: date ? toInput(date, true, isDateOnly(value) ? config.timezone : options.timezone) : '',
    draft: draftState(data, config),
    folder: folder ? `${folder.title}${folder.locale ? ` (${folder.locale})` : ''}` : '',
    tags: collect(namesOf('tags'), 'tags'),
    categories: collect(namesOf('categories'), 'categories'),
  };
}

interface Props {
  site: Site;
  pages: PageFile[];
  tag?: string;
  unsaved: string[];
  onOpen: (path: string) => void;
  onCreate: (path: string, text: string) => void;
}

export function ContentList({ site, pages: files, tag: startTag, unsaved, onOpen, onCreate }: Props) {
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState('');
  const [tag, setTag] = useState(startTag ?? '');
  const [state, setState] = useState('');
  const [sort, setSort] = useState<'date' | 'title'>('date');
  const [layout, setLayout] = useState<'cards' | 'list'>(() => stored('layout', 'cards'));
  const [limit, setLimit] = useState(STEP);
  const [creating, setCreating] = useState(false);

  const pages = useMemo(() => files.map((p) => summarise(p, site)), [files, site]);
  const folders = useMemo(() => [...new Set(pages.map((p) => p.folder))], [pages]);
  const tags = useMemo(() => [...new Set([...pages.flatMap((p) => [...p.tags, ...p.categories]), ...(startTag ? [startTag] : [])])].sort((a, b) => a.localeCompare(b)), [pages, startTag]);
  const waiting = useMemo(() => new Set(site.drafts.map((d) => d.path)), [site.drafts]);
  const states = useMemo(() => [...new Set(pages.map((p) => p.draft).filter((d): d is string => !!d))], [pages]);
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return pages
      .filter((p) => !folder || p.folder === folder)
      .filter((p) => !tag || p.tags.includes(tag) || p.categories.includes(tag))
      .filter((p) => !state || (state === '*' ? waiting.has(p.path) : state === '-' ? !p.draft : p.draft === state))
      .filter((p) => {
        const text = `${p.title} ${p.path} ${p.tags.join(' ')}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => (sort === 'date' ? (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) : 0) || a.title.localeCompare(b.title));
  }, [pages, search, folder, tag, state, sort, waiting]);
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setLimit(STEP);
  };
  const badges = (p: (typeof pages)[number]) => (
    <>
      {unsaved.includes(p.path) && <span className="pill warn">Unsaved</span>}
      {waiting.has(p.path) && <span className="pill info">Unpublished changes</span>}
      {p.draft && <span className="pill">{p.draft}</span>}
    </>
  );

  return (
    <main className="list">
      <div className="list-head">
        <h1>Content</h1>
        <input type="search" aria-label="Search content" placeholder="Search by title, tag or file name" value={search} onChange={(e) => change(setSearch)(e.target.value)} />
        {site.canPush && <button className="button primary" onClick={() => setCreating(true)}><Plus size={16} /> New page</button>}
      </div>
      <div className="filters">
        {folders.length > 1 && (
          <div className="tabs" role="group" aria-label="Folder">
            {['', ...folders].map((f) => (
              <button key={f} aria-pressed={folder === f} onClick={() => change(setFolder)(f)}>
                {f || 'Everything'} <span className="muted">{f ? pages.filter((p) => p.folder === f).length : pages.length}</span>
              </button>
            ))}
          </div>
        )}
        <span className="grow" />
        {(states.length > 0 || waiting.size > 0) && (
          <select aria-label="Status" value={state} onChange={(e) => change(setState)(e.target.value)}>
            <option value="">Any status</option>
            <option value="-">{site.config.draftField.type === 'choice' ? 'No status' : 'Published'}</option>
            {waiting.size > 0 && <option value="*">Unpublished changes</option>}
            {states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {tags.length > 0 && (
          <select aria-label="Tag" value={tag} onChange={(e) => change(setTag)(e.target.value)}>
            <option value="">Any tag</option>
            {tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="date">Newest first</option>
          <option value="title">By title</option>
        </select>
        <div className="switcher" role="group" aria-label="Layout">
          {([['cards', LayoutGrid, 'Cards'], ['list', List, 'List']] as const).map(([id, Icon, label]) => (
            <button key={id} aria-pressed={layout === id} aria-label={label} title={label} onClick={() => (setLayout(id), store('layout', id))}><Icon size={16} /></button>
          ))}
        </div>
      </div>
      {!site.canPush && <p className="notice">You can read this repository but not change it.</p>}
      {site.config.notices.length > 0 && (
        <details className="notice">
          <summary>Some settings of this site only work in VS Code</summary>
          <ul>{site.config.notices.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
      <ul className={layout === 'cards' ? 'pages cards' : 'pages rows'}>
        {shown.slice(0, limit).map((p) => {
          const url = layout === 'cards' ? imageUrl(site, p.image, p.path) : null;
          return (
            <li key={p.path}>
              <button onClick={() => onOpen(p.path)}>
                {layout === 'cards' && <span className="thumb">{url ? <img src={url} alt="" loading="lazy" /> : <FileText size={26} />}</span>}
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
      {shown.length > limit && <button className="button" onClick={() => setLimit((n) => n + STEP)}>Show more ({shown.length - limit})</button>}
      {shown.length === 0 && (
        <p className="hint">{pages.length === 0 ? 'No Markdown files were found in the folders set in frontmatter.json.' : 'Nothing matches.'}</p>
      )}
      {creating && <NewPage site={site} paths={files.map((f) => f.path)} folder={folder} onClose={() => setCreating(false)} onCreate={onCreate} />}
    </main>
  );
}
