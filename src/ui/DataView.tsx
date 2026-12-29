import { ListPlus, Plus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { emptyValue, type Entry, labelOf, readData, writeData } from '../core/data';
import { guessSchema } from '../core/dataForm';
import type { DataFile, FileChange, Site } from '../core/types';
import { type ApiError, getPage, saveFiles } from './api';
import { DataBuilder, type DataDraft, draftOf, newDraft } from './DataBuilder';
import { ItemButtons } from './Form';
import { DataImages, SchemaField } from './SchemaForm';
import { type Saved, shaOf } from './site';

interface Props {
  site: Site;
  onSaved: Saved;
  /** The edits that were left here, to go on with. */
  kept: DataEdit | null;
  /** Called with every edit, and with null when there are none, so that they outlive this screen. */
  onEdit: (edit: DataEdit | null) => void;
  /** The data file that is being made or whose fields are changed, if any. */
  draft: DataDraft | null;
  setDraft: (change: (d: DataDraft | null) => DataDraft | null) => void;
  /** Resolves when the site uses the new settings. */
  onSettings: (path: string, text: string) => Promise<void>;
  /** The settings have changes that are not saved: goes there. */
  toSettings?: () => void;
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

export function DataView({ site, onSaved, kept: before, onEdit, draft, setDraft, onSettings, toSettings }: Props) {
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
  const guessed = useMemo(() => (loaded && !loaded.file.schema ? (Array.isArray(loaded.value) ? guessSchema(loaded.value).items : guessSchema(loaded.value)) : undefined), [loaded]);

  const list = useRef<HTMLUListElement>(null);
  const form = useRef<HTMLElement>(null);
  // The list and the page each scroll: what was chosen is in sight in one, and starts at its top in the other.
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    if (form.current && form.current.getBoundingClientRect().top < 0) {
      form.current.scrollIntoView();
    }
  }, [selected]);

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

  // The settings of a site can name any file, so only the app on a computer lets you change these.
  const canBuild = !!site.local && site.canPush;
  if (canBuild && (draft || dataFiles.length === 0)) {
    return (
      <DataBuilder
        site={site} draft={draft ?? newDraft()} setDraft={(change) => setDraft((d) => change(d ?? newDraft()))} onSettings={onSettings} onSaved={onSaved} toSettings={toSettings}
        onClose={dataFiles.length === 0 && !draft?.chosen ? undefined : (done) => {
          setDraft(() => null);
          if (done) {
            setSelected(0);
            setStatus(done.status);
            setWanted(done.file ?? dataFiles.find((d) => d.file !== wanted)?.file ?? '');
            setAttempt((n) => n + 1);
          }
        }}
      />
    );
  }
  if (dataFiles.length === 0) {
    return (
      <main className="list">
        <div className="list-head"><h1>Site data</h1></div>
        <p className="hint">This site has no data files. These hold things like a menu or the people of a team. They are made in the Front Matter app on your computer.</p>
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
      {(dataFiles.length > 1 || canBuild) && (
        <div className="tabs" role="group" aria-label="File">
          {dataFiles.map((d) => <button key={d.file} aria-pressed={d.file === wanted} onClick={() => d.file !== wanted && leave() && (setStatus(''), setWanted(d.file))}>{d.title}</button>)}
          {canBuild && <button className="add" onClick={() => leave() && setDraft(() => newDraft())}><ListPlus size={16} aria-hidden /> New site data</button>}
        </div>
      )}
      {file && (
        <div className="row data-about">
          <p className="page-path">{file.file}</p>
          {canBuild && loaded && !loaded.problem && schema && <button className="button" onClick={() => leave() && setDraft(() => draftOf(loaded.file, schema, loaded.value))}><SlidersHorizontal size={15} aria-hidden /> Change the fields</button>}
        </div>
      )}
      {error && <div className="notice bad" role="alert">{error} <button className="link" onClick={() => leave() && setAttempt((n) => n + 1)}>Load it again</button></div>}
      {!loaded ? !error && <p className="hint" role="status">Opening…</p> : loaded.problem ? <p className="notice bad">{loaded.problem}</p> : (
        <DataImages site={site} file={loaded.file.file} onSaved={onSaved}>
        <div className="data">
          {entries && (
            <div>
              <ul className="entries" ref={list}>
                {entries.map((e, i) => <li key={i}><button title={labelOf(e, loaded.file, i)} aria-pressed={i === selected} onClick={() => setSelected(i)}>{labelOf(e, loaded.file, i)}</button></li>)}
              </ul>
              <button className="button" disabled={disabled} onClick={() => (update([...entries, emptyValue(schema ?? { type: 'object' }) ?? '']), setSelected(entries.length))}><Plus size={14} /> Add</button>
            </div>
          )}
          {entry !== undefined && (
            <section ref={form} className="sheet entry" aria-label="Entry" key={`${loaded.file.file}-${selected}`}>
              {entries && (
                <div className="row end">
                  <ItemButtons name="entry" index={selected} count={entries.length} disabled={disabled} onMove={move} onDelete={() => (update(entries.filter((_, i) => i !== selected)), setSelected(Math.max(0, selected - 1)))} />
                </div>
              )}
              <SchemaField schema={schema ?? guessSchema([entry]).items!} value={entry} disabled={disabled} onChange={setEntry} />
            </section>
          )}
          {entries?.length === 0 && <p className="hint">Nothing in here yet. Add the first one.</p>}
        </div>
        </DataImages>
      )}
    </main>
  );
}
