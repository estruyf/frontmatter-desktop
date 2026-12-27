// The desktop app's first screen: the sites opened before, and three ways to begin.

import { ChevronRight, CloudDownload, FolderOpen, Sparkles, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { folderName } from '../core/starter';
import { cloneSite, createSite, forgetFolder, openFolder, pickFolder, type Repo, type RepoList } from './api';

type Way = 'new' | 'open' | 'clone';
const local = (id: string): Repo => ({ owner: 'local', name: id, private: true, canPush: true, pushedAt: null });

export function Start({ list, onPick, onChange }: { list: RepoList; onPick: (repo: Repo) => void; onChange: () => void }) {
  const [way, setWay] = useState<Way | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { canPick, parent } = list.local!;
  const first = list.repos.length === 0;

  const open = async () => {
    if (!canPick) {
      return setWay('open');
    }
    setBusy(true);
    setError('');
    try {
      const { id } = await openFolder();
      if (id) {
        onPick(local(id));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="picker start">
      <img src="/icon.svg" alt="" width={44} height={44} />
      {first ? (
        <>
          <h1>Welcome to Front Matter</h1>
          <p className="lead">Write and manage the pages of your website, without the code. Your pages stay plain files on your own computer.</p>
          <h2>How do you want to begin?</h2>
        </>
      ) : (
        <>
          <h1>Your sites</h1>
          <ul className="repos" aria-label="Opened before">
            {list.repos.map((r) => (
              <li key={r.name} className="row">
                <button className="grow" onClick={() => onPick(r)}>
                  <span className="grow"><strong>{r.title ?? r.name}</strong><br /><span className="muted page-path">{r.folder}</span></span>
                  <ChevronRight size={16} aria-hidden />
                </button>
                <button className="ghost" aria-label={`Remove ${r.title ?? r.name} from this list`} title="Remove from this list. The folder stays." onClick={() => void forgetFolder(r.name).then(onChange)}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <h2>Add a site</h2>
        </>
      )}
      {error && <div className="notice bad" role="alert">{error}</div>}
      <ul className="tiles ways">
        <li><button onClick={() => setWay('new')}><Sparkles size={22} /><strong>Start a new site</strong><span className="hint">You have none yet, or want another one. It comes with a first page.</span></button></li>
        <li><button disabled={busy} onClick={() => void open()}><FolderOpen size={22} /><strong>Open a folder</strong><span className="hint">Your site is on this computer. When it is new to Front Matter, you get help setting it up.</span></button></li>
        <li><button onClick={() => setWay('clone')}><CloudDownload size={22} /><strong>Get a site from GitHub</strong><span className="hint">Your site is online, on GitHub or another place that uses Git.</span></button></li>
      </ul>
      {way === 'new' && <NewSite parent={parent} canPick={canPick} onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
      {way === 'clone' && <CloneSite parent={parent} canPick={canPick} onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
      {way === 'open' && <OpenFolder onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
    </main>
  );
}

/** A dialog that does one thing, which can take a while. */
function Ask({ title, action, busyText, ready, onSubmit, onClose, children }: { title: string; action: string; busyText: string; ready: boolean; onSubmit: (signal: AbortSignal) => Promise<void>; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const work = useRef<AbortController | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  // Closing it stops what it was doing.
  useEffect(() => () => work.current?.abort(), []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          const { signal } = (work.current = new AbortController());
          onSubmit(signal).catch((x: Error) => !signal.aborted && (setError(x.message), setBusy(false)));
        }}
      >
        <h2>{title}</h2>
        {children}
        {error && <p className="notice bad" role="alert">{error}</p>}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy || !ready}>{busy ? busyText : action}</button>
        </div>
      </form>
    </dialog>
  );
}

function Place({ parent, canPick, name, onChange }: { parent: string; canPick: boolean; name: string; onChange: (parent: string) => void }) {
  return (
    <div className="field">
      <label htmlFor="site-place">Put it in</label>
      <div className="row">
        <input id="site-place" className="code grow" value={parent} onChange={(e) => onChange(e.target.value)} />
        {canPick && <button type="button" className="button" onClick={() => void pickFolder().then(({ folder }) => folder && onChange(folder))}>Choose…</button>}
      </div>
      {name && <p className="hint">This makes the folder <span className="page-path">{parent.replace(/[\\/]+$/, '')}/{name}</span></p>}
    </div>
  );
}

function NewSite({ parent, canPick, onDone, onClose }: { parent: string; canPick: boolean; onDone: (id: string) => void; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'blog' | 'empty'>('blog');
  const [place, setPlace] = useState(parent);
  return (
    <Ask title="Start a new site" action="Create site" busyText="Creating…" ready={!!title.trim() && !!place.trim()} onClose={onClose} onSubmit={() => createSite({ kind, title, parent: place.trim() }).then(({ id }) => onDone(id))}>
      <label className="field">What is it called?<input value={title} placeholder="My blog" onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <div className="options" role="radiogroup" aria-label="Kind of site">
        <label><input type="radio" name="kind" checked={kind === 'blog'} onChange={() => setKind('blog')} /><span><strong>A blog</strong><br /><span className="hint">A small, simple design, made with Astro. To see it on this computer you also need Node.js.</span></span></label>
        <label><input type="radio" name="kind" checked={kind === 'empty'} onChange={() => setKind('empty')} /><span><strong>Only the pages</strong><br /><span className="hint">A folder to write in. For when you have your own way to put them online.</span></span></label>
      </div>
      <Place parent={place} canPick={canPick} name={title.trim() ? folderName(title) : ''} onChange={setPlace} />
    </Ask>
  );
}

function CloneSite({ parent, canPick, onDone, onClose }: { parent: string; canPick: boolean; onDone: (id: string) => void; onClose: () => void }) {
  const [address, setAddress] = useState('');
  const [place, setPlace] = useState(parent);
  return (
    <Ask title="Get a site from GitHub" action="Get the site" busyText="Getting your site… This can take a few minutes" ready={!!address.trim() && !!place.trim()} onClose={onClose} onSubmit={(signal) => cloneSite(address, place.trim(), signal).then(({ id }) => onDone(id))}>
      <label className="field">Address of the repository<input className="code" value={address} placeholder="https://github.com/you/your-site" onChange={(e) => setAddress(e.target.value)} autoFocus /></label>
      <Place parent={place} canPick={canPick} name="" onChange={setPlace} />
      <p className="hint">For a private site, Git on this computer has to be signed in there.</p>
    </Ask>
  );
}

function OpenFolder({ onDone, onClose }: { onDone: (id: string) => void; onClose: () => void }) {
  const [folder, setFolder] = useState('');
  return (
    <Ask title="Open a folder" action="Open" busyText="Opening…" ready={!!folder.trim()} onClose={onClose} onSubmit={() => openFolder(folder.trim()).then(({ id }) => {
      if (id) {
        onDone(id);
      }
    })}>
      <label className="field">Folder<input className="code" value={folder} placeholder="/path/to/your/site" onChange={(e) => setFolder(e.target.value)} autoFocus /></label>
    </Ask>
  );
}
