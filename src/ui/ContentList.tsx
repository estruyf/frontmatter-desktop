import { CheckSquare, FileText, LayoutGrid, List, ListFilter, MoreHorizontal, Pin, Play, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cardWords, hasButton } from '../core/cards';
import { folderFor } from '../core/config';
import { createSlug } from '../core/create';
import { isDateOnly, parseDate, toInput } from '../core/dates';
import { asList, contentTypeFor, dateFieldOf, draftState } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { languagesOf } from '../core/languages';
import { pageOf, statusName, statusOf } from '../core/list';
import { translationsOf } from '../core/move';
import { basename, dirname } from '../core/paths';
import type { FileChange, PageFile, Site, SiteConfig } from '../core/types';
import { saveAll, searchText, smallUrl } from './api';
import type { PendingRun } from './App';
import { BulkEdit } from './BulkEdit';
import { Confirm } from './Confirm';
import { useHasCards } from './extensibility';
import { PageCard, PartOfCard } from './PageCard';
import { type Move, MovePage, PageMenu } from './PageActions';
import { pageCount, useLinksTo } from './LinkedFrom';
import { Pager } from './Pager';
import { SelectionBar, useSelection } from './Selection';
import { imageUrl, type Saved, store, stored } from './site';
import { Unshown } from './Unshown';

/** Cards are large, and each has a picture to load. */
const PER_PAGE = { cards: 24, list: 50 };
/** How many languages there is room for on a page in the list. */
const MOST = 4;

const cache = new WeakMap<PageFile, { config: SiteConfig; summary: ReturnType<typeof read> }>();
export function summarise(page: PageFile, site: Site) {
  let found = cache.get(page);
  if (found?.config !== site.config) {
    found = { config: site.config, summary: read(page, site) };
    cache.set(page, found);
  }
  return found!.summary;
}

/** What the extension hands a site's card script: the front matter, with these always set. */
export function cardData(p: ReturnType<typeof read>, site: Site): Record<string, unknown> {
  const { naming } = site.config;
  const file = `${site.local.folder}/${p.path}`;
  return {
    ...p.data,
    fmFilePath: file,
    fmRelFilePath: `/${p.path}`,
    fmFileName: basename(p.path),
    fmFolder: p.folder,
    fmContentType: p.type,
    fmTags: p.tags,
    fmCategories: p.categories,
    title: p.title,
    description: p.description,
    type: p.type,
    date: p.date ?? '',
    slug: p.data.slug || `${naming.slugPrefix}${createSlug(p.title, p.data, p.path, site.config, site.config.contentTypes.find((t) => t.name === p.type)?.slugTemplate)}${naming.slugSuffix}`,
  };
}

export type Summary = ReturnType<typeof read>;

function read(page: PageFile, site: Site) {
  const { data } = parseFile(page.head);
  const { config } = site;
  const type = contentTypeFor(data, page.path, config);
  const dateField = dateFieldOf(type);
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
  const card = cardWords({ title, description, tags, categories, data }, config.cards);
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
    folder: folder?.title ?? '',
    language: folder?.language ?? '',
    locale: folder?.locale ?? '',
    /** Not in the main language of the site. */
    translation: !!folder?.translation,
    others: translationsOf(page.path, config),
    tags,
    categories,
    /** What it is called in the list, where the site can have another field for that. */
    card,
    words: [title, description, card.title, card.description, page.path, ...tags, ...categories].join(' ').toLowerCase(),
  };
}

/** What a page has for a filter of the site. */
function valuesOf(p: Summary, name: string): string[] {
  const value = name === 'fmContentType' ? p.type : name === 'fmFolder' ? p.folder : p.data[name];
  return (Array.isArray(value) ? value : [value]).filter((v) => ['string', 'number', 'boolean'].includes(typeof v) && v !== '').map(String);
}

/** A piece of text with the words someone looked for marked in it. */
function Marked({ text, words }: { text: string; words: string[] }) {
  const parts = text.split(new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'));
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

/** What is shown of a list. It is part of the address, so that going back returns to it. */
export interface ListQuery {
  q?: string;
  folder?: string;
  /** The code of a language, or with `!` before it the pages that are not in it yet. */
  lang?: string;
  tag?: string;
  status?: string;
  sort?: string;
  page?: string;
  by?: string;
}

export type OnQuery = (change: ListQuery, step?: boolean) => void;

interface Props {
  site: Site;
  pages: PageFile[];
  query: ListQuery;
  onQuery: OnQuery;
  unsaved: string[];
  /** Pages the site does not show yet as they are here. */
  offline: ReadonlySet<string>;
  /** Whether there is a place where others can see the site. */
  online: boolean;
  onOpen: (path: string) => void;
  /** In a tab of its own. */
  onTab: (path: string) => void;
  onTranslate: (path: string, to: string) => void;
  onNew: () => void;
  canRun: boolean;
  onRun: (run: PendingRun) => void;
  onDeleted: (files: FileChange[]) => void;
  onSaved: Saved;
  /** Several pages were changed: what to say about it. */
  onChanged: (said: string) => void;
  onPins: (pins: string[]) => void;
  onMoved: (moves: Move[], changed?: string[]) => Promise<void>;
  /** The settings changed, and whether there are changes in them that wait to be saved. */
  onSettings: () => Promise<void>;
  settingsWait: boolean;
}

export function ContentList({ site, pages: files, query, onQuery, unsaved, offline, online, onOpen, onTab, onTranslate, onNew, canRun, onRun, onDeleted, onSaved, onChanged, onPins, onMoved, onSettings, settingsWait }: Props) {
  const { q = '', folder = '', lang = '', tag = '', status = '', sort = 'date', by = '' } = query;
  const { filters } = site.config;
  const [layout, setLayout] = useState<'cards' | 'list'>(() => stored('layout', 'cards'));
  const [editing, setEditing] = useState(false);
  const [filtering, setFiltering] = useState(false);
  /** The pages with the words in their text. */
  const [inText, setInText] = useState<{ q: string; found: Record<string, string> }>({ q: '', found: {} });
  /** The pages to delete, once that is confirmed. */
  const [deleting, setDeleting] = useState<Summary[] | null>(null);
  const [menu, setMenu] = useState<{ path: string; pin: boolean; button: HTMLElement } | null>(null);
  /** The menu was open when its button was pressed, which closes it. */
  const closes = useRef(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [moving, setMoving] = useState<{ page: Summary; how: 'rename' | 'title' | 'move' } | null>(null);

  const pages = useMemo(() => files.map((p) => summarise(p, site)), [files, site]);
  const languages = useMemo(() => languagesOf(site.config), [site.config]);
  const there = useMemo(() => new Set(files.map((p) => p.path)), [files]);
  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    pages.forEach((p) => counts.set(p.folder, (counts.get(p.folder) ?? 0) + 1));
    return [...counts];
  }, [pages]);
  const tags = useMemo(() => [...new Set([...pages.flatMap((p) => [...(filters.tags ? p.tags : []), ...(filters.categories ? p.categories : [])]), ...(tag ? [tag] : [])])].sort((a, b) => a.localeCompare(b)), [pages, tag, filters]);
  /** The site's own filters, with what there is to choose. */
  const own = useMemo(() => {
    const chosen = new URLSearchParams(by);
    return filters.own.map((f) => {
      const value = chosen.get(f.name) ?? '';
      return { ...f, value, options: [...new Set([...pages.flatMap((p) => valuesOf(p, f.name)), ...(value ? [value] : [])])].sort((a, b) => a.localeCompare(b)) };
    });
  }, [filters, pages, by]);
  const wanted = (q.trim().length > 1) ? q.trim() : '';
  useEffect(() => {
    if (!wanted) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => void searchText(site, wanted).then((found) => current && setInText({ q: wanted, found }), () => {}), 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [site, wanted]);
  const texts = wanted && inText.q === wanted ? inText.found : null;
  const words = useMemo(() => q.toLowerCase().split(/\s+/).filter(Boolean), [q]);
  /** The piece of text it was found by, when the words are not in what the list shows anyway. */
  const foundIn = (p: Summary) => (texts?.[p.path] && !words.every((w) => p.words.includes(w)) ? texts[p.path] : '');
  const main = languages[0]?.code;
  // Everything that matches, by status, so that the counts are about what you look for.
  const { found, states } = useMemo(() => {
    const names = site.config.draftField.type === 'choice' ? [...new Set(pages.flatMap((p) => (p.draft ? [`is:${p.draft}`] : []))), 'none'] : ['published', 'draft', 'scheduled'];
    const states = new Map(['', ...names, 'changes'].map((s) => [s, { all: 0, found: [] as typeof pages }]));
    const missing = lang.startsWith('!') ? lang.slice(1) : '';
    // One in the main language stands for its translations.
    const inLanguage = (p: Summary) => !lang || (missing ? p.others.some((o) => o.code === missing && !there.has(o.path)) && !(p.translation && p.others.some((o) => o.code === main && there.has(o.path))) : p.language === lang);
    for (const p of pages) {
      const matches = inLanguage(p) && (!folder || p.folder === folder) && (!tag || p.tags.includes(tag) || p.categories.includes(tag)) && own.every((f) => !f.value || valuesOf(p, f.name).includes(f.value)) && (words.every((w) => p.words.includes(w)) || (!!texts && p.path in texts));
      const status = statusOf(p, site.config);
      for (const s of ['', ...(status ? [status] : []), ...(unsaved.includes(p.path) || offline.has(p.path) ? ['changes'] : [])]) {
        const state = states.get(s)!;
        state.all++;
        if (matches) {
          state.found.push(p);
        }
      }
    }
    const time = (p: (typeof pages)[number]) => p.date?.getTime() ?? 0;
    const order = { title: () => 0, oldest: (a, b) => time(a) - time(b), date: (a, b) => time(b) - time(a) } as Record<string, (a: (typeof pages)[number], b: (typeof pages)[number]) => number>;
    // An order of the site's own, on any field of the front matter.
    const custom = site.config.sorting.find((o) => o.id === sort);
    if (custom) {
      const key = (p: (typeof pages)[number]) => {
        const v = p.data[custom.name];
        return custom.type === 'number' ? Number(v) || 0 : custom.type === 'date' ? (custom.name === 'date' && p.date ? p.date.getTime() : Date.parse(String(v ?? '')) || 0) : String(v ?? '').toLowerCase();
      };
      order[custom.id] = (a, b) => {
        const [x, y] = [key(a), key(b)];
        return (x < y ? -1 : x > y ? 1 : 0) * (custom.order === 'desc' ? -1 : 1);
      };
    }
    const compare = order[sort] ?? order.date;
    return { states, found: [...(states.get(status) ?? states.get('')!).found].sort((a, b) => compare(a, b) || a.title.localeCompare(b.title)) };
  }, [pages, words, texts, folder, lang, main, there, tag, own, status, sort, unsaved, offline, site.config]);
  const shown = pageOf(found, PER_PAGE[layout], query.page);

  const everything = useMemo(() => found.map((p) => p.path), [found]);
  const selection = useSelection(everything);
  const picked = found.filter((p) => selection.picked.has(p.path));
  const scripts = canRun ? site.config.scripts.filter((s) => s.type === 'content') : [];
  const canDelete = site.canPush;

  const start = !q && !folder && !lang && !tag && !by && !status && shown.page === 1;
  const pinned = useMemo(() => {
    const byPath = new Map(pages.map((p) => [p.path, p]));
    return (site.pins ?? []).flatMap((path) => byPath.get(path) ?? []);
  }, [pages, site.pins]);

  // The first page again, because what was on this one is somewhere else now.
  const change = (next: ListQuery) => onQuery({ page: undefined, ...next });
  /** The site's own filters, with another value for one of them. */
  const withOwn = (name: string, value: string) => {
    const next = new URLSearchParams(by);
    if (value) {
      next.set(name, value);
    } else {
      next.delete(name);
    }
    return next.toString();
  };
  const languageLabel = (code: string) => {
    const title = languages.find((l) => l.code === code.replace('!', ''))?.title ?? code.replace('!', '');
    return code.startsWith('!') ? `Not in ${title} yet` : `In ${title}`;
  };
  /** What makes the list shorter now, and how to undo it. */
  const active: Array<{ what: string; off: ListQuery }> = [
    ...(folder ? [{ what: folder, off: { folder: '' } }] : []),
    ...(tag ? [{ what: tag, off: { tag: '' } }] : []),
    ...own.filter((f) => f.value).map((f) => ({ what: `${f.title}: ${f.value}`, off: { by: withOwn(f.name, '') } })),
  ];
  const footers = useHasCards('Footer');
  const look = site.config.cards;
  /** The scripts with a button of their own on the card of a page. */
  const buttonsOf = (p: Summary) => scripts.filter((s) => !s.bulk && hasButton(look, s) && (!s.contentTypes?.length || s.contentTypes.includes(p.type)));
  /** `plain`: also what is said about every page. Without it, only what is still to do. */
  const badges = (p: (typeof pages)[number], plain = true) => {
    const status = statusOf(p, site.config);
    const [name, tone] = unsaved.includes(p.path) ? ['Unsaved', 'waiting']
      : offline.has(p.path) ? [status === 'draft' ? 'Draft, not online yet' : online ? 'Changed, not online yet' : 'Changed', 'waiting']
      : status === 'draft' || p.draft ? [p.draft === 'draft' ? 'Draft' : (p.draft ?? 'Draft'), '']
      : status === 'scheduled' ? ['Scheduled', 'planned']
      : [online ? 'Online' : 'Published', 'online'];
    return (plain || tone === 'waiting') && <span className={`state ${tone}`}><span className={`dot ${tone}`} aria-hidden />{name}</span>;
  };
  /** Which languages a page is in, and which it could be in. The one that is looked for is always there. */
  const spoken = (p: Summary) => {
    const others = p.others.map((o) => ({ ...o, there: there.has(o.path), wanted: lang === `!${o.code}` })).sort((a, b) => Number(b.wanted) - Number(a.wanted));
    return languages.length > 1 && (
      <div className="page-languages" role="group" aria-label={`Languages of ${p.title}`} style={roomForLanguages}>
        {p.language && <span className="language" title={p.locale}>{p.language}</span>}
        {others.slice(0, MOST - 1).map((o) => o.there
          ? <button key={o.code} className="language" title={`Open in ${o.locale}`} aria-label={`Open in ${o.locale}`} onClick={() => onOpen(o.path)}>{o.code}</button>
          : site.canPush && <button key={o.code} className={`language absent${o.wanted ? ' wanted' : ''}`} title={`Translate to ${o.locale}`} aria-label={`Translate to ${o.locale}`} onClick={() => onTranslate(p.path, o.path)}>+ {o.code}</button>)}
        {others.length >= MOST && <span className="muted" title="The others are in the menu of the page">+{others.length - MOST + 1}</span>}
      </div>
    );
  };
  // As wide in every row, so that the columns before it are in line.
  const roomForLanguages = { '--languages': `${[...languages].sort((a, b) => b.code.length - a.code.length).slice(0, MOST).reduce((n, l) => n + l.code.length * 0.5 + 2.2, languages.length > MOST ? 1.5 : 0)}rem` } as React.CSSProperties;
  /** The button for the menu of a page. A pinned page has two: `pin` is the one above the list. */
  const actions = (p: Summary, pin = false) => (
    <div className="page-actions">
      <button
        aria-label="Actions"
        aria-description={p.title}
        title="Actions"
        aria-haspopup="true"
        aria-expanded={menu?.path === p.path && menu.pin === pin}
        onPointerDown={() => (closes.current = menu?.path === p.path && menu.pin === pin)}
        onClick={(e) => {
          setMenu(closes.current ? null : { path: p.path, pin, button: e.currentTarget });
          closes.current = false;
        }}
      >
        <MoreHorizontal size={18} />
      </button>
    </div>
  );

  return (
    <main className="list">
      <div className="list-head">
        <h1>Pages</h1>
        <input type="search" aria-label="Search pages" placeholder="Search in titles, tags and text" value={q} onChange={(e) => change({ q: e.target.value })} />
      </div>
      {!site.canPush && <p className="notice">You can read this site but not change it.</p>}
      {site.config.notices.length > 0 && (
        <details className="notice">
          <summary>Some settings of this site don’t work here</summary>
          <ul>{site.config.notices.map((n) => <li key={n}>{n}</li>)}</ul>
        </details>
      )}
      <Unshown key={site.repo} site={site} waiting={settingsWait} onSettings={onSettings} />
      <div className="filters">
        <div className="tabs" role="group" aria-label="Status">
          {[...states].filter(([s, { all }]) => !s || all > 0 || s === status).map(([s, { found: { length } }]) => (
            <button key={s} aria-pressed={status === s} onClick={() => change({ status: s })}>{s === 'changes' ? 'Not online yet' : s ? statusName(s) : 'All'} <span className="muted">{length}</span></button>
          ))}
        </div>
        <span className="grow" />
        {(languages.length > 1 || lang) && (
          <select aria-label="Language" value={lang} onChange={(e) => change({ lang: e.target.value })}>
            <option value="">All languages</option>
            {languages.map((l) => <option key={l.code} value={l.code}>{languageLabel(l.code)}</option>)}
            <optgroup label="To translate">{languages.map((l) => <option key={l.code} value={`!${l.code}`}>{languageLabel(`!${l.code}`)}</option>)}</optgroup>
          </select>
        )}
        {(scripts.length > 0 || canDelete) && found.length > 0 && <button className="button" aria-pressed={selection.on} onClick={() => (selection.on ? selection.stop() : selection.start())}><CheckSquare size={16} /> Select</button>}
        <button className="button" aria-expanded={filtering} aria-controls="list-filters" onClick={() => setFiltering(!filtering)}><ListFilter size={16} /> Filter and sort{active.length > 0 && <span className="count">{active.length}</span>}</button>
        <div className="switcher" role="group" aria-label="Layout">
          {([['list', List, 'List'], ['cards', LayoutGrid, 'Cards']] as const).map(([id, Icon, label]) => (
            <button key={id} aria-pressed={layout === id} aria-label={label} title={label} onClick={() => (setLayout(id), store('layout', id), change({}))}><Icon size={16} /></button>
          ))}
        </div>
      </div>
      {filtering && (
        <div id="list-filters" className="sheet list-filters" role="group" aria-label="Filter and sort">
          {folders.length > 1 && (filters.folders || folder) && (
            <label className="field">Folder<select aria-label="Folder" value={folder} onChange={(e) => change({ folder: e.target.value })}>
              <option value="">All folders</option>
              {folders.map(([f, count]) => <option key={f} value={f}>{f} ({count})</option>)}
            </select></label>
          )}
          {tags.length > 0 && (
            <label className="field">Tag<select aria-label="Tag" value={tag} onChange={(e) => change({ tag: e.target.value })}>
              <option value="">Any tag</option>
              {tags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select></label>
          )}
          {own.filter((f) => f.options.length > 0).map((f) => (
            <label key={f.name} className="field">{f.title}<select aria-label={f.title} value={f.value} onChange={(e) => change({ by: withOwn(f.name, e.target.value) })}>
              <option value="">Any</option>
              {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select></label>
          ))}
          <label className="field">Order<select aria-label="Sort" value={sort} onChange={(e) => change({ sort: e.target.value === 'date' ? '' : e.target.value })}>
            <option value="date">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">By title</option>
            {site.config.sorting.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select></label>
        </div>
      )}
      {active.length > 0 && (
        <div className="row wrap" role="group" aria-label="What is filtered">
          {active.map((a) => <button key={a.what} className="tag" aria-label={`Show all again, not only ${a.what}`} onClick={() => change(a.off)}>{a.what} <X size={13} aria-hidden /></button>)}
        </div>
      )}
      {start && pinned.length > 0 && (
        <section className="go-on pinned" aria-labelledby="pinned">
          <h2 id="pinned"><Pin size={15} aria-hidden /> Pinned</h2>
          <ul>
            {pinned.map((p) => {
              const url = imageUrl(site, p.image, p.path);
              return (
                <li key={p.path}>
                  <button onClick={() => onOpen(p.path)}>
                    <span className="pin-image">{url ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <FileText size={20} />}</span>
                    <span className="page-title">{p.title}</span>
                    <span className="row wrap"><time>{p.day}</time></span>
                  </button>
                  {!selection.on && actions(p, true)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {/* A site's own scripts can draw parts of a card, as in VS Code. In the list there is only room for the footer. */}
      <ul className={layout === 'cards' ? 'pages cards' : `pages rows ${footers ? 'with-footer' : ''}`}>
        {shown.items.map((p) => {
          const url = imageUrl(site, p.image, p.path);
          const press = { 'aria-pressed': selection.on ? selection.picked.has(p.path) : undefined, onClick: (e: React.MouseEvent) => (selection.on ? selection.toggle(p.path, shown.items.map((x) => x.path), e.shiftKey) : onOpen(p.path)) };
          const text = foundIn(p) ? <span className="page-text"><Marked text={foundIn(p)} words={words} /></span> : null;
          return (
            <li key={p.path} className={selection.picked.has(p.path) ? 'picked' : undefined}>
              {layout === 'cards' ? (
                <button {...press}>
                  {selection.on && <span className="pick" aria-hidden />}
                  <PageCard site={site} page={p} look={look} text={text} state={badges(p, look.state)} />
                </button>
              ) : (
                <button {...press}>
                  {selection.on && <span className="pick" aria-hidden />}
                  <span className="row-image">{url ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <FileText size={18} />}</span>
                  <span className="page-name"><span className="page-title">{p.card.title || p.title}</span>{text ?? (p.card.description ? <span className="row-text">{p.card.description}</span> : <span className="row-text">{p.path}</span>)}</span>
                  {badges(p)}
                  <time>{p.date ? p.date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date'}</time>
                </button>
              )}
              {(layout === 'cards' || footers) && <PartOfCard part="Footer" site={site} page={p} />}
              {layout === 'cards' && !selection.on && buttonsOf(p).length > 0 && (
                <div className="card-scripts" role="group" aria-label={`Scripts for ${p.title}`}>
                  {buttonsOf(p).map((s) => <button key={s.id ?? s.title} className="button" onClick={() => onRun({ script: s, targets: [{ path: p.path, data: p.data }] })}><Play size={13} aria-hidden /> {s.title}</button>)}
                </div>
              )}
              {!selection.on && spoken(p)}
              {!selection.on && actions(p)}
            </li>
          );
        })}
      </ul>
      <Pager of={shown} onPage={(page) => onQuery({ page: page > 1 ? String(page) : '' }, true)} />
      {found.length === 0 && (pages.length > 0 ? <p className="hint">Nothing matches.</p> : (
        <div className="empty-list">
          <h2>There are no pages yet</h2>
          <p className="hint">Make the first one, or check under Site settings → Folders where Front Matter looks for them: {site.config.folders.map((f) => f.path).join(', ') || 'no folder is set'}.</p>
          {site.canPush && <button className="button primary" onClick={onNew}><Plus size={16} /> Write the first page</button>}
        </div>
      ))}
      <SelectionBar
        selection={selection}
        all={everything}
        what={['page', 'pages']}
        scripts={scripts}
        refuse={(s) => (s.contentTypes?.length && picked.some((p) => !s.contentTypes!.includes(p.type)) ? `Only for: ${s.contentTypes.join(', ')}` : '')}
        onRun={(script) => onRun({ script, targets: picked.map((p) => ({ path: p.path, data: p.data })) })}
        onEdit={canDelete ? () => setEditing(true) : undefined}
        onDelete={canDelete ? () => setDeleting(picked) : undefined}
      />
      {editing && <BulkEdit site={site} pages={picked} unsaved={unsaved} known={{ tags: [...new Set([...site.config.tags, ...pages.flatMap((p) => p.tags)])], categories: [...new Set([...site.config.categories, ...pages.flatMap((p) => p.categories)])] }} onSaved={onSaved} onDone={(said) => (selection.stop(), onChanged(said))} onClose={() => setEditing(false)} />}
      {menu && pages.some((p) => p.path === menu.path) && (
        <PageMenu
          key={`${menu.path} ${menu.pin}`}
          site={site}
          page={pages.find((p) => p.path === menu.path)!}
          pages={pages}
          unsaved={unsaved}
          button={menu.button}
          scripts={scripts}
          onClose={closeMenu}
          onOpen={onOpen}
          onTab={onTab}
          onTranslate={onTranslate}
          onRun={onRun}
          onPins={onPins}
          onMove={(page, how) => setMoving({ page, how })}
          onDelete={canDelete ? (page) => setDeleting([page]) : undefined}
        />
      )}
      {moving && <MovePage site={site} page={moving.page} how={moving.how} pages={pages} unsaved={unsaved} onClose={() => setMoving(null)} onMoved={onMoved} />}
      {deleting && (
        <Confirm
          title={deleting.length === 1 ? `Delete “${deleting[0].title}”?` : `Delete ${deleting.length} pages?`}
          action="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const shas = new Map(files.map((f) => [f.path, f.sha]));
            const gone = deleting.filter((p) => shas.get(p.path)).map((p): FileChange => ({ path: p.path, baseSha: shas.get(p.path)!, remove: true }));
            if (gone.length > 0) {
              await saveAll(site, gone, onDeleted);
            }
            selection.stop();
            onDeleted(deleting.filter((p) => !gone.some((g) => g.path === p.path)).map((p) => ({ path: p.path, baseSha: null, remove: true })));
          }}
        >
          <ul className="changed">{deleting.slice(0, 8).map((p) => <li key={p.path}>{p.title} <code>{p.path}</code></li>)}{deleting.length > 8 && <li>and {deleting.length - 8} more</li>}</ul>
          <StillLinked site={site} paths={deleting.map((p) => p.path)} />
          <p>The files are removed from the folder. Pages you never published can’t be brought back.</p>
        </Confirm>
      )}
    </main>
  );
}

/** Links to what goes away would lead nowhere. */
function StillLinked({ site, paths }: { site: Site; paths: string[] }) {
  const linking = useLinksTo(site, paths);
  return linking && linking.length > 0 ? <p className="notice">{pageCount(linking.length)} {linking.length === 1 ? 'links' : 'link'} to {paths.length === 1 ? 'it' : 'them'}: {linking.slice(0, 3).map((l) => l.path).join(', ')}{linking.length > 3 ? ` and ${linking.length - 3} more` : ''}. {linking.length === 1 ? 'That link stops' : 'Those links stop'} working.</p> : null;
}
