import { useEffect, useMemo, useRef, useState } from 'react';
import type { Collection } from '../core/astro';
import { dirname, isInside, join } from '../core/paths';
import { changedLines, findProblems, ownFolders, ownSnippets, ownTypes, plainPath, readSettings } from '../core/settings';
import type { SettingsInfo, Site } from '../core/types';
import { type ApiError, getSettings, saveSettings } from './api';
import { FoldersEditor } from './FoldersEditor';
import { Diff } from './Form';
import { GeneralEditor } from './GeneralEditor';
import { SnippetsEditor } from './SnippetsEditor';
import { type Elsewhere, type PanelProps, TypesEditor } from './TypesEditor';

/** The settings that are open, kept while looking at other parts of the site. */
export interface OpenSettings {
  info: SettingsInfo;
  text: string;
}

interface Props {
  site: Site;
  open: OpenSettings | null;
  setOpen: (change: (o: OpenSettings | null) => OpenSettings | null) => void;
  /** Resolves when the site uses the new settings. */
  onSaved: (path: string, text: string) => Promise<void>;
}

const PANELS = [['types', 'Content types', TypesEditor], ['folders', 'Folders', FoldersEditor], ['snippets', 'Snippets', SnippetsEditor], ['general', 'General', GeneralEditor]] as const;

export function SettingsView({ site, open, setOpen, onSaved }: Props) {
  const [panel, setPanel] = useState<(typeof PANELS)[number][0]>('types');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [collections, setCollections] = useState<Collection[]>([]);

  useEffect(() => {
    if (open) {
      return;
    }
    let current = true;
    setError('');
    getSettings(site).then((info) => current && setOpen(() => ({ info, text: info.text })), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [attempt, !open]); // eslint-disable-line react-hooks/exhaustive-deps

  const info = open?.info;
  useEffect(() => {
    let current = true;
    void collectionsOf(info).then((c) => current && setCollections(c));
    return () => {
      current = false;
    };
  }, [info]);

  const raw = useMemo(() => (open ? readSettings(open.text) : null), [open]);
  const elsewhere = useMemo((): Elsewhere => {
    const own = info ? readSettings(info.text) ?? {} : {};
    const root = info ? dirname(info.path) : '';
    const has = (all: unknown[], name: unknown) => all.includes(name);
    const folders = ownFolders(own).map((f) => join(root, plainPath(f.path)) ?? '');
    // Without any, the site has Front Matter's own content type, which is in no file.
    const builtIn = ownTypes(own).length === 0 && site.config.contentTypes.length === 1 && site.config.contentTypes[0].name === 'default';
    return {
      types: builtIn ? [] : site.config.contentTypes.filter((t) => !has(ownTypes(own).map((x) => x.name), t.name)),
      folders: site.config.folders.filter((f) => !folders.some((p) => p === f.path || (f.locale && isInside(p, f.path)))),
      snippets: site.config.snippets.filter((s) => !has(Object.entries(ownSnippets(own)).map(([n, x]) => x.title || n), s.title)),
    };
  }, [info, site.config]);
  const problems = useMemo(() => {
    const root = info ? dirname(info.path) : '';
    return raw ? findProblems(raw, elsewhere.types.map((t) => t.name), (f) => !f || info!.directories.includes(join(root, f) ?? '')) : [];
  }, [raw, info, elsewhere]);

  const heading = (more?: React.ReactNode) => <div className="list-head"><h1>Settings</h1>{more}</div>;
  if (error && !open) {
    return <main className="list">{heading()}<div className="notice bad" role="alert">{error} <button className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div></main>;
  }
  if (!open || !info) {
    return <main className="list">{heading()}<p className="hint" role="status">Opening…</p></main>;
  }
  if (!raw) {
    return <main className="list">{heading()}<p className="notice bad">{info.path} is not valid JSON.</p></main>;
  }

  const dirty = open.text !== info.text;
  const serious = problems.filter((p) => p.serious);
  const save = async (message: string) => {
    const { text } = open;
    const { sha } = await saveSettings(site, info, text, message);
    setOpen((o) => o && { ...o, info: { ...info, sha, text } });
    setStatus(`Saved to ${site.branch}.`);
    await onSaved(info.path, text).catch(() => setStatus(`Saved to ${site.branch}. Reload this page to use the new settings.`));
  };
  const reload = () => {
    if (!dirty || confirm('Load the settings again, and lose your changes?')) {
      setStatus('');
      setOpen(() => null);
    }
  };
  const [, , Panel] = PANELS.find(([id]) => id === panel)!;
  const props: PanelProps = {
    site, info, raw, collections, elsewhere, disabled: !site.canPush,
    onEdit: (change) => {
      setStatus('');
      setOpen((o) => o && { ...o, text: change(o.text) });
    },
  };

  return (
    <main className="list">
      {heading(
        <>
          <span role="status" className={status ? 'saved' : 'muted'}>{status || (dirty ? 'Unsaved changes' : '')}</span>
          {dirty && <button className="button" onClick={() => confirm('Undo all changes since the last save?') && setOpen((o) => o && { ...o, text: o.info.text })}>Discard</button>}
          <button className="button primary" disabled={!dirty || serious.length > 0 || !site.canPush} onClick={() => setSaving(true)}>Save…</button>
        </>,
      )}
      <p className="page-path">{info.path}</p>
      {!site.canPush && <p className="notice">You can look, but not change anything: you have no write access to this repository.</p>}
      {problems.length > 0 && (
        <div className={serious.length > 0 ? 'notice bad' : 'notice'} role="group" aria-label="Problems">
          {serious.length > 0 ? 'This has to be right before you can save:' : 'Worth a look:'}
          <ul>{(serious.length > 0 ? serious : problems).map((p, i) => <li key={i}>{p.text}</li>)}</ul>
        </div>
      )}
      <div className="tabs" role="group" aria-label="Part of the settings">
        {PANELS.map(([id, label]) => <button key={id} aria-pressed={id === panel} onClick={() => setPanel(id)}>{label}</button>)}
      </div>
      <Panel {...props} />
      {saving && <SaveDialog branch={site.branch} before={info.text} after={open.text} onSave={save} onReload={reload} onClose={() => setSaving(false)} />}
    </main>
  );
}

/** The parser is large, so it is only loaded for sites that have collections. */
export const collectionsOf = async (info: SettingsInfo | undefined): Promise<Collection[]> =>
  info?.astro ? (await import('../core/astro')).readCollections(info.astro.path, info.astro.files).catch(() => []) : [];

function SaveDialog({ branch, before, after, onSave, onReload, onClose }: { branch: string; before: string; after: string; onSave: (message: string) => Promise<void>; onReload: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState('Update Front Matter settings');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // What is shown is what was saved, also when the save has changed what is current.
  const [lines] = useState(() => changedLines(before, after));
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label="Save the settings">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          onSave(message).then(() => ref.current?.close(), (x: ApiError) => (setError(x), setBusy(false)));
        }}
      >
        <h2>Save the settings</h2>
        <p className="hint">These lines change, for everyone who works on this site, also in VS Code.</p>
        <Diff lines={lines} />
        <label className="field">What changed<input value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        {error && (
          <div className="notice bad" role="alert">
            {error.status === 409 ? 'Someone else changed the settings since you opened them. Load them again to continue from their version.' : error.message}
            {error.status === 409 && <div className="row"><button type="button" className="button" onClick={() => (ref.current?.close(), onReload())}>Load them again</button></div>}
          </div>
        )}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? 'Saving…' : `Save to ${branch}`}</button>
        </div>
      </form>
    </dialog>
  );
}
