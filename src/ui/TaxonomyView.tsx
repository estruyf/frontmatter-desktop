import { useMemo, useState } from 'react';
import { asList } from '../core/fields';
import type { PageFile, Site } from '../core/types';
import { summarise } from './ContentList';

interface Props {
  site: Site;
  pages: PageFile[];
  onTag: (tag: string) => void;
}

export function TaxonomyView({ site, pages, onTag }: Props) {
  const { config } = site;
  const groups = useMemo(() => {
    const read = pages.map((p) => summarise(p, site));
    const count = (known: string[], of: (p: (typeof read)[number]) => string[]) => {
      const counts = new Map(known.map((k) => [k, 0]));
      read.flatMap(of).forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
      return [...counts].map(([name, used]) => ({ name, used, known: known.includes(name) })).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
    };
    return [
      { title: 'Tags', items: count(config.tags, (p) => p.tags), linked: true },
      { title: 'Categories', items: count(config.categories, (p) => p.categories), linked: true },
      ...config.customTaxonomy.map((t) => {
        const names = config.contentTypes.flatMap((c) => c.fields ?? []).filter((f) => f.type === 'taxonomy' && f.taxonomyId === t.id).map((f) => f.name);
        return { title: t.id, items: count(t.options ?? [], (p) => [...new Set(names)].flatMap((n) => asList(p.data[n]))), linked: false };
      }),
    ].filter((g) => g.items.length > 0);
  }, [pages, site, config]);
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const group = groups.find((g) => g.title === title) ?? groups[0];

  return (
    <main className="list">
      <div className="list-head">
        <h1>Taxonomy</h1>
        <input type="search" aria-label="Search tags" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!group ? (
        <p className="hint">No tags or categories are used on this site.</p>
      ) : (
        <>
          <div className="tabs" role="group" aria-label="Kind">
            {groups.map((g) => <button key={g.title} aria-pressed={g === group} onClick={() => setTitle(g.title)}>{g.title} <span className="muted">{g.items.length}</span></button>)}
          </div>
          <ul className="pages rows terms">
            {group.items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase())).map((i) => (
              <li key={i.name}>
                <button disabled={!group.linked || i.used === 0} onClick={() => onTag(i.name)}>
                  <span className="page-name"><span className="page-title">{i.name}</span>{!i.known && <span className="pill" title="Used in a page, but not in the site’s own list">Not in the list</span>}</span>
                  <span className="muted">{i.used === 0 ? 'Not used' : i.used === 1 ? '1 page' : `${i.used} pages`}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
