import { useMemo, useState } from 'react';
import { asList, contentTypeFor } from '../core/fields';
import { termFields } from '../core/terms';
import type { PageFile, Site } from '../core/types';
import { saveTerms } from './api';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';
import { changePages } from './publish';
import type { Saved } from './site';

interface Props {
  site: Site;
  pages: PageFile[];
  onTag: (tag: string) => void;
  /** Pages with edits that are not saved. */
  unsaved: string[];
  onSaved: Saved;
  onReload: () => Promise<void>;
}

interface Change {
  kind: string;
  name: string;
  how: 'rename' | 'merge' | 'delete';
}

export function TaxonomyView({ site, pages, onTag, unsaved, onSaved, onReload }: Props) {
  const { config } = site;
  const groups = useMemo(() => {
    const read = pages.map((p) => summarise(p, site));
    const count = (known: string[], of: (p: (typeof read)[number]) => string[]) => {
      const counts = new Map(known.map((k) => [k, 0]));
      read.flatMap(of).forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
      return [...counts].map(([name, used]) => ({ name, used, known: known.includes(name) })).sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
    };
    return [
      { title: 'Tags', kind: 'tags', items: count(config.tags, (p) => p.tags), linked: true },
      { title: 'Categories', kind: 'categories', items: count(config.categories, (p) => p.categories), linked: true },
      ...config.customTaxonomy.map((t) => {
        const names = config.contentTypes.flatMap((c) => c.fields ?? []).filter((f) => f.type === 'taxonomy' && f.taxonomyId === t.id).map((f) => f.name);
        return { title: t.id, kind: t.id, items: count(t.options ?? [], (p) => [...new Set(names)].flatMap((n) => asList(p.data[n]))), linked: false };
      }),
    ].filter((g) => g.items.length > 0);
  }, [pages, site, config]);
  const [title, setTitle] = useState('');
  const [search, setSearch] = useState('');
  const [change, setChange] = useState<Change | null>(null);
  const [to, setTo] = useState('');
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const canEdit = !!site.local && site.canPush;
  const group = groups.find((g) => g.title === title) ?? groups[0];

  /** The saved pages that have it. */
  const having = useMemo(() => (change ? site.pages.filter((p) => {
    const { data } = summarise(p, site);
    return termFields(change.kind, contentTypeFor(data, p.path, config)).some((f) => asList(data[f]).includes(change.name));
  }).map((p) => p.path) : []), [change, site, config]);
  const inEdit = having.filter((p) => unsaved.includes(p));
  const target = to.trim();
  const merges = change && change.how !== 'delete' && target !== change.name && group?.items.some((i) => i.name === target);
  const files = `${having.length} ${having.length === 1 ? 'page' : 'pages'}`;

  return (
    <main className="list">
      <div className="list-head">
        <h1>Tags</h1>
        <span role="status" className="saved">{said}</span>
        <input type="search" aria-label="Search tags" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <p className="hint">Tags bring pages about the same thing together. Choose one to see its pages.{canEdit && ' A new name changes in every page that has it.'}</p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!group ? (
        <p className="hint">No tags or categories are used on this site.</p>
      ) : (
        <>
          <div className="tabs" role="group" aria-label="Kind">
            {groups.map((g) => <button key={g.title} aria-pressed={g === group} onClick={() => (setTitle(g.title), setSaid(''))}>{g.title} <span className="muted">{g.items.length}</span></button>)}
          </div>
          <ul className="pages rows terms">
            {group.items.filter((i) => i.name.toLowerCase().includes(search.toLowerCase())).map((i) => (
              <li key={i.name}>
                <button disabled={!group.linked || i.used === 0} onClick={() => onTag(i.name)}>
                  <span className="page-name"><span className="page-title">{i.name}</span>{!i.known && <span className="pill" title="Used in a page, but not in the site’s own list">Not in the list</span>}</span>
                  <span className="muted">{i.used === 0 ? 'Not used' : i.used === 1 ? '1 page' : `${i.used} pages`}</span>
                </button>
                {canEdit && (
                  <span className="item-buttons">
                    {!i.known && <button className="ghost" aria-label={`Add ${i.name} to the list`} title="Then it is offered while you write" onClick={() => {
                      setError('');
                      void saveTerms(site, group.kind, [], i.name).then(onReload).then(() => setSaid(`“${i.name}” is in the list now.`), (e: Error) => setError(e.message));
                    }}>Add it</button>}
                    <button className="ghost" aria-label={`Rename ${i.name}`} onClick={() => (setTo(i.name), setChange({ kind: group.kind, name: i.name, how: 'rename' }))}>Rename</button>
                    <button className="ghost" aria-label={`Merge ${i.name}`} title="Make it one with another" disabled={group.items.length < 2} onClick={() => (setTo(''), setChange({ kind: group.kind, name: i.name, how: 'merge' }))}>Merge</button>
                    <button className="ghost" aria-label={`Delete ${i.name}`} onClick={() => setChange({ kind: group.kind, name: i.name, how: 'delete' })}>Delete</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {change && group && (
        <Confirm
          title={{ rename: `Rename “${change.name}”`, merge: `Merge “${change.name}” with another one`, delete: `Delete “${change.name}”?` }[change.how]}
          action={change.how === 'delete' ? 'Delete' : merges || change.how === 'merge' ? 'Merge' : 'Rename'}
          onClose={() => setChange(null)}
          onConfirm={async () => {
            const next = change.how === 'delete' ? null : target;
            if (next === '' || next === change.name) {
              throw new Error(change.how === 'merge' ? 'Choose one first.' : 'Give it another name.');
            }
            if (next?.includes(',')) {
              throw new Error('A name can’t have a comma in it.');
            }
            if (inEdit.length > 0) {
              throw new Error(`Save your changes first in: ${inEdit.join(', ')}.`);
            }
            setSaid('');
            setError('');
            // The pages first: when that fails, the list still has the name they use.
            const { changed, failed } = await changePages(site, having, { swap: { kind: change.kind, from: [change.name], to: next } }, next ? `Rename “${change.name}” to “${next}”` : `Remove “${change.name}”`, onSaved);
            await saveTerms(site, change.kind, [change.name], next);
            await onReload();
            const count = `${changed} ${changed === 1 ? 'page' : 'pages'}`;
            setSaid(next === null ? `Deleted, also from ${count}.` : `It is now “${next}”, also in ${count}.`);
            if (failed.length > 0) {
              setError(`These pages still have “${change.name}”: ${failed.map((f) => `${f.path} (${f.why})`).join('; ')}`);
            }
          }}
        >
          {change.how !== 'delete' ? (
            <>
              {change.how === 'merge' ? <label className="field">Which one stays?<select value={to} onChange={(e) => setTo(e.target.value)} autoFocus><option value="">Choose…</option>{group.items.filter((i) => i.name !== change.name).map((i) => <option key={i.name}>{i.name}</option>)}</select></label> : <>
              <label className="field">New name<input value={to} list="terms" onChange={(e) => setTo(e.target.value)} autoFocus /></label>
              <datalist id="terms">{group.items.filter((i) => i.name !== change.name).map((i) => <option key={i.name} value={i.name} />)}</datalist>
              </>}
              <p>{merges ? `“${target}” exists already, so the two become one. This can’t be split again. ` : ''}{having.length > 0 ? `This changes ${files}.` : 'No page has it, so only the list changes.'}</p>
            </>
          ) : <p>{having.length > 0 ? `It is taken out of ${files}, and out of the list. The pages themselves stay.` : 'No page has it, so only the list changes.'}</p>}
        </Confirm>
      )}
    </main>
  );
}
