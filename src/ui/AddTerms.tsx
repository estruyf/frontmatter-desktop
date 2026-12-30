// The two dialogs that add to the Tags screen: names in a list, and a list of one's own.

import { useEffect, useState } from 'react';
import { sourcesOf } from '../core/dataForm';
import { addTaxonomy, namesOf, problemOfTaxonomy, typesFor } from '../core/taxonomyForm';
import type { SettingsInfo, Site } from '../core/types';
import { addTerms, type ApiError, getSettings, saveSettings } from './api';
import { Confirm } from './Confirm';

interface TermsProps {
  site: Site;
  kind: string;
  /** What it is called: `tags`, or the name of a list of one's own. */
  title: string;
  /** What is in the list already. */
  known: string[];
  start: string;
  onAdded: (names: string[]) => Promise<void>;
  onClose: () => void;
}

export function AddTerms({ site, kind, title, known, start, onAdded, onClose }: TermsProps) {
  const [typed, setTyped] = useState(start);
  const names = namesOf(typed);
  const there = names.filter((n) => known.includes(n));
  const added = names.filter((n) => !known.includes(n));
  return (
    <Confirm
      title={`Add ${title}`} action={added.length > 1 ? `Add ${added.length}` : 'Add'} onClose={onClose}
      onConfirm={async () => {
        if (added.length === 0) {
          throw new Error(there.length > 0 ? 'These are in the list already.' : 'Type a name first.');
        }
        await addTerms(site, kind, added);
        await onAdded(added);
      }}
    >
      <label className="field">Names<textarea rows={4} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus /></label>
      <p className="hint">One on each line, or with commas between them. They are offered while you write.</p>
      {there.length > 0 && <p className="hint">In the list already: {there.join(', ')}.</p>}
    </Confirm>
  );
}

interface KindProps {
  site: Site;
  onSettings: (path: string, text: string) => Promise<void>;
  onAdded: (kind: string) => void;
  onClose: () => void;
}

export function AddKind({ site, onSettings, onAdded, onClose }: KindProps) {
  const [title, setTitle] = useState('');
  const [typed, setTyped] = useState('');
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [error, setError] = useState('');
  /** The page types that don't get it. */
  const [without, setWithout] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    getSettings(site).then((i) => current && setInfo(i), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const types = info ? typesFor(sourcesOf(info), title) : [];
  return (
    <Confirm
      title="Add your own kind" action="Add" onClose={onClose}
      onConfirm={async () => {
        const problem = problemOfTaxonomy(title, site.config.customTaxonomy.map((t) => t.id));
        if (problem) {
          throw new Error(problem);
        }
        // Read again, so that a change someone made in the meantime is not undone.
        const now = await getSettings(site);
        const sources = sourcesOf(now);
        const chosen = typesFor(sources, title).filter((t) => !t.taken && !without.includes(t.name)).map((t) => t.name);
        try {
          for (const { path, text } of addTaxonomy(sources, title, namesOf(typed), chosen)) {
            await saveSettings(site, { path, sha: path === now.path ? now.sha : now.others!.find((o) => o.path === path)!.sha }, text, `Add ${title.trim()}`);
            await onSettings(path, text);
          }
        } catch (e) {
          throw (e as ApiError).status === 409 ? new Error('Someone changed the settings at the same time. Try it again.') : e;
        }
        onAdded(title.trim());
      }}
    >
      <p>For when tags and categories are not enough, such as the series a page belongs to, or its author.</p>
      <label className="field">Name<input value={title} placeholder="Such as Series" onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <label className="field">What there is to choose from<textarea rows={4} value={typed} placeholder="One on each line. You can also add these later." onChange={(e) => setTyped(e.target.value)} /></label>
      {error && <p className="notice bad">{error}</p>}
      {types.length > 0 && (
        <fieldset className="plain stack tight">
          <legend className="label">Which pages have it?</legend>
          {types.map((t) => (
            <label key={t.name} className="row">
              <input type="checkbox" checked={!t.taken && !without.includes(t.name)} disabled={t.taken} onChange={(e) => setWithout((w) => (e.target.checked ? w.filter((n) => n !== t.name) : [...w, t.name]))} />
              <span>{t.name}{t.taken && <span className="hint"> has a field with this name already</span>}</span>
            </label>
          ))}
        </fieldset>
      )}
      {info && types.length === 0 && <p className="hint">This site has no page types of its own yet. Make one under Site settings, and give it a field of the type “Other taxonomy”.</p>}
    </Confirm>
  );
}
