import { Lock, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Collection } from '../core/astro';
import { DEFAULT_CONTENT_TYPE, expandFields, folderFor } from '../core/config';
import { contentTypeFor } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { fieldsFromPages, missingFields } from '../core/infer';
import { dirname, join } from '../core/paths';
import { addTo, setAt } from '../core/jsonc';
import { languagesOf } from '../core/languages';
import { fileNameFor } from '../core/dataForm';
import { ownFolders, ownScripts, ownTypes, plainPath, type Raw, readSettings, removeType, renameType, SCRIPTS, TYPES, usesOfType, workspacePath } from '../core/settings';
import { type Suggestion, suggestFolders, typeFor } from '../core/setup';
import type { ContentType, Field, FrontMatterData, SettingsInfo, Site } from '../core/types';
import { Confirm } from './Confirm';
import type { ScriptEdit } from './SettingsView';
import { Fields } from './Fields';
import { FieldForm, FieldsEditor } from './FieldsEditor';
import { Extras, Select, Switch, Text } from './Form';
import { ImagesContext } from './images';

export interface PanelProps {
  site: Site;
  info: SettingsInfo;
  raw: Raw;
  collections: Collection[];
  /** What is in the settings files that can't be changed here. */
  elsewhere: Elsewhere;
  disabled: boolean;
  /** Without a file, the change is to the one that is open. */
  onEdit: (change: (text: string) => string, file?: string) => void;
  /** The file that is open, and every file a setting can be in: the main one first. */
  file: string;
  sources: Array<{ path: string; text: string; raw: Raw }>;
  /** The code of scripts that was changed and not saved, and how to keep that. */
  scripts: Record<string, ScriptEdit>;
  onScript: (path: string, edit: ScriptEdit | null) => void;
}
export interface Elsewhere {
  types: ContentType[];
  folders: Site['config']['folders'];
}

const KNOWN = ['name', 'fields', 'pageBundle', 'fileType', 'previewPath', 'filePrefix', 'slugTemplate', 'clearEmpty', 'template', 'isSubContent', 'allowAsSubContent'];
type Selected = { own: number } | { other: number };

export function TypesEditor(props: PanelProps) {
  const { site, info, raw, collections, elsewhere, disabled, onEdit } = props;
  const types = ownTypes(raw);
  // Without content types, Front Matter uses one of its own.
  const others = [...elsewhere.types, ...(types.length === 0 && elsewhere.types.length === 0 ? [{ ...DEFAULT_CONTENT_TYPE }] : [])];
  const [selected, setSelected] = useState<Selected>(types.length > 0 ? { own: 0 } : { other: 0 });
  const [adding, setAdding] = useState(false);
  const own = 'own' in selected ? types[selected.own] : undefined;
  const other = 'other' in selected ? others[selected.other] : undefined;
  const add = (type: ContentType) => {
    onEdit((t) => addTo(t, [TYPES], type));
    setSelected({ own: types.length });
    setAdding(false);
  };
  return (
    <div className="data">
      <div>
        <ul className="entries" aria-label="Page types">
          {types.map((t, i) => <li key={i}><button aria-pressed={!adding && 'own' in selected && selected.own === i} onClick={() => (setSelected({ own: i }), setAdding(false))}>{t.name || 'New page type'}</button></li>)}
          {others.map((t, i) => (
            <li key={`other-${i}`}>
              <button aria-pressed={!adding && 'other' in selected && selected.other === i} onClick={() => (setSelected({ other: i }), setAdding(false))}><Lock size={12} aria-label="Can’t be changed here:" /> {t.name}</button>
            </li>
          ))}
        </ul>
        <button className="button" disabled={disabled} onClick={() => setAdding(true)}><Plus size={14} /> Add</button>
      </div>
      {adding ? (
        <AddType names={[...types, ...others].map((t) => t.name)} suggestions={suggestFolders(info, collections, dirname(info.path))} onAdd={add} onClose={() => setAdding(false)} />
      ) : own ? (
        <TypeForm key={'own' in selected ? selected.own : ''} {...props} type={own} index={(selected as { own: number }).own} onGone={() => setSelected(types.length > 1 ? { own: 0 } : { other: 0 })} />
      ) : other && (
        <section className="sheet entry stack" aria-label={other.name}>
          <h2>{other.name}</h2>
          {elsewhere.types.length > 0 ? (
            <p className="notice">This page type is in another settings file of this site. For now only the ones in {info.path} can be changed here.</p>
          ) : (
            <div className="notice">
              Front Matter uses these fields for every page, because this site has no page types of its own.
              <div className="row"><button className="button" disabled={disabled} onClick={() => add(DEFAULT_CONTENT_TYPE)}>Make it your own</button></div>
            </div>
          )}
          <ul className="field-list">
            {expandFields(other.fields ?? [], site.config).map((f, i) => <li key={i} className="row"><strong>{f.title || f.name}</strong><span className="page-path">{f.name}</span><span className="muted">{f.type}</span></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

function AddType({ names, suggestions, onAdd, onClose }: { names: string[]; suggestions: Suggestion[]; onAdd: (type: ContentType) => void; onClose: () => void }) {
  return (
    <section className="sheet entry stack" aria-label="Add a page type">
      <div className="row"><h2 className="grow">Add a page type</h2><button className="button" onClick={onClose}>Cancel</button></div>
      <p className="hint">A page type is the form for a kind of page: which fields it has, and in what order.</p>
      <ul className="tiles">
        <li><button onClick={() => onAdd({ name: '', pageBundle: false, clearEmpty: true, fields: [{ title: 'Title', name: 'title', type: 'string', single: true, required: true }] })}><strong>Start empty</strong><span className="hint">With only a title.</span></button></li>
        <li><button onClick={() => onAdd({ ...DEFAULT_CONTENT_TYPE, name: names.includes('default') ? '' : 'default' })}><strong>The standard fields</strong><span className="hint">{DEFAULT_CONTENT_TYPE.fields.map((f) => f.title).join(', ')}.</span></button></li>
        {suggestions.filter((s) => s.from !== 'standard').map((s) => (
          <li key={s.path}><button onClick={() => onAdd(typeFor(s, names))}><strong>{s.title}</strong><Origin suggestion={s} /></button></li>
        ))}
      </ul>
    </section>
  );
}

/** Where the fields of a suggestion come from, and which. */
export function Origin({ suggestion: s }: { suggestion: Suggestion }) {
  return (
    <>
      <span className="hint">{s.from === 'astro' ? 'From your Astro collection' : s.from === 'pages' ? `From the pages in ${s.path}` : s.from === 'archetype' ? 'From what Hugo puts in a new page' : 'The standard fields'}: {s.fields.map((f) => f.title || f.name).join(', ')}.</span>
      {s.skipped.length > 0 && <span className="hint">Not possible in a form: {s.skipped.join(', ')}.</span>}
    </>
  );
}

function TypeForm({ site, info, raw, sources, collections, elsewhere, disabled, onEdit, type, index, onGone }: PanelProps & { type: ContentType; index: number; onGone: () => void }) {
  const [removing, setRemoving] = useState(false);
  /** The field next to the list. Without one, the form as writers see it is there. */
  const [at, setAtField] = useState<number | null>(null);
  const [uses] = useState(() => usesOfType(raw, index));
  const path = [TYPES, index];
  const text = (key: string) => (v: string) => onEdit((t) => setAt(t, [...path, key], v || undefined));
  const root = dirname(info.path);
  const fields = Array.isArray(type.fields) ? type.fields : [];
  const folders = ownFolders(raw).filter((f) => Array.isArray(f.contentTypes) && f.contentTypes.includes(type.name));
  const used = [...folders.map((f) => ({ title: String(f.title || f.path), path: join(root, plainPath(f.path)) ?? '' })), ...elsewhere.folders.filter((f) => f.contentTypes?.includes(type.name))];
  const paths = used.map((f) => f.path).join('\n');
  // The name pages know it by, also while it is being changed.
  const before = ownTypes(readSettings(info.text) ?? {}).map((t) => t.name);
  const saved = before.includes(type.name) ? type.name : before[index] ?? type.name;
  const behind = saved === type.name ? 0 : site.pages.filter((p) => named(p.head) === saved).length;

  const heads = useMemo(() => {
    const inside = paths ? paths.split('\n') : [];
    const pages = site.pages.filter((p) => inside.some((f) => p.path.startsWith(`${f}/`)) && inside.includes(folderFor(p.path, site.config)?.path ?? p.path.slice(0, p.path.lastIndexOf('/'))));
    const some = pages.length <= 150 ? pages : Array.from({ length: 150 }, (_, i) => pages[Math.floor((i * pages.length) / 150)]);
    return some.filter((p) => {
      const { data } = parseFile(p.head);
      return !data.fmContentType || data.fmContentType === saved;
    }).map((p) => p.head);
  }, [site, paths, saved]);
  const inPages = useMemo(() => fieldsFromPages(heads), [heads]);
  const collection = collections.find((c) => c.folder && paths.split('\n').includes(c.folder)) ?? collections.find((c) => c.name === type.name);
  const present = expandFields(fields, site.config);
  const fromAstro = missingFields(present, collection?.fields ?? []);
  const fromPages = missingFields([...present, ...fromAstro], inPages);

  return (
    <section className="sheet entry" aria-label={type.name || 'New page type'}>
      <div className="with-preview">
        <div className="stack">
          <div className="row top">
            <div className="grow"><Text label="Name" value={type.name} disabled={disabled} hint={used.length > 0 ? `Used for ${used.map((f) => f.title).join(', ')}.` : 'No folder uses this yet. Choose it for a folder under “Folders”.'} onChange={(v) => onEdit((t) => renameType(t, index, v, uses))} /></div>
            <button className="button" disabled={disabled} onClick={() => setRemoving(true)}>Delete…</button>
          </div>
          {behind > 0 && <p className="notice">{behind === 1 ? 'One page has' : `${behind} pages have`} “{saved}” written in {behind === 1 ? 'it' : 'them'}, as fmContentType. {behind === 1 ? 'It does' : 'They do'} not follow the new name, and get the default form.</p>}
          <h3>Fields</h3>
          <FieldsEditor fields={fields} path={[...path, 'fields']} taxonomies={site.config.customTaxonomy.map((t) => t.id)} translated={languagesOf(site.config).length > 1 ? [site.config.seo.titleField, site.config.seo.descriptionField] : undefined} disabled={disabled} onEdit={onEdit} open={at} onOpen={setAtField} />
          <Missing title={`Also in your Astro collection “${collection?.name}”`} fields={fromAstro} />
          <Missing title="Also used in these pages" fields={fromPages} />
          <h3>New pages</h3>
          <div className="pair">
            <Select label="File type" value={(type.fileType ?? '').replace(/^\./, '')} disabled={disabled} options={fileTypes(type.fileType, 'As under “Basics”')} onChange={text('fileType')} />
            <Text label="Address on the site" code placeholder="As under “Basics”" value={type.previewPath} disabled={disabled} hint="The part before the name of the page, such as blog. For the preview." onChange={text('previewPath')} />
            <Prefix value={type.filePrefix} inherit="As the folder" disabled={disabled} onChange={(v) => onEdit((t) => setAt(t, [...path, 'filePrefix'], v))} />
          </div>
          <Switch label="Every page in its own folder" hint="With the text in index.md, so images can be next to it." checked={!!type.pageBundle} disabled={disabled} onChange={(on) => onEdit((t) => setAt(t, [...path, 'pageBundle'], on))} />
          <Switch label="Leave empty fields out of the page" checked={!!type.clearEmpty} disabled={disabled} onChange={(on) => onEdit((t) => setAt(t, [...path, 'clearEmpty'], on || undefined))} />
          <div className="pair">
            <Select
              label="Inside the folder of another page" value={type.isSubContent ? 'always' : type.allowAsSubContent ? 'may' : ''} disabled={disabled}
              options={[['', 'No'], ['may', 'It can be, you choose for each page'], ['always', 'Always']]} hint="For a page that belongs to another one, such as a chapter."
              onChange={(v) => onEdit((t) => setAt(setAt(t, [...path, 'isSubContent'], v === 'always' || undefined), [...path, 'allowAsSubContent'], v === 'may' || undefined))}
            />
            <Text
              label="Start with the text of" code placeholder="Nothing" value={plainPath(type.template)} disabled={disabled} pick={{ kind: 'file', extensions: ['md', 'mdx', 'markdown'] }}
              options={site.templates.map((t) => (root ? t.slice(root.length + 1) : t))} hint="A file whose text every new page of this type begins with." onChange={(v) => onEdit((t) => setAt(t, [...path, 'template'], v ? workspacePath(v) : undefined))}
            />
            {site.local && <AfterScript type={type} path={path} sources={sources} disabled={disabled} onEdit={onEdit} />}
          </div>
          <Extras value={type} known={[...(site.local ? ['postScript'] : []), ...(type.slugTemplate ? KNOWN.filter((k) => k !== 'slugTemplate') : KNOWN)]} />
        </div>
        {at !== null && fields[at] ? (
          <section key={at} className="form-preview" aria-label={fields[at].title || fields[at].name || 'New field'}>
            <div className="row"><h3 className="grow">{fields[at].title || fields[at].name || 'New field'}</h3><button className="button" onClick={() => setAtField(null)}>Done</button></div>
            <FieldForm field={fields[at]} path={[...path, 'fields', at]} siblings={fields.filter((_, n) => n !== at)} taxonomies={site.config.customTaxonomy.map((t) => t.id)} translated={languagesOf(site.config).length > 1 ? [site.config.seo.titleField, site.config.seo.descriptionField] : undefined} disabled={disabled} onEdit={onEdit} />
          </section>
        ) : <FormPreview site={site} fields={present} />}
      </div>
      {removing && (
        <Confirm title={`Delete “${type.name}”?`} action="Delete" onClose={() => setRemoving(false)} onConfirm={async () => (onEdit((t) => removeType(t, index)), onGone())}>
          <Usage site={site} name={saved} folders={used.map((f) => f.title)} />
        </Confirm>
      )}
    </section>
  );

  function Missing({ title, fields: list }: { title: string; fields: Field[] }) {
    return list.length === 0 ? null : (
      <div className="notice" role="group" aria-label={title}>
        {title}:
        <div className="row">
          {list.map((f) => <button key={f.name} className="button" disabled={disabled} onClick={() => onEdit((t) => addTo(t, [...path, 'fields'], f))}><Plus size={14} /> {f.title || f.name}</button>)}
          {list.length > 2 && <button className="link" disabled={disabled} onClick={() => onEdit((t) => list.reduce((x, f) => addTo(x, [...path, 'fields'], f), t))}>Add all</button>}
        </div>
      </div>
    );
  }
}

/** The script that runs for each new page of this type. It is found by its id, which one that
 *  has none yet gets when it is chosen. */
function AfterScript({ type, path, sources, disabled, onEdit }: Pick<PanelProps, 'sources' | 'disabled' | 'onEdit'> & { type: ContentType; path: Array<string | number> }) {
  const scripts = sources.flatMap((s) => ownScripts(s.raw).map((raw, index) => ({ from: s.path, index, id: String(raw.id ?? ''), title: String(raw.title || raw.script || ''), kind: String(raw.type ?? 'content') }))).filter((s) => s.kind === 'content' && s.title);
  const key = (s: (typeof scripts)[number]) => s.id || `${s.from} ${s.index}`;
  const now = type.postScript ?? '';
  if (scripts.length === 0 && !now) {
    return null;
  }
  const choose = (v: string) => {
    const script = scripts.find((s) => key(s) === v);
    let id = script?.id;
    if (script && !id) {
      const base = fileNameFor(script.title);
      id = base;
      for (let n = 2; scripts.some((s) => s.id === id); n++) {
        id = `${base}-${n}`;
      }
      onEdit((t) => setAt(t, [SCRIPTS, script.index, 'id'], id), script.from);
    }
    onEdit((t) => setAt(t, [...path, 'postScript'], id || undefined));
  };
  return (
    <Select
      label="Run a script for each new page" value={now} disabled={disabled} hint="It runs once, right after the page is made."
      options={[['', 'None'], ...scripts.map((s): [string, string] => [key(s), s.title]), ...(now && !scripts.some((s) => s.id === now) ? [[now, `${now} (not found)`] as [string, string]] : [])]} onChange={choose}
    />
  );
}

const named = (head: string) => /^fmContentType:\s*["']?(.*?)["']?\s*$/m.exec(head)?.[1];

function Usage({ site, name, folders }: { site: Site; name: string; folders: string[] }) {
  const count = useMemo(() => site.pages.filter((p) => contentTypeFor(parseFile(p.head).data, p.path, site.config).name === name).length, [site, name]);
  return (
    <>
      <p>{count === 0 ? 'No page uses it.' : `${count} ${count === 1 ? 'page uses' : 'pages use'} it. The pages stay as they are, but get another form.`}</p>
      {folders.length > 0 && <p>It is also taken off {folders.join(', ')}.</p>}
    </>
  );
}

/** The form as writers get it. What is filled in goes nowhere. */
function FormPreview({ site, fields }: { site: Site; fields: Field[] }) {
  const [data, setData] = useState<FrontMatterData>({});
  const images = { urlFor: () => null, choose: () => {}, add: () => Promise.reject(new Error('This is only an example.')) };
  return (
    <aside className="form-preview" aria-label="Example of the form">
      <h3>What writers see</h3>
      <div className="fields">
        <ImagesContext.Provider value={images}>
          <Fields key={JSON.stringify(fields.map((f) => [f.name, f.type, f.multiple]))} fields={fields} data={data} config={site.config} disabled={false} onChange={(name, v) => setData((d) => ({ ...d, [name]: v }))} />
        </ImagesContext.Provider>
      </div>
    </aside>
  );
}

export const fileTypes = (current: string | undefined, inherit?: string): Array<[string, string]> => [
  ...(inherit ? [['', inherit] as [string, string]] : []), ['md', 'Markdown (.md)'], ['mdx', 'MDX (.mdx)'],
  ...(current && !['md', 'mdx'].includes(current.replace(/^\./, '')) ? [[current.replace(/^\./, ''), current] as [string, string]] : []),
];

const DATE = '{{date|yyyy-MM-dd}}';
/** What file names start with: nothing is something else than not saying it. */
export function Prefix({ value, inherit, disabled, onChange }: { value: unknown; inherit: string; disabled: boolean; onChange: (value: string | undefined) => void }) {
  const kind = value === undefined || value === null ? '' : value === '' ? 'none' : value === DATE ? 'date' : 'own';
  const [own, setOwn] = useState(kind === 'own');
  return (
    <>
      <Select
        label="File names start with"
        value={own ? 'own' : kind}
        disabled={disabled}
        options={[['', inherit], ['none', 'Nothing'], ['date', 'The date, like 2026-12-24'], ['own', 'Something else']]}
        onChange={(v) => {
          setOwn(v === 'own');
          onChange(v === '' ? undefined : v === 'none' ? '' : v === 'date' ? DATE : String(value || DATE));
        }}
      />
      {own && <Text label="Start of file names" code value={value} disabled={disabled} hint="A text, or a date such as {{date|yyyy}}." onChange={(v) => onChange(v)} />}
    </>
  );
}
