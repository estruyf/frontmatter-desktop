import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { stringify } from 'yaml';
import { emptyValue, type Entry, fits, labelOf, readData, typeOf, writeData } from '../core/data';
import type { DataFile, FileChange, Schema, Site } from '../core/types';
import { type ApiError, getPage, saveFiles } from './api';
import { type Saved, shaOf } from './site';
import { useTyped } from './typed';

interface Props {
  site: Site;
  onSaved: Saved;
  /** The edits that were left here, to go on with. */
  kept: DataEdit | null;
  /** Called with every edit, and with null when there are none, so that they outlive this screen. */
  onEdit: (edit: DataEdit | null) => void;
}

export interface DataEdit {
  loaded: Loaded;
  value: unknown[] | Entry;
}

interface Loaded {
  file: DataFile;
  sha: string | null;
  text: string;
  value: unknown[] | Entry;
  problem?: string;
}

export function DataView({ site, onSaved, kept: before, onEdit }: Props) {
  const { dataFiles } = site.config;
  // What was being changed when this screen was left, unless the file is no longer in the settings.
  const [kept] = useState(() => (before && dataFiles.some((d) => d.file === before.loaded.file.file) ? before : null));
  const [loaded, setLoaded] = useState<Loaded | null>(kept?.loaded ?? null);
  const [value, setValue] = useState<unknown[] | Entry>(kept?.value ?? []);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [wanted, setWanted] = useState(kept?.loaded.file.file ?? dataFiles[0]?.file);
  const [attempt, setAttempt] = useState(0);
  const file = dataFiles.find((d) => d.file === wanted);
  const dirty = !!loaded && JSON.stringify(value) !== JSON.stringify(loaded.value);
  useEffect(() => {
    onEdit(dirty ? { loaded, value } : null);
  }, [dirty, loaded, value, onEdit]);

  useEffect(() => {
    if (!file || (kept && attempt === 0 && loaded === kept.loaded && wanted === kept.loaded.file.file)) {
      return;
    }
    let current = true;
    const show = (sha: string | null, text: string) => {
      const read = readData(text, file);
      setLoaded({ file, sha, text, ...read });
      setValue(read.value);
      setSelected(0);
    };
    setLoaded(null);
    setError('');
    if (shaOf(site, file.file)) {
      getPage(site, file.file).then((p) => current && show(p.sha, p.text), (e: Error) => current && setError(e.message));
    } else {
      show(null, '');
    }
    return () => {
      current = false;
    };
    // The site changes after every save; the file is only read again when asked.
  }, [wanted, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once for the whole file: a field that is empty for a moment, or not in every entry, stays.
  const guessed = useMemo(() => (loaded && !loaded.file.schema ? (Array.isArray(loaded.value) ? guess(loaded.value).items : guess(loaded.value)) : undefined), [loaded]);

  const leave = () => !dirty || confirm('You have unsaved changes in this file. Leave and lose them?');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const text = writeData(loaded!.text, value, loaded!.file);
      const files: FileChange[] = [{ path: loaded!.file.file, baseSha: loaded!.sha, content: text }];
      const result = await saveFiles(site, files, `Update ${loaded!.file.title}`);
      onSaved(files, result.shas);
      // Also when this screen was left before the answer came.
      onEdit(null);
      setLoaded({ ...loaded!, sha: result.shas[loaded!.file.file], text, value });
      setStatus(site.local ? 'Saved.' : `Saved to ${site.branch}.`);
    } catch (e) {
      const api = e as ApiError;
      setError(api.status === 409 ? `${site.local ? 'This file changed on disk' : 'Someone else changed this file'} since you opened it. Copy what you need, then load it again.` : api.message);
    } finally {
      setSaving(false);
    }
  };
  const update = (next: unknown[] | Entry) => (setStatus(''), setValue(next));

  if (dataFiles.length === 0) {
    return (
      <main className="list">
        <div className="list-head"><h1>Site data</h1></div>
        <p className="hint">This site has no data files. These hold things like a menu or the people of a team. They are added under Site settings, in “All settings”.</p>
      </main>
    );
  }
  const schema = loaded?.file.schema ?? guessed;
  const entries = Array.isArray(value) ? value : null;
  const entry = entries ? entries[selected] : value;
  const disabled = !site.canPush || saving;
  const setEntry = (v: unknown) => update(entries ? entries.map((e, i) => (i === selected ? v : e)) : (v as Entry));
  const move = (by: number) => {
    const next = [...entries!];
    const [moved] = next.splice(selected, 1);
    next.splice(selected + by, 0, moved);
    update(next);
    setSelected(selected + by);
  };

  return (
    <main className="list">
      <div className="list-head">
        <h1>Site data</h1>
        <span role="status" className={status ? 'saved' : 'muted'}>{saving ? 'Saving…' : status || (dirty ? 'Unsaved changes' : '')}</span>
        {dirty && <button className="button" disabled={saving} onClick={() => update(loaded!.value)}>Discard</button>}
        <button className="button primary" disabled={!dirty || disabled} onClick={() => void save()}>{site.local ? 'Save' : `Commit to ${site.branch}`}</button>
      </div>
      <p className="hint">Lists and texts your site uses in more than one place, such as a menu or the people of a team.</p>
      {dataFiles.length > 1 && (
        <div className="tabs" role="group" aria-label="File">
          {dataFiles.map((d) => <button key={d.file} aria-pressed={d.file === wanted} onClick={() => d.file !== wanted && leave() && (setStatus(''), setWanted(d.file))}>{d.title}</button>)}
        </div>
      )}
      {file && <p className="page-path">{file.file}</p>}
      {error && <div className="notice bad" role="alert">{error} <button className="link" onClick={() => leave() && setAttempt((n) => n + 1)}>Load it again</button></div>}
      {!loaded ? !error && <p className="hint" role="status">Opening…</p> : loaded.problem ? <p className="notice bad">{loaded.problem}</p> : (
        <div className="data">
          {entries && (
            <div>
              <ul className="entries">
                {entries.map((e, i) => <li key={i}><button aria-pressed={i === selected} onClick={() => setSelected(i)}>{labelOf(e, loaded.file, i)}</button></li>)}
              </ul>
              <button className="button" disabled={disabled} onClick={() => (update([...entries, emptyValue(schema ?? { type: 'object' }) ?? '']), setSelected(entries.length))}><Plus size={14} /> Add</button>
            </div>
          )}
          {entry !== undefined && (
            <section className="sheet entry" aria-label="Entry" key={`${loaded.file.file}-${selected}`}>
              {entries && (
                <div className="row end">
                  <button className="ghost" aria-label="Move up" title="Move up" disabled={disabled || selected === 0} onClick={() => move(-1)}><ArrowUp size={16} /></button>
                  <button className="ghost" aria-label="Move down" title="Move down" disabled={disabled || selected === entries.length - 1} onClick={() => move(1)}><ArrowDown size={16} /></button>
                  <button className="ghost" aria-label="Delete entry" title="Delete entry" disabled={disabled} onClick={() => (update(entries.filter((_, i) => i !== selected)), setSelected(Math.max(0, selected - 1)))}><Trash2 size={16} /></button>
                </div>
              )}
              <SchemaField schema={schema ?? guess([entry]).items!} value={entry} disabled={disabled} onChange={setEntry} />
            </section>
          )}
        </div>
      )}
    </main>
  );
}

/** Without a schema, what is in the file tells what the fields are: those of all entries together. */
function guess(value: unknown, more: unknown[] = []): Schema {
  const all = [value, ...more].filter((v) => v !== undefined && v !== null);
  const first = all[0];
  if (Array.isArray(first)) {
    const items = all.flatMap((v) => (Array.isArray(v) ? v : []));
    return { type: 'array', items: guess(items[0], items.slice(1)) };
  }
  if (first && typeof first === 'object') {
    const objects = all.filter((v): v is Entry => typeof v === 'object' && !Array.isArray(v));
    const names = [...new Set(objects.flatMap((o) => Object.keys(o)))];
    return { type: 'object', properties: Object.fromEntries(names.map((k) => [k, guess(undefined, objects.map((o) => o[k]))])) };
  }
  return { type: typeof first === 'number' ? 'number' : typeof first === 'boolean' ? 'boolean' : 'string', multiline: all.some((v) => typeof v === 'string' && (v.length > 80 || v.includes('\n'))) };
}

function NumberInput({ id, label, value, disabled, onChange }: { id: string; label?: string; value: number | null | undefined; disabled: boolean; onChange: (value: number | undefined) => void }) {
  const typed = useTyped<number | undefined>(value ?? undefined, (v) => (v === undefined ? '' : String(v)), (t) => (t.trim() === '' ? undefined : Number(t)), onChange);
  return <input id={id} aria-label={label} inputMode="decimal" value={typed.value} disabled={disabled} onChange={(e) => typed.change(e.target.value)} onBlur={typed.leave} />;
}

interface FieldProps {
  schema: Schema;
  value: unknown;
  name?: string;
  required?: boolean;
  disabled: boolean;
  onChange: (value: unknown) => void;
}

function SchemaField({ schema, value, name, required, disabled, onChange }: FieldProps) {
  const id = useId();
  const label = schema.title && name ? schema.title : name;
  const title = label && <>{label}{required && <span className="required" title="Required"> *</span>}</>;
  const hint = name && schema.description && <p className="hint">{schema.description}</p>;
  if (!fits(value, schema)) {
    return <div className="field"><span className="label">{title}</span><div className="locked"><pre>{stringify(value).trim()}</pre><p className="hint">This value does not match the form, so it is left as it is.</p></div></div>;
  }
  switch (typeOf(schema)) {
    case 'object': {
      const object = (value as Entry) ?? {};
      const inner = Object.entries(schema.properties ?? {}).map(([key, s]) => (
        <SchemaField
          key={key}
          name={key}
          schema={s}
          value={object[key]}
          required={schema.required?.includes(key)}
          disabled={disabled}
          onChange={(v) => {
            const { [key]: _, ...rest } = object;
            onChange(v === undefined ? rest : { ...object, [key]: v });
          }}
        />
      ));
      const extra = Object.keys(object).filter((k) => !(k in (schema.properties ?? {})));
      const content = <>{inner}{extra.length > 0 && <p className="hint">Also in this entry, and left as is: {extra.join(', ')}.</p>}</>;
      return name ? <fieldset><legend>{title}</legend>{hint}{content}</fieldset> : <div className="fields">{content}</div>;
    }
    case 'array': {
      const list = (value as unknown[]) ?? [];
      return (
        <fieldset>
          <legend>{title ?? 'Items'}</legend>
          {hint}
          {list.map((v, i) => (
            <div key={i} className="item">
              <SchemaField schema={schema.items ?? guess([v]).items!} value={v} disabled={disabled} onChange={(x) => onChange(list.map((y, n) => (n === i ? (x ?? (['number', 'integer'].includes(typeOf(schema.items)) ? null : '')) : y)))} />
              <button className="ghost" aria-label={`Remove item ${i + 1}`} disabled={disabled} onClick={() => onChange(list.filter((_, n) => n !== i))}><Trash2 size={14} /></button>
            </div>
          ))}
          <button className="button" disabled={disabled} onClick={() => onChange([...list, emptyValue(schema.items) ?? ''])}><Plus size={14} /> Add</button>
        </fieldset>
      );
    }
    case 'boolean':
      return (
        <div className="field">
          <label className="switch"><input type="checkbox" role="switch" checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{title ?? 'Yes'}</span></label>
          {hint}
        </div>
      );
    default: {
      const text = value === undefined || value === null ? '' : String(value);
      const number = ['number', 'integer'].includes(typeOf(schema));
      const change = (v: string) => onChange(v === '' && value === undefined ? undefined : v);
      return (
        <div className="field">
          {title && <label htmlFor={id}>{title}</label>}
          {schema.enum ? (
            <select id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => onChange(schema.enum!.find((x) => String(x) === e.target.value))}>
              <option value="">None</option>
              {[...new Set([...schema.enum.map(String), ...(text ? [text] : [])])].map((x) => <option key={x}>{x}</option>)}
            </select>
          ) : number ? (
            <NumberInput id={id} label={label ? undefined : 'Value'} value={value as number | null | undefined} disabled={disabled} onChange={onChange} />
          ) : schema.multiline ? (
            <textarea id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          ) : (
            <input id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          )}
          {hint}
        </div>
      );
    }
  }
}
