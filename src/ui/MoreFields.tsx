// Field types that need more of the site than its settings: other pages, data files, groups
// of fields. The page that is open says which site that is.

import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2, X } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { readData } from '../core/data';
import { parseFile } from '../core/frontmatter';
import { titleFor } from '../core/infer';
import { basename, dirname } from '../core/paths';
import { contentTypeFor } from '../core/fields';
import type { Field, FrontMatterData, Script, Site, SiteConfig } from '../core/types';
import { getPage } from './api';
import { usePick } from './pick';

export interface FieldSite {
  site: Site;
  /** The page the fields are of. */
  path: string;
  /** Its text as it is in the editor now. */
  body?: () => string;
  /** Run a script that belongs to a field. */
  onAction?: (script: Script, field: string) => void;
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
function Picker({ field, value, disabled, onChange, id, options, empty }: Props & { options: Array<{ value: string; label: string }>; empty: string }) {
  const chosen = listOf(value);
  const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next : next[0]);
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  const left = options.filter((o) => !chosen.includes(o.value));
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
      {(field.multiple || chosen.length === 0) && (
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
        return { value: field.contentTypeValue === 'slug' ? slug : `/${p.path}`, label: String(data[site.config.seo.titleField] || data.title || name) };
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
    return value === undefined || value === null ? [] : [{ value: String(value), label: String(entry?.[field.dataFileValue ?? key] ?? value) }];
  });
  return <Picker {...props} options={options} empty={entries ? `Nothing left in ${file.title}` : 'Opening…'} />;
}

/** A file of the site, by its path. */
export function FileField({ field, value, disabled, onChange, id }: Props) {
  const at = useContext(FieldSiteContext);
  const [text, setText] = useState('');
  const list = listOf(value);
  const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next : next[0]);
  const root = at?.site.config.staticFolder ?? '';
  const { pick, error, busy } = usePick(at?.site.local?.canPick ? { site: at.site, root: '' } : null);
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
          {at?.site.local?.canPick && <button type="button" className="button" title="Choose a file" disabled={disabled || busy} onClick={() => void pick({ kind: 'file', extensions: field.fileExtensions?.map((e) => e.replace(/^\./, '')) }, root, (path) => add(address(path)))}>Choose…</button>}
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

/** A list of blocks, each one of the field groups the field allows. */
export function BlockField({ field, value, disabled, onChange, config, label, known, render }: Omit<Props, 'id'> & { /** Its name, at the top of the page. */ known?: string; config: SiteConfig; label: string; render: (fields: Field[], data: FrontMatterData, onChange: (name: string, value: unknown) => void) => ReactNode }) {
  const allowed = [field.fieldGroup ?? []].flat();
  const groups = config.fieldGroups.filter((g) => allowed.includes(g.id));
  const blocks = Array.isArray(value) ? (value as FrontMatterData[]) : [];
  /** Blocks have no name of their own, so each gets a number here that moves along with it. */
  const count = useRef(0);
  const [ids, setIds] = useState<number[]>(() => blocks.map(() => count.current++));
  const keys = blocks.map((_, i) => ids[i] ?? -1 - i);
  const [open, setOpen] = useState<number | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  /** Between which blocks it would end up. */
  const [gap, setGap] = useState<number | null>(null);
  const store = (next: FrontMatterData[], order: number[]) => {
    setIds(order);
    onChange(next.length === 0 ? undefined : next);
  };
  const move = (from: number, to: number) => {
    if (from !== to) {
      const put = <T,>(list: T[]) => {
        const next = [...list];
        next.splice(to, 0, ...next.splice(from, 1));
        return next;
      };
      store(put(blocks), put(keys));
    }
  };
  const summary = (b: FrontMatterData) => Object.entries(b).find(([k, v]) => k !== 'fieldGroup' && typeof v === 'string' && v)?.[1] as string | undefined;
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
      {field.description && <p className="hint">{field.description}</p>}
      {blocks.map((block, i) => {
        const key = keys[i];
        const group = config.fieldGroups.find((g) => g.id === block.fieldGroup);
        const name = group?.title || titleFor(String(block.fieldGroup ?? 'Block'));
        return (
          <div
            key={key}
            className={`block sheet${dragged === i ? ' dragged' : ''}${dragged !== null && gap === i ? ' before' : ''}${dragged !== null && gap === blocks.length && i === blocks.length - 1 ? ' after' : ''}`}
            role="group"
            aria-label={`${label} ${i + 1}`}
            onDragOver={(e) => {
              // Only a block of this list, and not an image from outside.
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
              {!disabled && blocks.length > 1 && (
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
                <strong>{name}</strong> {open !== key && summary(block) && <span className="muted">{summary(block)}</span>}
              </button>
              <button type="button" className="ghost" aria-label="Move up" title="Move up" disabled={disabled || i === 0} onClick={() => move(i, i - 1)}><ArrowUp size={14} /></button>
              <button type="button" className="ghost" aria-label="Move down" title="Move down" disabled={disabled || i === blocks.length - 1} onClick={() => move(i, i + 1)}><ArrowDown size={14} /></button>
              <button type="button" className="ghost" aria-label={`Delete ${label} ${i + 1}`} title="Delete" disabled={disabled} onClick={() => (store(blocks.filter((_, n) => n !== i), keys.filter((_, n) => n !== i)), setOpen(null))}><Trash2 size={14} /></button>
            </div>
            {open === key && (group
              ? render(group.fields, block, (name, v) => {
                  const next = { ...block, [name]: v };
                  if (v === undefined) {
                    delete next[name];
                  }
                  store(blocks.map((b, n) => (n === i ? next : b)), keys);
                })
              : <p className="hint bad">The field group “{String(block.fieldGroup)}” is not in the settings.</p>)}
          </div>
        );
      })}
      {groups.length > 0
        ? <BlockPicker groups={groups} disabled={disabled} onAdd={(id) => {
            const key = count.current++;
            store([...blocks, { fieldGroup: id }], [...keys, key]);
            setOpen(key);
          }} />
        : <p className="hint bad">This field names no field group that is in the settings.</p>}
    </fieldset>
  );
}
