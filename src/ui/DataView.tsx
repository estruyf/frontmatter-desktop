import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { stringify } from 'yaml';
import { emptyValue, type Entry, fits, labelOf, readData, typeOf, writeData } from '../core/data';
import type { DataFile, FileChange, Schema, Site } from '../core/types';
import { type ApiError, getPage, saveFiles } from './api';
import { type Saved, shaOf } from './site';

interface Props {
  site: Site;
  onSaved: Saved;
  onDirty: (dirty: boolean) => void;
}

interface Loaded {
  file: DataFile;
  sha: string | null;
  text: string;
  value: unknown[] | Entry;
  problem?: string;
}

export function DataView({ site, onSaved, onDirty }: Props) {
  const { dataFiles } = site.config;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [value, setValue] = useState<unknown[] | Entry>([]);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [wanted, setWanted] = useState(dataFiles[0]?.file);
  const [attempt, setAttempt] = useState(0);
  const file = dataFiles.find((d) => d.file === wanted);
  const dirty = !!loaded && JSON.stringify(value) !== JSON.stringify(loaded.value);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  useEffect(() => {
    if (!file) {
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

  const leave = () => !dirty || confirm('You have unsaved changes in this file. Leave and lose them?');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const text = writeData(loaded!.text, value, loaded!.file);
      const files: FileChange[] = [{ path: loaded!.file.file, baseSha: loaded!.sha, content: text }];
      const result = await saveFiles(site, files, `Update ${loaded!.file.title}`);
      onSaved(files, result.shas);
      setLoaded({ ...loaded!, sha: result.shas[loaded!.file.file], text, value });
      setStatus(`Saved to ${site.branch}.`);
    } catch (e) {
      const api = e as ApiError;
      setError(api.status === 409 ? 'Someone else changed this file since you opened it. Copy what you need, then load it again.' : api.message);
    } finally {
      setSaving(false);
    }
  };
  const update = (next: unknown[] | Entry) => (setStatus(''), setValue(next));

  if (dataFiles.length === 0) {
    return (
      <main className="list">
        <div className="list-head"><h1>Data</h1></div>
        <p className="hint">This site has no data files. They are set in frontmatter.json, under “frontMatter.data.files”.</p>
      </main>
    );
  }
  const schema = loaded?.file.schema;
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
        <h1>Data</h1>
        <span role="status" className={status ? 'saved' : 'muted'}>{saving ? 'Saving…' : status || (dirty ? 'Unsaved changes' : '')}</span>
        {dirty && <button className="button" disabled={saving} onClick={() => update(loaded!.value)}>Discard</button>}
        <button className="button primary" disabled={!dirty || disabled} onClick={() => void save()}>Commit to {site.branch}</button>
      </div>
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
              <button className="button" disabled={disabled} onClick={() => (update([...entries, emptyValue(schema ?? { type: 'object' })]), setSelected(entries.length))}><Plus size={14} /> Add</button>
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
              <SchemaField schema={schema ?? guess(entry)} value={entry} disabled={disabled} onChange={setEntry} />
            </section>
          )}
        </div>
      )}
    </main>
  );
}

/** Without a schema the entry itself tells what its fields are. */
function guess(value: unknown): Schema {
  if (Array.isArray(value)) {
    return { type: 'array', items: guess(value[0]) };
  }
  if (value && typeof value === 'object') {
    return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, guess(v)])) };
  }
  return { type: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string', multiline: typeof value === 'string' && value.length > 80 };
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
              <SchemaField schema={schema.items ?? guess(v)} value={v} disabled={disabled} onChange={(x) => onChange(list.map((y, n) => (n === i ? (x ?? '') : y)))} />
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
      const change = (v: string) => onChange(number ? (v === '' || Number.isNaN(Number(v)) ? undefined : Number(v)) : v === '' && value === undefined ? undefined : v);
      return (
        <div className="field">
          {title && <label htmlFor={id}>{title}</label>}
          {schema.enum ? (
            <select id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => onChange(schema.enum!.find((x) => String(x) === e.target.value))}>
              <option value="">None</option>
              {[...new Set([...schema.enum.map(String), ...(text ? [text] : [])])].map((x) => <option key={x}>{x}</option>)}
            </select>
          ) : schema.multiline ? (
            <textarea id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          ) : (
            <input id={id} aria-label={label ? undefined : 'Value'} type={number ? 'number' : 'text'} step="any" value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          )}
          {hint}
        </div>
      );
    }
  }
}
