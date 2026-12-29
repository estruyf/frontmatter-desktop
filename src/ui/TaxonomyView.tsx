import { ListPlus, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { asList, contentTypeFor } from '../core/fields';
import { termFields } from '../core/terms';
import type { PageFile, Site } from '../core/types';
import { AddKind, AddTerms } from './AddTerms';
import { addTerms, saveTerms } from './api';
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
  /** Resolves when the site uses the new settings. */
  onSettings: (path: string, text: string) => Promise<void>;
  /** The settings have changes that are not saved: goes there. */
  toSettings?: () => void;
}

interface Change {
  kind: string;
  name: string;
  how: 'rename' | 'merge' | 'delete';
}

export function TaxonomyView({ site, pages, onTag, unsaved, onSaved, onReload, onSettings, toSettings }: Props) {
  const { config } = site;
  const canEdit = !!site.local && site.canPush;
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
      // An empty one is there to add to.
    ].filter((g) => canEdit || g.items.length > 0);
  }, [pages, site, config, canEdit]);
  const [kind, setKind] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<'terms' | 'kind' | null>(null);
  const [search, setSearch] = useState('');
  const [change, setChange] = useState<Change | null>(null);
  const [to, setTo] = useState('');
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  const group = groups.find((g) => g.kind === kind) ?? groups[0];
  const missing = group?.items.filter((i) => !i.known) ?? [];
  const only = onlyMissing && missing.length > 0;
  const shown = (only ? missing : group?.items ?? []).filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()));
  /** `Tags` → `tags`; a name someone chose stays as it is. */
  const called = group?.linked ? group.title.toLowerCase() : `to ${group?.title}`;
  const add = (names: string[], all = false) => {
    setError('');
    setSaid('');
    setAdding(true);
    void addTerms(site, group.kind, names).then(onReload).then(() => setSaid(all ? `${names.length} are in the list now.` : `“${names[0]}” is in the list now.`), (e: Error) => setError(e.message)).finally(() => setAdding(false));
  };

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
        {canEdit && group && <button className="button primary" onClick={() => setDialog('terms')}><Plus size={15} aria-hidden /> Add {called}</button>}
      </div>
      <p className="hint">Tags bring pages about the same thing together. Choose one to see its pages.{canEdit && ' A new name changes in every page that has it.'}</p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!group ? (
        <p className="hint">No tags or categories are used on this site.</p>
      ) : (
        <>
          <div className="tabs" role="group" aria-label="Kind">
            {groups.map((g) => <button key={g.kind} aria-pressed={g === group} onClick={() => (setKind(g.kind), setOnlyMissing(false), setSaid(''))}>{g.title} <span className="muted">{g.items.length}</span></button>)}
            {canEdit && <button className="add" disabled={!!toSettings} title={toSettings && 'Save or discard your changes under Site settings first'} onClick={() => setDialog('kind')}><Plus size={14} aria-hidden /> Your own kind</button>}
          </div>
          {missing.length > 0 && (
            <div className="row wrap terms-filter">
              <div className="tabs" role="group" aria-label="Show">
                <button aria-pressed={!only} onClick={() => setOnlyMissing(false)}>All</button>
                <button aria-pressed={only} title="Used in a page, but not in the site’s own list" onClick={() => setOnlyMissing(true)}>Not in the list <span className="muted">{missing.length}</span></button>
              </div>
              {canEdit && only && shown.length > 1 && <button className="button" disabled={adding} onClick={() => add(shown.map((i) => i.name), true)}><ListPlus size={15} aria-hidden /> {adding ? 'Adding…' : `Add ${shown.length === missing.length ? 'all' : 'these'} ${shown.length} to the list`}</button>}
            </div>
          )}
          {shown.length === 0 && <p className="hint">{search.trim() ? <>Nothing has “{search.trim()}” in its name.{canEdit && <> <button className="link" onClick={() => setDialog('terms')}>Add it</button></>}</> : 'Nothing here yet.'}</p>}
          <ul className="pages rows terms">
            {shown.map((i) => (
              <li key={i.name}>
                <button disabled={!group.linked || i.used === 0} onClick={() => onTag(i.name)}>
                  <span className="page-name"><span className="page-title">{i.name}</span>{!i.known && <span className="pill" title="Used in a page, but not in the site’s own list">Not in the list</span>}</span>
                  <span className="muted">{i.used === 0 ? 'Not used' : i.used === 1 ? '1 page' : `${i.used} pages`}</span>
                </button>
                {canEdit && (
                  <span className="item-buttons">
                    {!i.known && <button className="ghost" aria-label={`Add ${i.name} to the list`} title="Then it is offered while you write" disabled={adding} onClick={() => add([i.name])}>Add it</button>}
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
      {dialog === 'terms' && group && (
        <AddTerms
          site={site} kind={group.kind} title={called} known={group.items.filter((i) => i.known).map((i) => i.name)} start={shown.length === 0 ? search.trim() : ''} onClose={() => setDialog(null)}
          onAdded={async (names) => {
            await onReload();
            setSearch('');
            setOnlyMissing(false);
            setError('');
            setSaid(names.length === 1 ? `“${names[0]}” is in the list now.` : `${names.length} are in the list now.`);
          }}
        />
      )}
      {dialog === 'kind' && <AddKind site={site} onSettings={onSettings} onAdded={(id) => (setKind(id), setSearch(''), setOnlyMissing(false), setError(''), setSaid(`“${id}” is made.`))} onClose={() => setDialog(null)} />}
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
