// The form for an entry of a data file, from the schema in the settings.

import { Image as ImageIcon, Plus } from 'lucide-react';
import { type ReactNode, useContext, useId, useMemo, useState } from 'react';
import { stringify } from 'yaml';
import { emptyValue, type Entry, fits, typeOf } from '../core/data';
import { guessSchema, labelFor } from '../core/dataForm';
import { DEFAULT_CONTENT_TYPE } from '../core/config';
import { imageValue, mediaFolders, resolveImage, uploadPath } from '../core/media';
import { isImage } from '../core/paths';
import type { FileChange, Schema, Site } from '../core/types';
import { assetUrl, saveFiles } from './api';
import { ItemButtons } from './Form';
import { checkUpload, type Images, ImagesContext, type Picked, prepareImage, toBase64 } from './images';
import { MediaDialog } from './MediaDialog';
import { type Saved, shaOf } from './site';
import { useTyped } from './typed';

/** Lets the image fields of a data file, or a snippet, choose from the site, or add one to it. */
export function DataImages({ site, file, onSaved, children }: { site: Site; file: string; onSaved: Saved; children: ReactNode }) {
  const [choosing, setChoosing] = useState<{ done: (picked: Picked) => void; all: boolean } | null>(null);
  const { config } = site;
  const media = useMemo(() => site.media.map((m) => m.path), [site.media]);
  const images = useMemo(() => media.filter(isImage), [media]);
  const offered = choosing?.all ? media : images;
  const urlOf = (path: string) => assetUrl(site, path, shaOf(site, path) ?? '');
  const picked = (path: string): Picked => ({ path, value: imageValue(path, file, DEFAULT_CONTENT_TYPE, config), url: urlOf(path) });
  const add = async (given: File, folder = config.staticFolder): Promise<Picked> => {
    const image = await prepareImage(given, config);
    checkUpload(image.name, image.size, !!site.local);
    const path = uploadPath(folder, image.name, (p) => media.includes(p));
    const files: FileChange[] = [{ path, baseSha: null, base64: await toBase64(image) }];
    const { shas } = await saveFiles(site, files, `Add ${image.name}`);
    onSaved(files, shas);
    return { ...picked(path), url: assetUrl(site, path, shas[path]) };
  };
  const value: Images = {
    urlFor: (v) => {
      if (/^(https:)?\/\//i.test(v)) {
        return v;
      }
      const found = resolveImage(v, file, config, (p) => images.includes(p));
      return found && urlOf(found);
    },
    choose: (done, all = false) => setChoosing({ done, all }),
    add,
  };
  const take = (p: Picked) => (choosing!.done(p), setChoosing(null));
  return (
    <ImagesContext value={value}>
      {children}
      {choosing && <MediaDialog images={offered.map((path) => ({ path, url: urlOf(path) }))} all={choosing.all} {...mediaFolders(offered, file, DEFAULT_CONTENT_TYPE, config)} onPick={(p) => take(picked(p))} onUpload={async (f, folder) => take(await add(f, folder))} onClose={() => setChoosing(null)} />}
    </ImagesContext>
  );
}

function ImageInput({ id, label, value, disabled, onChange }: { id: string; label?: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const images = useContext(ImagesContext);
  const url = value ? images?.urlFor(value) : null;
  return (
    <div className="image-input">
      {url ? <img src={url} alt="" /> : <span className="no-image"><ImageIcon size={20} aria-hidden /></span>}
      <input id={id} aria-label={label} className="code" placeholder="No image" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="button" disabled={disabled || !images} onClick={() => images!.choose((p) => onChange(p.value))}>Choose…</button>
    </div>
  );
}

/** What an item of a list is about: the first text in it. */
const firstText = (v: unknown) => (v && typeof v === 'object' ? Object.values(v).find((x): x is string => typeof x === 'string' && x !== '') : undefined);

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

export function SchemaField({ schema, value, name, required, disabled, onChange }: FieldProps) {
  const id = useId();
  const label = name && labelFor(name, schema);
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
      return name ? <fieldset className="group"><legend>{title}</legend>{hint}{content}</fieldset> : <div className="fields">{content}</div>;
    }
    case 'array': {
      const list = (value as unknown[]) ?? [];
      const groups = typeOf(schema.items) === 'object';
      const what = label ?? 'Items';
      const swap = (i: number) => onChange([...list.slice(0, i), list[i + 1], list[i], ...list.slice(i + 2)]);
      return (
        <fieldset>
          <legend>{title ?? 'Items'}</legend>
          {hint}
          {list.map((v, i) => {
            const field = <SchemaField schema={schema.items ?? guessSchema([v]).items!} value={v} disabled={disabled} onChange={(x) => onChange(list.map((y, n) => (n === i ? (x ?? (['number', 'integer'].includes(typeOf(schema.items)) ? null : '')) : y)))} />;
            const buttons = <ItemButtons name={`item ${i + 1} of ${what}`} index={i} count={list.length} disabled={disabled} onMove={(by) => swap(by === 1 ? i : i - 1)} onDelete={() => onChange(list.filter((_, n) => n !== i))} />;
            return groups
              ? <div key={i} className="group-item" role="group" aria-label={`${what} ${i + 1}`}><div className="row"><strong className="grow">{firstText(v) || `${what} ${i + 1}`}</strong>{buttons}</div>{field}</div>
              : <div key={i} className="item">{field}{buttons}</div>;
          })}
          <button type="button" className="button" aria-label={`Add to ${what}`} disabled={disabled} onClick={() => onChange([...list, emptyValue(schema.items) ?? ''])}><Plus size={14} /> Add</button>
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
          ) : schema.format === 'date' && /^(\d{4}-\d{2}-\d{2})?$/.test(text) ? (
            <input id={id} type="date" aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => onChange(e.target.value || (value === undefined ? undefined : ''))} />
          ) : schema.format === 'image' ? (
            <ImageInput id={id} label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={change} />
          ) : schema.format === 'uri' ? (
            <input id={id} type="url" placeholder="https://" aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          ) : (
            <input id={id} aria-label={label ? undefined : 'Value'} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
          )}
          {hint}
        </div>
      );
    }
  }
}
