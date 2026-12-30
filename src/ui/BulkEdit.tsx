import { useMemo, useState } from 'react';
import type { PageEdit } from '../core/terms';
import type { Site } from '../core/types';
import { Confirm } from './Confirm';
import type { Summary } from './ContentList';
import { changePages } from './publish';
import type { Saved } from './site';

interface Props {
  site: Site;
  pages: Summary[];
  /** Pages with edits of their own that are not saved. */
  unsaved: string[];
  known: { tags: string[]; categories: string[] };
  onSaved: Saved;
  onDone: (said: string) => void;
  onClose: () => void;
}

const count = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** Change the tags or the draft status of several pages at once. */
export function BulkEdit({ site, pages, unsaved, known, onSaved, onDone, onClose }: Props) {
  const [add, setAdd] = useState({ tags: '', categories: '' });
  const [remove, setRemove] = useState({ tags: '', categories: '' });
  const [draft, setDraft] = useState('');
  const { draftField } = site.config;
  const ready = pages.filter((p) => !unsaved.includes(p.path) && p.published);
  const used = useMemo(() => ({ tags: [...new Set(pages.flatMap((p) => p.tags))].sort(), categories: [...new Set(pages.flatMap((p) => p.categories))].sort() }), [pages]);
  const nothing = !draft && !Object.values(add).some((v) => v.trim()) && !Object.values(remove).some(Boolean);
  return (
    <Confirm
      title={`Edit ${count(pages.length)}`}
      action="Save"
      onClose={onClose}
      onConfirm={async () => {
        if (nothing) {
          throw new Error('Choose what to change first.');
        }
        const list = (from: typeof add) => (['tags', 'categories'] as const).flatMap((kind) => from[kind].split(',').map((name) => name.trim()).filter(Boolean).map((name) => ({ kind, name })));
        const edit: PageEdit = {
          add: list(add),
          // One name, which can have a comma in it.
          remove: (['tags', 'categories'] as const).flatMap((kind) => (remove[kind] ? [{ kind, name: remove[kind] }] : [])),
          ...(draft && { draft: draftField.type === 'choice' ? draft : draft === 'draft' }),
        };
        const { changed, failed } = await changePages(site, ready.map((p) => p.path), edit, 'Edit pages', onSaved);
        onDone(`${changed === 0 ? 'Nothing had to change.' : `Changed ${count(changed)}.`}${failed.length > 0 ? ` Not changed: ${failed.map((f) => `${f.path} (${f.why})`).join('; ')}` : ''}`);
      }}
    >
      {ready.length < pages.length && <div className="notice" role="note">{count(pages.length - ready.length)} with changes you did not save yet {pages.length - ready.length === 1 ? 'is' : 'are'} left out.</div>}
      {(['tags', 'categories'] as const).filter((kind) => kind === 'tags' || known.categories.length > 0).map((kind) => (
        <div className="pair" key={kind}>
          <label className="field">
            Add {kind}
            <input list={`bulk-${kind}`} placeholder="Separate them with a comma" value={add[kind]} onChange={(e) => setAdd({ ...add, [kind]: e.target.value })} />
            <datalist id={`bulk-${kind}`}>{known[kind].map((t) => <option key={t} value={t} />)}</datalist>
          </label>
          <label className="field">
            Remove {kind === 'tags' ? 'a tag' : 'a category'}
            <select value={remove[kind]} disabled={used[kind].length === 0} onChange={(e) => setRemove({ ...remove, [kind]: e.target.value })}>
              <option value="">{used[kind].length === 0 ? 'They have none' : 'None'}</option>
              {used[kind].map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        </div>
      ))}
      <label className="field">
        Status
        <select value={draft} onChange={(e) => setDraft(e.target.value)}>
          <option value="">Leave as it is</option>
          {draftField.type === 'choice' ? (draftField.choices ?? []).map((c) => <option key={c}>{c}</option>) : <><option value="draft">Draft</option><option value="published">Not a draft</option></>}
        </select>
      </label>
    </Confirm>
  );
}
