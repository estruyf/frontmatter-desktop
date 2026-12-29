// Making a data file, or changing its fields: pick what you want to fill in, and see the form
// next to it. The settings and the file itself are written when it is saved.

import { AlignLeft, CalendarDays, Hash, Image as ImageIcon, Layers, Link2, List, Lock, type LucideIcon, Plus, Settings2, SquareStack, ToggleRight, Type } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type Entry, readData, writeData } from '../core/data';
import { addDataFile, camel, changeDataFile, type DataField, dataFolder, type DataForm, type DataKind, fieldsOf, fileNameFor, forgetDataFile, guessSchema, labelField, labelFields, misfits, moveValues, newField, objectSchema, placeOfData, problemsOf, refusePath, sourcesOf, STARTS, titleOf } from '../core/dataForm';
import { titleFor } from '../core/infer';
import { basename, dirname, extname } from '../core/paths';
import type { DataFile, FileChange, Schema, SettingsInfo, Site } from '../core/types';
import { type ApiError, getPage, getSettings, saveFiles, saveSettings } from './api';
import { Confirm } from './Confirm';
import { ItemButtons, Select, Switch, Text } from './Form';
import { SchemaField } from './SchemaForm';
import { type Saved, shaOf } from './site';

/** What is being made, kept while looking at another screen. */
export interface DataDraft {
  form: DataForm;
  /** The one whose fields are changed; none for a new one. */
  file?: DataFile;
  /** A file that is there already and gets a form. */
  adopt?: string;
  /** Where the new file goes, once someone chose that. */
  path?: string;
  /** Something to start from was chosen. */
  chosen: boolean;
  before?: Schema;
  /** What is in the file now. */
  value?: unknown[] | Entry;
}

export const newDraft = (): DataDraft => ({ form: { title: '', single: false, fields: [] }, chosen: false });
export const draftOf = (file: DataFile, schema: Schema, value: unknown[] | Entry): DataDraft => {
  const fields = fieldsOf(schema);
  return { form: { title: file.title, single: !Array.isArray(value), fields, label: fields.find((f) => f.name === file.labelField)?.id ?? file.labelField }, file, chosen: true, before: schema, value };
};

const KINDS: Array<{ kind: DataKind; many?: boolean; label: string; icon: LucideIcon }> = [
  { kind: 'text', label: 'Text', icon: Type },
  { kind: 'long', label: 'Long text', icon: AlignLeft },
  { kind: 'number', label: 'Number', icon: Hash },
  { kind: 'boolean', label: 'Yes or no', icon: ToggleRight },
  { kind: 'choice', label: 'Choice', icon: List },
  { kind: 'date', label: 'Date', icon: CalendarDays },
  { kind: 'link', label: 'Link', icon: Link2 },
  { kind: 'image', label: 'Image', icon: ImageIcon },
  { kind: 'group', label: 'Group', icon: SquareStack },
  { kind: 'group', many: true, label: 'Repeating group', icon: Layers },
];
/** Groups inside groups, up to where a form is still readable. */
const DEPTH = 3;

interface Props {
  site: Site;
  draft: DataDraft;
  setDraft: (change: (d: DataDraft) => DataDraft) => void;
  onSettings: (path: string, text: string) => Promise<void>;
  onSaved: Saved;
  toSettings?: () => void;
  /** Without it, there is nothing to go back to. `done`: what is shown next. */
  onClose?: (done?: { file?: string; status: string }) => void;
}

export function DataBuilder({ site, draft, setDraft, onSettings, onSaved, toSettings, onClose }: Props) {
  const { form, file, adopt } = draft;
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  const notice = useRef<HTMLDivElement>(null);
  const [first] = useState(() => JSON.stringify(form));
  useEffect(() => {
    let current = true;
    getSettings(site).then((i) => current && setInfo(i), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (change: Partial<DataForm>) => setDraft((d) => ({ ...d, form: { ...d.form, ...change } }));
  const root = info ? dirname(info.path) : '';
  const place = useMemo(() => (info && file ? placeOfData(sourcesOf(info), file, site.config, root) : null), [info, file, site.config, root]);
  const path = adopt ?? draft.path ?? (info ? freePath(info, site, form.title) : '');
  const schema = useMemo(() => objectSchema(form.fields, draft.before), [form.fields, draft.before]);
  const problems = [
    ...(form.title.trim() || place?.shared === 'folder' ? [] : ['Give it a name.']),
    ...problemsOf(form.fields),
    ...(file || adopt || !info ? [] : [refusePath(path, root)].filter((p) => p !== null)),
  ];
  // Values that were filled in, and that the form as it is now has no place for.
  const odd = useMemo(() => {
    const all = draft.value === undefined ? [] : Array.isArray(draft.value) ? draft.value : [draft.value];
    return all.filter((e) => misfits(moveValues(e, form.fields), schema)).length;
  }, [draft.value, form.fields, schema]);
  useEffect(() => {
    if (tried) {
      notice.current?.focus();
    }
  }, [tried]);

  const adoptFile = async (at: string) => {
    setError('');
    const type = { id: '', title: '', file: at, fileType: extname(at) === 'json' ? 'json' as const : 'yaml' as const };
    try {
      const { value, problem } = readData((await getPage(site, at)).text, type);
      const guessed = Array.isArray(value) ? guessSchema(value).items : guessSchema(value);
      if (problem || (Array.isArray(value) && value.some((v) => !v || typeof v !== 'object' || Array.isArray(v)))) {
        throw new Error(problem ?? `“${at}” is a list without fields, such as a list of words. That can’t have a form.`);
      }
      setDraft(() => ({ form: { title: titleFor(basename(at).replace(/\.[^.]+$/, '')), single: !Array.isArray(value), fields: fieldsOf(guessed) }, adopt: at, chosen: true, value }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async () => {
    if (problems.length > 0) {
      setTried(true);
      notice.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Read again, so that a change someone made in the meantime is not undone.
      const now = await getSettings(site);
      const shaIn = (p: string) => (p === now.path ? now.sha : now.others?.find((o) => o.path === p)?.sha ?? null);
      if (file) {
        const at = placeOfData(sourcesOf(now), file, site.config, dirname(now.path));
        if (!at) {
          throw new Error('The settings of this file are in a place that can’t be changed from here.');
        }
        // First what was filled in. When the settings then fail, trying again does no harm.
        const moved: FileChange[] = [];
        for (const target of at.files.filter((d) => shaOf(site, d.file))) {
          const page = await getPage(site, target.file);
          const read = readData(page.text, target);
          const next = moveValues(read.value, form.fields);
          if (!read.problem && JSON.stringify(next) !== JSON.stringify(read.value)) {
            moved.push({ path: target.file, baseSha: page.sha, content: writeData(page.text, next, target) });
          }
        }
        if (moved.length > 0) {
          onSaved(moved, (await saveFiles(site, moved, `Update ${file.title}`)).shas);
        }
        for (const s of changeDataFile(at, form, draft.before)) {
          await saveSettings(site, { path: s.path, sha: shaIn(s.path) }, s.text, `Change the fields of ${form.title}`);
          await onSettings(s.path, s.text);
        }
        onClose?.({ file: file.file, status: 'The fields are saved.' });
        return;
      }
      if (!adopt && await getPage(site, path).then(() => true, (e: ApiError) => { if (e.status !== 404) { throw e; } return false; })) {
        throw new Error(`There already is a file “${path}”. Choose another name under “Where it is kept”.`);
      }
      const added = addDataFile(now, form, path);
      await saveSettings(site, { path: added.path, sha: shaIn(added.path) }, added.text, `Add ${form.title}`);
      await onSettings(added.path, added.text);
      if (!adopt) {
        const files: FileChange[] = [{ path, baseSha: null, content: form.single ? '{}\n' : '[]\n' }];
        // It is also made when the first entry is saved, so this may fail.
        await saveFiles(site, files, `Add ${form.title}`).then(({ shas }) => onSaved(files, shas), () => {});
      }
      onClose?.({ file: path, status: adopt ? 'It has a form now.' : 'It is made. Fill in the first one.' });
    } catch (e) {
      setError((e as ApiError).status === 409 ? 'Someone changed this at the same time. Try it again.' : (e as Error).message);
      setBusy(false);
    }
  };

  const close = () => (JSON.stringify(form) === first || !draft.chosen || confirm('Leave without saving these fields?')) && onClose?.();
  const heading = (
    <div className="list-head">
      <h1>{file ? `Fields of ${file.title}` : 'New site data'}</h1>
      <span role="status" className="muted">{busy ? 'Saving…' : ''}</span>
      {draft.chosen && !file && <button className="button" disabled={busy} onClick={() => (JSON.stringify(form) === first || confirm('Start again, and lose these fields?')) && (setTried(false), setDraft(newDraft))}>Start again</button>}
      {onClose && <button className="button" disabled={busy} onClick={close}>Cancel</button>}
      {draft.chosen && <button className="button primary" disabled={busy || !info || !!toSettings || (!!file && !place)} onClick={() => void save()}>{file ? 'Save the fields' : adopt ? 'Use this form' : 'Create'}</button>}
    </div>
  );
  const wrong = error && <p className="notice bad" role="alert">{error}</p>;

  if (!draft.chosen) {
    const known = site.config.dataFiles.map((d) => d.file);
    const there = info?.data.filter((d) => !known.includes(d)) ?? [];
    const start = (form: DataForm) => setDraft(() => ({ form, chosen: true }));
    return (
      <main className="list data-start">
        {heading}
        {wrong}
        <p>Site data is for what is not a page: a menu, the people of a team, your talks. You choose what there is to fill in, and get a form for it. Your site can then show it.</p>
        <h2>Start with</h2>
        <ul className="tiles">
          <li><button onClick={() => start({ title: '', single: false, fields: [newField('text')] })}><strong><Plus size={16} aria-hidden /> Something of your own</strong><span className="hint">Choose every field yourself.</span></button></li>
          {STARTS.map((s) => <li key={s.title}><button onClick={() => start({ title: s.title, single: !!s.single, fields: s.fields() })}><strong>{s.title}</strong><span className="hint">{s.hint}</span><span className="hint">{s.fields().map(titleOf).join(', ')}</span></button></li>)}
        </ul>
        {there.length > 0 && (
          <>
            <h2>Already in your site</h2>
            <p className="hint">These files have data, but no form yet. Choose one, and its fields are worked out for you.</p>
            <ul className="files-there">{there.map((p) => <li key={p}><button className="button code" onClick={() => void adoptFile(p)}>{p}</button></li>)}</ul>
          </>
        )}
      </main>
    );
  }

  const labels = labelFields(form.fields);
  const label = form.fields.find((f) => f.name && f.name === labelField(form.fields, form.label))?.id ?? '';
  return (
    <main className="list data-builder">
      {heading}
      {wrong}
      {toSettings && <div className="notice row wrap"><span className="grow">There are changes under Site settings that are not saved. Save or discard those first.</span><button className="button" onClick={toSettings}>Go there</button></div>}
      {file && info && !place && <p className="notice bad">The settings of this file are in a place that can’t be changed from here, such as another website.</p>}
      {place?.shared && <p className="notice">{place.files.length === 1 ? 'This form is shared: other files can use it too.' : `This form is for ${place.files.length} files: ${place.files.map((f) => f.title).join(', ')}. They all change with it.`}</p>}
      {tried && problems.length > 0 && <div ref={notice} tabIndex={-1} className="notice bad" role="group" aria-label="Problems">This has to be right first:<ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      {odd > 0 && <p className="notice">{odd === 1 ? 'One entry has something' : `${odd} entries have something`} in it that doesn’t fit these fields. It stays in the file, but you can’t change it in the form.</p>}
      <div className="with-preview">
        <div className="stack">
          {place?.shared !== 'folder' && <Text label="Name" placeholder="Such as Team or Talks" value={form.title} disabled={busy} onChange={(title) => set({ title })} />}
          {!file && !adopt && (
            <fieldset className="plain ways-to-keep">
              <legend className="label">What goes in it?</legend>
              <label><input type="radio" name="data-single" checked={!form.single} onChange={() => set({ single: false })} /><span><strong>A list</strong><span className="hint">Any number of entries, each with these fields. Like people, or talks.</span></span></label>
              <label><input type="radio" name="data-single" checked={form.single} onChange={() => set({ single: true })} /><span><strong>One set</strong><span className="hint">These fields once. Like your contact details.</span></span></label>
            </fieldset>
          )}
          <h2>Fields</h2>
          <FieldRows fields={form.fields} disabled={busy} depth={1} onChange={(fields) => set({ fields })} />
          {!form.single && labels.length > 1 && <Select label="Shown in the list" hint="Which field you recognize an entry by." value={label} disabled={busy} options={labels.map((f): [string, string] => [f.id, titleOf(f)])} onChange={(v) => set({ label: v })} />}
          {file || adopt ? <p className="hint">Kept in <span className="page-path">{file?.file ?? adopt}</span></p> : (
            <details className="where-kept">
              <summary>Where it is kept <span className="page-path">{path}</span></summary>
              <Text label="File in your site" code value={path} disabled={busy} hint="Ends with .json or .yml. This is what your site reads." onChange={(v) => setDraft((d) => ({ ...d, path: v.trim() || undefined }))} />
            </details>
          )}
          {file && place && !place.shared && <div><button className="button" disabled={busy || !!toSettings} onClick={() => setRemoving(true)}>Take off this list…</button></div>}
        </div>
        <Example key={shapeOf(form.fields)} fields={form.fields} single={form.single} title={form.title} />
      </div>
      {removing && place && (
        <Confirm
          title={`Take “${file!.title}” off the list?`} action="Take off" onClose={() => setRemoving(false)}
          onConfirm={async () => {
            const now = await getSettings(site);
            const at = placeOfData(sourcesOf(now), file!, site.config, dirname(now.path));
            if (at) {
              const text = forgetDataFile(at);
              await saveSettings(site, { path: at.source.path, sha: at.source.path === now.path ? now.sha : now.others!.find((o) => o.path === at.source.path)!.sha }, text, `Remove ${file!.title}`);
              await onSettings(at.source.path, text);
            }
            onClose?.({ status: `“${file!.title}” is off the list.` });
          }}
        >
          <p>Its form goes. The file <span className="page-path">{file!.file}</span> stays, with everything in it, so your site still works.</p>
        </Confirm>
      )}
    </main>
  );
}

/** A path for a new file that is not taken. */
function freePath(info: SettingsInfo, site: Site, title: string): string {
  const folder = dataFolder(info, site.config);
  const taken = [...info.data, ...site.config.dataFiles.map((d) => d.file)];
  const at = (n: number) => `${folder && `${folder}/`}${fileNameFor(title)}${n > 1 ? `-${n}` : ''}.json`;
  let n = 1;
  while (taken.includes(at(n))) {
    n++;
  }
  return at(n);
}

function FieldRows({ fields, disabled, depth, inside, onChange }: { fields: DataField[]; disabled: boolean; depth: number; inside?: string; onChange: (fields: DataField[]) => void }) {
  /** The one that was just added, to type its name at once. */
  const [added, setAdded] = useState('');
  const [picking, setPicking] = useState(false);
  const put = (i: number, change: Partial<DataField>) => onChange(fields.map((f, n) => (n === i ? { ...f, ...change } : f)));
  const add = (kind: DataKind, many = false) => {
    const field = newField(kind, { many });
    setAdded(field.id);
    setPicking(false);
    onChange([...fields, field]);
  };
  return (
    <div className="stack tight" role="group" aria-label={inside ? `Fields in ${inside}` : 'Fields'}>
      {fields.length > 0 && (
        <ul className="build-fields">
          {fields.map((f, i) => (
            <FieldRow
              key={f.id} field={f} index={i} count={fields.length} disabled={disabled} depth={depth} focus={f.id === added}
              onChange={(change) => put(i, change)}
              onMove={(by) => {
                const next = [...fields];
                [next[i], next[i + by]] = [next[i + by], next[i]];
                onChange(next);
              }}
              onDelete={() => (!f.was || confirm(`Delete the field “${titleOf(f)}”? What was filled in stays in the file.`)) && onChange(fields.filter((_, n) => n !== i))}
            />
          ))}
        </ul>
      )}
      {inside && !picking ? (
        <div><button type="button" className="button" aria-expanded={false} disabled={disabled} onClick={() => setPicking(true)}><Plus size={14} aria-hidden /> Add a field to {inside}</button></div>
      ) : (
        <div className="kinds" role="group" aria-label={inside ? `Add a field to ${inside}` : 'Add a field'}>
          <span className="hint">{inside ? `Add a field to ${inside}` : 'Add a field'}</span>
          {KINDS.filter((k) => k.kind !== 'group' || depth < DEPTH).map(({ kind, many, label, icon: Icon }) => <button key={label} type="button" className="button" disabled={disabled} onClick={() => add(kind, many)}><Icon size={15} aria-hidden /> {label}</button>)}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  field: DataField;
  index: number;
  count: number;
  disabled: boolean;
  depth: number;
  focus: boolean;
  onChange: (change: Partial<DataField>) => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
}

function FieldRow({ field: f, index, count, disabled, depth, focus, onChange, onMove, onDelete }: RowProps) {
  const [open, setOpen] = useState(false);
  const other = f.kind === 'other';
  const name = titleOf(f) || 'New field';
  const Icon = other ? Lock : KINDS.find((k) => k.kind === f.kind && !!k.many === (f.kind === 'group' && f.many))!.icon;
  const options: Array<[string, string]> = other ? [['other', 'Something special']] : KINDS.filter((k) => !k.many && (k.kind !== 'group' || depth < DEPTH || f.kind === 'group')).map((k) => [k.kind, k.label]);
  const about = [f.required && 'required', f.many && 'more than one', f.description && 'explained'].filter(Boolean).join(', ');
  return (
    <li role="group" aria-label={name}>
      <div className="row build-field">
        <Icon size={17} aria-hidden />
        <input
          aria-label="Name of the field" placeholder={f.name ? titleFor(f.name) : 'What is it called?'} value={f.title} disabled={disabled} autoFocus={focus}
          onChange={(e) => onChange({ title: e.target.value, ...(!f.named && { name: camel(e.target.value) }) })}
        />
        <select aria-label={`Kind of ${name}`} value={f.kind} disabled={disabled || other} onChange={(e) => onChange({ kind: e.target.value as DataKind, ...(e.target.value === 'boolean' && { many: false, required: false }) })}>
          {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <button type="button" className="ghost" aria-expanded={open} aria-label={`Options of ${name}`} title="Options" onClick={() => setOpen(!open)}><Settings2 size={16} /></button>
        <ItemButtons name={name} index={index} count={count} disabled={disabled} onMove={onMove} onDelete={onDelete} />
      </div>
      {about && !open && <p className="hint build-about">{about.charAt(0).toUpperCase() + about.slice(1)}</p>}
      {f.kind === 'choice' && (
        <div className="build-more"><Text label="To choose from" long placeholder={'One on each line'} value={f.choices.join('\n')} disabled={disabled} onChange={(v) => onChange({ choices: v.split('\n') })} /></div>
      )}
      {open && (
        <div className="build-more stack">
          {other && <p className="hint">This field was set up by hand in a way that this screen doesn’t know. It is left as it is.</p>}
          {!other && (
            <div className="switches">
              {f.kind !== 'boolean' && <Switch label="Required" checked={f.required} disabled={disabled} onChange={(required) => onChange({ required })} />}
              {f.kind !== 'boolean' && <Switch label="More than one" checked={f.many} disabled={disabled} onChange={(many) => onChange({ many })} />}
            </div>
          )}
          <div className="pair">
            <Text label="Explanation" placeholder="Shown under the field" value={f.description} disabled={disabled} onChange={(description) => onChange({ description })} />
            <Text label="Name in the file" code value={f.name} disabled={disabled} hint={f.was && f.name !== f.was ? 'What is filled in moves along. Your site has to use the new name too.' : 'What your site reads.'} onChange={(v) => onChange({ name: v.trim(), named: v.trim() !== '' })} />
          </div>
        </div>
      )}
      {f.kind === 'group' && <div className="build-inside"><FieldRows fields={f.fields} disabled={disabled} depth={depth + 1} inside={name} onChange={(fields) => onChange({ fields })} /></div>}
    </li>
  );
}

/** Fields that have no name yet are in the example too. */
const shown = (fields: DataField[]): DataField[] => fields.map((f) => ({ ...f, name: f.name || f.id, title: titleOf(f) || 'New field', fields: shown(f.fields) }));
const shapeOf = (fields: DataField[]): string => fields.map((f) => `${f.id} ${f.name} ${f.kind} ${f.many} (${shapeOf(f.fields)})`).join();

/** The form as it will be. What is filled in goes nowhere. */
function Example({ fields, single, title }: { fields: DataField[]; single: boolean; title: string }) {
  // A list shows one of its items, or nobody sees what is in it.
  const start = (list: DataField[]): Entry => Object.fromEntries(shown(list).filter((f) => f.kind === 'group').map((f) => [f.name, f.many ? [start(f.fields)] : start(f.fields)]));
  const [value, setValue] = useState<unknown>(() => start(fields));
  return (
    <aside className="form-preview" aria-label="Example of the form">
      <h3>What you fill in</h3>
      <p className="hint">{single ? `An example of ${title || 'the form'}.` : `An example of one entry${title ? ` in ${title}` : ''}.`}</p>
      {fields.length === 0 ? <p className="hint">Add a field, and you see here what there is to fill in.</p> : <SchemaField schema={objectSchema(shown(fields))} value={value} disabled={false} onChange={setValue} />}
    </aside>
  );
}
