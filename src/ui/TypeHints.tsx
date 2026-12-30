// How a page and its page type differ: fields the page doesn't have, and fields only the page has.

import { useMemo, useState } from 'react';
import { sourcesOf } from '../core/dataForm';
import type { Fit } from '../core/fits';
import { contentTypeFor } from '../core/fields';
import { fieldsFromPages, titleFor } from '../core/infer';
import { addToType } from '../core/typeFields';
import type { FrontMatterData, Site } from '../core/types';
import { type ApiError, getSettings, saveSettings } from './api';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';

const KINDS: Record<string, string> = { string: 'Text', number: 'Number', datetime: 'Date', boolean: 'Yes or no', image: 'Picture', tags: 'Tags', categories: 'Categories', list: 'List', fields: 'Group of fields', draft: 'Draft' };

interface Props {
  site: Site;
  fit: Fit;
  disabled: boolean;
  /** What the fields that are missing usually start with. */
  usual: FrontMatterData;
  onField: (name: string) => void;
  onFill: (values: FrontMatterData) => void;
  onType: (name: string) => void;
  onAdd?: () => void;
}

export function TypeHints({ site, fit, disabled, usual, onField, onFill, onType, onAdd }: Props) {
  const types = site.config.contentTypes;
  const fills = Object.keys(usual);
  const titleOf = (name: string) => fit.type.fields.find((f) => f.name === name)?.title || name;
  return (
    <section className="stack tight" aria-label="Page type">
      <h3>Page type</h3>
      {types.length > 1 || fit.unknown ? (
        <select aria-label="Page type" value={fit.unknown ? '' : fit.type.name} disabled={disabled} onChange={(e) => e.target.value && onType(e.target.value)}>
          {fit.unknown && <option value="">Choose one…</option>}
          {!fit.unknown && !types.some((t) => t.name === fit.type.name) && <option value={fit.type.name}>{fit.type.name}</option>}
          {types.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>
      ) : <p className="hint">{fit.type.name === 'default' ? 'The standard fields' : fit.type.name}</p>}
      {fit.absent.length > 0 && (
        <div className="stack tight" role="group" aria-label="Not on this page yet">
          <span className="label">Not on this page yet</span>
          <div className="row wrap">{fit.absent.map((f) => <button key={f.name} type="button" className="chip" title="Go to this field" onClick={() => onField(f.name)}>{f.title || f.name}</button>)}</div>
          {fills.length > 0 && !disabled && <div><button type="button" className="button" title={fills.map((n) => `${titleOf(n)}: ${String(usual[n])}`).join('\n')} onClick={() => onFill(usual)}>Fill in {fills.length > 2 ? `the usual ${fills.length} values` : fills.map(titleOf).join(' and ')}</button></div>}
        </div>
      )}
      {fit.extra.length > 0 && (
        <div className="stack tight" role="group" aria-label="Only on this page">
          <span className="label">Without a field to change them</span>
          <p className="hint">{fit.extra.join(', ')}. This page has {fit.extra.length === 1 ? 'it' : 'them'}, but its page type doesn’t. {fit.extra.length === 1 ? 'It is' : 'They are'} left as {fit.extra.length === 1 ? 'it is' : 'they are'}.</p>
          {onAdd && <div><button type="button" className="button" onClick={onAdd}>Add to the page type…</button></div>}
        </div>
      )}
    </section>
  );
}

interface AddProps {
  site: Site;
  fit: Fit;
  data: FrontMatterData;
  onSettings: (path: string, text: string) => Promise<void>;
  /** There are changes in the settings that are not saved, which would be lost. */
  waiting: boolean;
  onClose: () => void;
}

export function AddToType({ site, fit, data, onSettings, waiting, onClose }: AddProps) {
  /** What kind of field each one is, going by every page that has it. */
  const found = useMemo(() => {
    const like = site.pages.filter((p) => contentTypeFor(summarise(p, site).data, p.path, site.config).name === fit.type.name).map((p) => p.head);
    const all = fieldsFromPages(like);
    const here = fieldsFromPages([`---\n${JSON.stringify(data)}\n---\n`]);
    // Two fields can't both be the date of publishing, or the picture of the page.
    const roles = ['isPublishDate', 'isModifiedDate', 'isPreviewImage'] as const;
    return fit.extra.map((name) => {
      const field = all.find((f) => f.name === name) ?? here.find((f) => f.name === name);
      if (!field) {
        return { name, field: null };
      }
      const next = { ...field };
      for (const role of roles) {
        if (fit.type.fields.some((f) => f[role])) {
          delete next[role];
        }
      }
      return { name, field: next };
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [without, setWithout] = useState<string[]>([]);
  const possible = found.filter((f) => f.field);
  return (
    <Confirm
      title={`Add to the page type “${fit.type.name}”`} action="Add" onClose={onClose}
      onConfirm={async () => {
        const chosen = possible.filter((f) => !without.includes(f.name)).map((f) => f.field!);
        if (waiting) {
          throw new Error('You have changes under Site settings that are not saved. Save those first.');
        }
        if (chosen.length === 0) {
          throw new Error('Choose a field first.');
        }
        // Read again, so that a change someone made in the meantime is not undone.
        const now = await getSettings(site);
        try {
          for (const { path, text } of addToType(sourcesOf(now), fit.type.name, chosen)) {
            await saveSettings(site, { path, sha: path === now.path ? now.sha : now.others!.find((o) => o.path === path)!.sha }, text, `Add fields to ${fit.type.name}`);
            await onSettings(path, text);
          }
        } catch (e) {
          throw (e as ApiError).status === 409 ? new Error('Someone changed the settings at the same time. Try it again.') : e;
        }
      }}
    >
      <p>Every page of this type gets a field for them. The pages themselves stay as they are.</p>
      <fieldset className="plain stack tight">
        <legend className="label">Which ones?</legend>
        {found.map(({ name, field }) => (
          <label key={name} className="row">
            <input type="checkbox" checked={!!field && !without.includes(name)} disabled={!field} onChange={(e) => setWithout((w) => (e.target.checked ? w.filter((n) => n !== name) : [...w, name]))} />
            <span>{field?.title || titleFor(name)} <span className="hint">{field ? KINDS[field.type] ?? field.type : 'is of a kind that no field can change'}</span></span>
          </label>
        ))}
      </fieldset>
    </Confirm>
  );
}
