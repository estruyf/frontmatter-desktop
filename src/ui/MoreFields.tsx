// Field types that need more of the site than its settings: other pages, data files, groups
// of fields. The page that is open says which site that is.

import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2, X } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { newItem } from '../core/create';
import { emptyValue, readData } from '../core/data';
import { parseFile } from '../core/frontmatter';
import { titleFor } from '../core/infer';
import { basename, dirname } from '../core/paths';
import { contentTypeFor, fieldsOfItem, isEmpty, isOwnList } from '../core/fields';
import { dataTypesOf, entryKey, keptOf, typeOfRecord } from '../core/records';
import type { DataType, Field, FrontMatterData, Script, Site, SiteConfig } from '../core/types';
import { getPage } from './api';
import { Combo, MANY, type Option } from './Combo';
import { ItemButtons } from './Form';
import { usePick } from './pick';
import { SchemaField } from './SchemaForm';

export interface FieldSite {
  site: Site;
  /** The page the fields are of. */
  path: string;
  /** Its text as it is in the editor now. */
  body?: () => string;
  /** Its title as it is now. */
  title?: () => string;
  /** Run a script that belongs to a field. */
  onAction?: (script: Script, field: string) => void;
  /** Open another page. */
  onOpen?: (path: string) => void;
  /** Add something to the choices of a field, for the next time. Absent when the settings can't be changed. */
  onAddChoice?: (field: Field, value: string) => Promise<void>;
}
export const FieldSiteContext = createContext<FieldSite | null>(null);

interface Props {
  field: Field;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
  id: string;
}
const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : value === undefined || value === null || value === '' ? [] : [String(value)]);

/** Choose from a list of options with a label, one or several. */
function Picker({ field, value, disabled, onChange, id, options, empty }: Props & { options: Option[]; empty: string }) {
  const chosen = listOf(value);
  const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next : next[0]);
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const left = options.filter((o) => !chosen.includes(o.value));
  if (options.length > MANY && !field.multiple) {
    return <Combo id={id} options={options} value={chosen[0]} empty="Choose…" disabled={disabled} onChoose={(v) => store([v])} onClear={() => store([])} />;
  }
  return (
    <div className="stack tight">
      {chosen.length > 0 && (
        <div className="tags">
          {chosen.map((v) => (
            <span key={v} className="tag" title={v}>
              {labelOf(v)}
              <button type="button" aria-label={`Remove ${labelOf(v)}`} disabled={disabled} onClick={() => store(chosen.filter((x) => x !== v))}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      {options.length > MANY ? <Combo id={id} options={left} empty={left.length === 0 ? empty : chosen.length > 0 ? 'Add another' : 'Choose…'} disabled={disabled || left.length === 0} onChoose={(v) => store([...chosen, v])} /> : (field.multiple || chosen.length === 0) && (
        <select id={id} value="" disabled={disabled || left.length === 0} onChange={(e) => e.target.value && store(field.multiple ? [...chosen, e.target.value] : [e.target.value])}>
          <option value="">{left.length === 0 ? empty : 'Choose…'}</option>
          {left.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}

/** Another page of the site, by its slug or its file. */
export function RelationshipField(props: Props) {
  const at = useContext(FieldSiteContext);
  const { field } = props;
  const options = useMemo(() => {
    if (!at) {
      return [];
    }
    const { site, path } = at;
    const own = folderFor(path, site.config);
    return site.pages
      .filter((p) => p.path !== path)
      .map((p) => ({ p, data: parseFile(p.head).data }))
      .filter(({ p, data }) => !field.contentTypeName || contentTypeFor(data, p.path, site.config).name === field.contentTypeName)
      // The same language, unless the field says any will do.
      .filter(({ p }) => field.sameContentLocale === false || !own?.locale || folderFor(p.path, site.config)?.locale === own.locale)
      .map(({ p, data }) => {
        const name = /^_?index\./.test(basename(p.path)) ? basename(dirname(p.path)) : basename(p.path).replace(/\.[^.]+$/, '');
        const slug = typeof data.slug === 'string' && data.slug ? data.slug : name;
        return { value: field.contentTypeValue === 'slug' ? slug : `/${p.path}`, label: String(data[site.config.seo.titleField] || data.title || name), hint: p.path };
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [at, field.contentTypeName, field.contentTypeValue, field.sameContentLocale]);
  return <Picker {...props} options={options} empty={field.contentTypeName ? `No other “${field.contentTypeName}” pages` : 'No other pages'} />;
}

/** An entry of one of the site's data files. */
export function DataFileField(props: Props) {
  const at = useContext(FieldSiteContext);
  const { field } = props;
  const file = at?.site.config.dataFiles.find((d) => d.id === field.dataFileId);
  const [entries, setEntries] = useState<unknown[] | null>(null);
  const [problem, setProblem] = useState('');
  const sha = at?.site.data.find((d) => d.path === file?.file)?.sha;
  useEffect(() => {
    let current = true;
    if (!at || !file) {
      return;
    }
    getPage(at.site, file.file).then(
      ({ text }) => {
        const read = readData(text, file);
        if (current) {
          setProblem(read.problem ?? '');
          setEntries(Array.isArray(read.value) ? read.value : [read.value]);
        }
      },
      (e: Error) => current && setProblem(e.message),
    );
    return () => {
      current = false;
    };
  }, [at?.site.repo, file?.file, sha]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!file) {
    return <p className="hint bad">The data file “{field.dataFileId}” is not in the settings.</p>;
  }
  if (problem) {
    return <p className="hint bad">{problem}</p>;
  }
  const key = field.dataFileKey ?? '';
  const options = (entries ?? []).flatMap((e) => {
    const entry = e as Record<string, unknown> | null;
    const value = entry && typeof entry === 'object' ? entry[key] : undefined;
    return value === undefined || value === null ? [] : [{ value: String(value), label: String(entry?.[field.dataFileValue ?? key] ?? value), entry: entry! }];
  });
  // The page can have more of an entry than its key. What was chosen before stays as it is.
  const kept = isEmpty(props.value) ? [] : [props.value].flat();
  const keep = (id: string) => {
    const before = kept.find((v) => entryKey(field, v) === id);
    const entry = options.find((o) => o.value === id)?.entry;
    return before !== undefined ? before : entry && field.dataFileAdditionalFields?.length ? keptOf(field, entry) : id;
  };
  return (
    <Picker
      {...props} options={options} empty={entries ? `Nothing left in ${file.title}` : 'Opening…'}
      value={kept.map((v) => entryKey(field, v))}
      onChange={(v) => props.onChange(v === undefined ? undefined : Array.isArray(v) ? v.map(keep) : keep(v as string))}
    />
  );
}

/** A file of the site, by its path. */
export function FileField({ field, value, disabled, onChange, id }: Props) {
  const at = useContext(FieldSiteContext);
  const [text, setText] = useState('');
  const list = listOf(value);
  const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next : next[0]);
  const root = at?.site.config.staticFolder ?? '';
  const { pick, error, busy } = usePick(at?.site.local.canPick ? { site: at.site, root: '' } : null);
  const address = (path: string) => (root && path.startsWith(`${root}/`) ? path.slice(root.length) : `/${path}`);
  const known = useMemo(() => (at?.site.media ?? []).map((m) => address(m.path)).filter((p) => !field.fileExtensions?.length || field.fileExtensions.some((e) => p.toLowerCase().endsWith(`.${e.replace(/^\./, '').toLowerCase()}`))), [at?.site.media, root, field.fileExtensions]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (given = text.trim()) => {
    if (given && !list.includes(given)) {
      store(field.multiple ? [...list, given] : [given]);
    }
    setText('');
  };
  return (
    <div className="stack tight">
      {list.map((v) => (
        <div key={v} className="row"><span className="page-path grow">{v}</span><button type="button" className="ghost" aria-label={`Remove ${v}`} disabled={disabled} onClick={() => store(list.filter((x) => x !== v))}><X size={14} /></button></div>
      ))}
      {(field.multiple || list.length === 0) && (
        <div className="row">
          <input id={id} className="grow" value={text} list={`${id}-files`} placeholder="/files/name.pdf" disabled={disabled} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} onBlur={() => add()} />
          {at?.site.local.canPick && <button type="button" className="button" title="Choose a file" disabled={disabled || busy} onClick={() => void pick({ kind: 'file', extensions: field.fileExtensions?.map((e) => e.replace(/^\./, '')) }, root, (path) => add(address(path)))}>Choose…</button>}
          <datalist id={`${id}-files`}>{known.slice(0, 500).map((p) => <option key={p} value={p} />)}</datalist>
        </div>
      )}
      {error && <p className="hint bad" role="alert">{error}</p>}
    </div>
  );
}

/** Any value, as JSON. Only goes on when it can be read. */
export function JsonField({ value, disabled, onChange, id }: Props) {
  const given = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? given;
  let valid = true;
  try {
    if (text.trim()) {
      JSON.parse(text);
    }
  } catch {
    valid = false;
  }
  return (
    <>
      <textarea
        id={id}
        className="code"
        rows={Math.min(14, Math.max(3, text.split('\n').length))}
        spellCheck={false}
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setTyped(e.target.value);
          try {
            onChange(e.target.value.trim() ? JSON.parse(e.target.value) : undefined);
          } catch {
            // Kept under the fingers until it can be read again.
          }
        }}
        onBlur={() => valid && setTyped(null)}
      />
      {!valid && <p className="hint bad" role="alert">This is not valid JSON yet, so it is not saved.</p>}
    </>
  );
}

/** With more kinds of blocks than this, there is a box to search them. */
const MANY_KINDS = 7;

/** Choose which kind of block to add. Each one says what is in it. */
function BlockPicker({ groups, disabled, onAdd }: { groups: SiteConfig['fieldGroups']; disabled: boolean; onAdd: (id: string) => void }) {
  const [typed, setTyped] = useState('');
  const nameOf = (g: (typeof groups)[number]) => g.title || titleFor(g.id);
  const about = (g: (typeof groups)[number]) => g.description || g.fields.filter((f) => f.type !== 'divider' && f.type !== 'heading').map((f) => f.title || titleFor(f.name)).slice(0, 4).join(', ');
  const found = groups.filter((g) => `${nameOf(g)} ${g.id} ${about(g)}`.toLowerCase().includes(typed.trim().toLowerCase()));
  if (groups.length === 1) {
    return <button type="button" className="button" disabled={disabled} onClick={() => onAdd(groups[0].id)}><Plus size={14} aria-hidden /> Add {nameOf(groups[0]).toLowerCase()}</button>;
  }
  if (disabled) {
    return null;
  }
  return (
    <details className="menu block-picker" onToggle={(e) => {
      if (e.currentTarget.open) {
        // At the end of the panel there is no room below it yet.
        e.currentTarget.querySelector('div')?.scrollIntoView({ block: 'nearest' });
        e.currentTarget.querySelector('input')?.focus({ preventScroll: true });
      }
    }} onKeyDown={(e) => {
      if (e.key === 'Escape' && e.currentTarget.open) {
        e.stopPropagation();
        e.currentTarget.open = false;
        e.currentTarget.querySelector('summary')?.focus();
      }
    }} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && (e.currentTarget.open = false)}>
      <summary className="button"><Plus size={14} aria-hidden /> Add a block</summary>
      <div>
        {groups.length > MANY_KINDS && <input type="search" aria-label="Search the blocks" placeholder="Search" value={typed} onChange={(e) => setTyped(e.target.value)} />}
        {found.map((g) => (
          <button key={g.id} type="button" aria-label={nameOf(g)} onClick={(e) => {
            e.currentTarget.closest('details')!.open = false;
            setTyped('');
            onAdd(g.id);
          }}><strong>{nameOf(g)}</strong>{about(g) && <span className="hint">{about(g)}</span>}</button>
        ))}
        {found.length === 0 && <p className="hint">Nothing matches.</p>}
      </div>
    </details>
  );
}

interface ListProps<T> {
  label: string;
  /** Its name, at the top of the page. */
  known?: string;
  description?: string;
  items: T[];
  disabled: boolean;
  /** What a row says. `about`: in grey next to it, as long as it is closed. */
  nameOf: (item: T, at: number) => { name: string; about?: string };
  render: (item: T, change: (next: T) => void) => ReactNode;
  /** The buttons to add something. */
  adder: (add: (item: T) => void) => ReactNode;
  onChange: (items: T[] | undefined) => void;
}

/** A list of things that each have a form of their own: open one, drag it, delete it. */
function ItemList<T>({ label, known, description, items, disabled, nameOf, render, adder, onChange }: ListProps<T>) {
  /** The items have no name of their own, so each gets a number here that moves along with it. */
  const count = useRef(0);
  const [ids, setIds] = useState<number[]>(() => items.map(() => count.current++));
  const keys = items.map((_, i) => ids[i] ?? -1 - i);
  const [open, setOpen] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  /** Between which items it would end up. */
  const [gap, setGap] = useState<number | null>(null);
  const store = (next: T[], order: number[]) => {
    setIds(order);
    onChange(next.length === 0 ? undefined : next);
  };
  const move = (from: number, to: number) => {
    if (from !== to) {
      const put = <V,>(list: V[]) => {
        const next = [...list];
        next.splice(to, 0, ...next.splice(from, 1));
        return next;
      };
      store(put(items), put(keys));
    }
  };
  const add = (item: T) => {
    const key = count.current++;
    store([...items, item], [...keys, key]);
    setOpen(key);
  };
  const drop = () => {
    if (dragged !== null && gap !== null) {
      move(dragged, gap > dragged ? gap - 1 : gap);
    }
    setDragged(null);
    setGap(null);
  };
  return (
    <fieldset className="blocks" data-field={known}>
      <legend>{label}</legend>
      {description && <p className="hint">{description}</p>}
      {items.map((item, i) => {
        const key = keys[i];
        const { name, about } = nameOf(item, i);
        return (
          <div
            key={key}
            className={`block sheet${dragged === i ? ' dragged' : ''}${dragged !== null && gap === i ? ' before' : ''}${dragged !== null && gap === items.length && i === items.length - 1 ? ' after' : ''}`}
            role="group"
            aria-label={`${label} ${i + 1}`}
            onDragOver={(e) => {
              // Only one of this list, and not an image from outside.
              if (dragged !== null) {
                e.preventDefault();
                e.stopPropagation();
                const { top, height } = e.currentTarget.getBoundingClientRect();
                setGap(e.clientY > top + height / 2 ? i + 1 : i);
              }
            }}
            onDrop={(e) => {
              if (dragged !== null) {
                e.preventDefault();
                e.stopPropagation();
                drop();
              }
            }}
          >
            <div className="row">
              {!disabled && items.length > 1 && (
                <span
                  className="block-handle"
                  title="Drag to another place"
                  aria-hidden
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation();
                    e.dataTransfer.effectAllowed = 'move';
                    // Some browsers only drag something that has data.
                    e.dataTransfer.setData('application/x-frontmatter-block', '');
                    e.dataTransfer.setDragImage(e.currentTarget.closest('.block')!, 12, 12);
                    setDragged(i);
                  }}
                  onDragEnd={() => (setDragged(null), setGap(null))}
                ><GripVertical size={15} /></span>
              )}
              <button type="button" className="link grow block-name" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <strong>{name}</strong> {open !== key && about && <span className="muted">{about}</span>}
              </button>
              <button type="button" className="ghost" aria-label="Move up" title="Move up" disabled={disabled || i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={14} /></button>
              <button type="button" className="ghost" aria-label="Move down" title="Move down" disabled={disabled || i === items.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={14} /></button>
              <button type="button" className="ghost" aria-label={`Delete ${label} ${i + 1}`} title="Delete" disabled={disabled} onClick={() => (store(items.filter((_, n) => n !== i), keys.filter((_, n) => n !== i)), setOpen(null))}><Trash2 size={14} /></button>
            </div>
            {open === key && render(item, (next) => store(items.map((b, n) => (n === i ? next : b)), keys))}
          </div>
        );
      })}
      {adder(add)}
    </fieldset>
  );
}

/** A list of blocks, each one of the field groups the field allows, or a list of groups that all
 *  have the fields of the field itself. */
export function BlockField({ field, value, disabled, onChange, config, label, known, render }: Omit<Props, 'id'> & { known?: string; config: SiteConfig; label: string; render: (fields: Field[], data: FrontMatterData, onChange: (changes: FrontMatterData) => void) => ReactNode }) {
  const at = useContext(FieldSiteContext);
  const allowed = [field.fieldGroup ?? []].flat();
  const own = isOwnList(field);
  const groups = config.fieldGroups.filter((g) => allowed.includes(g.id));
  const blocks = Array.isArray(value) ? (value as FrontMatterData[]) : [];
  const groupOf = (b: FrontMatterData) => config.fieldGroups.find((g) => g.id === b.fieldGroup);
  const summary = (b: FrontMatterData) => Object.entries(b).find(([k, v]) => k !== 'fieldGroup' && typeof v === 'string' && v)?.[1] as string | undefined;
  const start = (block: FrontMatterData): FrontMatterData => ({ ...block, ...newItem(fieldsOfItem(field, block, config) ?? [], at?.title?.() ?? '', at?.path ?? '', config) });
  return (
    <ItemList
      label={label} known={known} description={field.description} items={blocks} disabled={disabled} onChange={onChange}
      nameOf={(b, i) => {
        const group = groupOf(b);
        return own && !group ? { name: summary(b)?.replace(/<[^>]+>/g, ' ') || `${label} ${i + 1}` } : { name: group?.title || titleFor(String(b.fieldGroup ?? 'Block')), about: summary(b) };
      }}
      render={(block, change) => {
        const fields = fieldsOfItem(field, block, config);
        return fields ? render(fields, block, (changes) => change(changed(block, changes))) : <p className="hint bad">The field group “{String(block.fieldGroup)}” is not in the settings.</p>;
      }}
      adder={(add) => (own
        ? <button type="button" className="button" aria-label={`Add to ${label}`} disabled={disabled} onClick={() => add(start({}))}><Plus size={14} aria-hidden /> {blocks.length > 0 ? 'Add another' : 'Add'}</button>
        : groups.length > 0
          ? <BlockPicker groups={groups} disabled={disabled} onAdd={(id) => add(start({ fieldGroup: id }))} />
          : <p className="hint bad">This field names no field group that is in the settings.</p>)}
    />
  );
}

/** Some fields of a group with another value. `undefined` takes one out. */
export const changed = (group: FrontMatterData, changes: FrontMatterData): FrontMatterData => Object.fromEntries(Object.entries({ ...group, ...changes }).filter(([k, v]) => !(k in changes) || v !== undefined));

/** Records that each have the form of a data type of the site, as in the extension. */
export function RecordsField({ field, records, disabled, onChange, config, label, known }: Omit<Props, 'id' | 'value'> & { records: FrontMatterData[]; known?: string; config: SiteConfig; label: string }) {
  const types = dataTypesOf(field, config);
  const nameOf = (t: DataType) => t.schema.title || titleFor(t.id);
  return (
    <ItemList
      label={label} known={known} description={field.description} items={records} disabled={disabled} onChange={onChange}
      nameOf={(r, i) => {
        const type = typeOfRecord(r, field, config);
        const about = Object.entries(r).find(([k, v]) => k !== 'dataType' && typeof v === 'string' && v)?.[1] as string | undefined;
        return types.length === 1 && about ? { name: about } : { name: type ? `${nameOf(type)}${types.length === 1 ? ` ${i + 1}` : ''}` : String(r.dataType ?? `${label} ${i + 1}`), about };
      }}
      render={(record, change) => {
        const type = typeOfRecord(record, field, config);
        const { dataType, ...rest } = record;
        return type
          ? <SchemaField schema={type.schema} value={rest} disabled={disabled} onChange={(v) => change({ ...(v as FrontMatterData), dataType: dataType ?? type.id })} />
          : <OtherRecord id={String(dataType ?? '')} record={record} disabled={disabled} onChange={change} />;
      }}
      adder={(add) => (
        <div className="row wrap">
          {types.map((t) => <button key={t.id} type="button" className="button" disabled={disabled} onClick={() => add({ ...(emptyValue(t.schema) as FrontMatterData), dataType: t.id })}><Plus size={14} aria-hidden /> Add {nameOf(t).toLowerCase()}</button>)}
        </div>
      )}
    />
  );
}

/** A record without a form. It can still be changed as it is written. */
function OtherRecord({ id, record, disabled, onChange }: { id: string; record: FrontMatterData; disabled: boolean; onChange: (record: FrontMatterData) => void }) {
  const label = useId();
  return (
    <div className="field">
      <label htmlFor={label}>As JSON</label>
      <JsonField id={label} field={{ name: '', type: 'json' }} value={record} disabled={disabled} onChange={(v) => v && typeof v === 'object' && !Array.isArray(v) && onChange(v as FrontMatterData)} />
      <p className="hint">{id ? `The form “${id}” is not in the settings.` : 'It does not say which form it has.'}</p>
    </div>
  );
}

/** A list of texts. Each one can be changed where it is, and they can change places. */
export function ListField({ field, value, disabled, onChange, id }: Props) {
  const [text, setText] = useState('');
  const items: unknown[] = isEmpty(value) ? [] : Array.isArray(value) ? value : [value];
  const store = (next: unknown[]) => onChange(next.length === 0 ? undefined : next.length === 1 && (field.singleValueAsString || (typeof value === 'string' && value !== '')) ? next[0] : next);
  const add = () => {
    if (text.trim()) {
      store([...items, text.trim()]);
    }
    setText('');
  };
  const move = (i: number, by: number) => {
    const next = [...items];
    next.splice(i + by, 0, ...next.splice(i, 1));
    store(next);
  };
  const label = field.title || field.name;
  return (
    <div className="stack tight list-field">
      {items.map((v, i) => (
        <div key={i} className="row">
          <input className="grow" aria-label={`${label} ${i + 1}`} value={String(v ?? '')} disabled={disabled} onChange={(e) => store(items.map((x, n) => (n === i ? e.target.value : x)))} onBlur={(e) => !e.target.value.trim() && store(items.filter((_, n) => n !== i))} />
          <ItemButtons name={`${label} ${i + 1}`} index={i} count={items.length} disabled={disabled} onMove={(by) => move(i, by)} onDelete={() => store(items.filter((_, n) => n !== i))} />
        </div>
      ))}
      <input
        id={id} value={text} disabled={disabled} placeholder={items.length > 0 ? 'Add another and press Enter' : 'Type and press Enter'} onChange={(e) => setText(e.target.value)} onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}
