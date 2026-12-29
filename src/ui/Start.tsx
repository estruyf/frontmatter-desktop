// The desktop app's first screen: the sites opened before, and three ways to begin.

import { ChevronRight, CloudDownload, FolderOpen, Sparkles, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { folderName } from '../core/starter';
import { AppSettingsDialog, StartsWith } from './AppSettings';
import { isSettingsKey } from './Palette';
import { Needs } from './Needs';
import { cloneSite, createSite, forgetFolder, getNeeds, needsSeen, openFolder, siteIconUrl, pickFolder, type Repo, type RepoList } from './api';

type Way = 'new' | 'open' | 'clone' | 'settings';
const local = (id: string): Repo => ({ owner: 'local', name: id, private: true, canPush: true, pushedAt: null });

export function Start({ list, onPick, onChange }: { list: RepoList; onPick: (repo: Repo) => void; onChange: () => void }) {
  const [way, setWay] = useState<Way | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { canPick, parent, version } = list.local!;
  const [opensWith, setOpensWith] = useState(list.local!.startWith ?? '');
  const first = list.repos.length === 0;
  /** Null until it is known whether this is the first time the app is open. */
  const [checking, setChecking] = useState<boolean | null>(first ? null : false);
  const [fresh, setFresh] = useState(false);
  const [noGit, setNoGit] = useState(false);
  useEffect(() => {
    let current = true;
    getNeeds(true).then(({ seen, items }) => {
      if (current) {
        // Node is only for the preview: the site says so where that is started.
        setNoGit(items.some((n) => n.id === 'git' && n.state === 'missing'));
        setFresh(!seen);
        setChecking((now) => now ?? !seen);
      }
    }, () => current && setChecking((now) => now ?? false));
    return () => {
      current = false;
    };
    // Again after the check, as things can have been installed there.
  }, [checking]);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isSettingsKey(e)) {
        e.preventDefault();
        if (!document.querySelector('dialog[open]')) {
          setWay('settings');
        }
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  if (checking === null) {
    return <Shell version={version} sites={list.repos.length}><main className="start"><p className="hint" role="status">Looking at this computer…</p></main></Shell>;
  }
  if (checking) {
    return <Shell version={version} sites={list.repos.length}><Needs first={fresh} onDone={() => void needsSeen().catch(() => {}).then(() => (setFresh(false), setChecking(false)))} /></Shell>;
  }
  return (
    <Shell version={version} sites={list.repos.length}>
    <main className="start">
      {first ? (
        <>
          <h1>Welcome to Front Matter</h1>
          <p className="lead">Write and manage the pages of your website, without the code. Your pages stay plain files on your own computer.</p>
          <h2>How do you want to begin?</h2>
        </>
      ) : (
        <>
          <h1>Which site do you want to work on?</h1>
          <ul className="repos" aria-label="Opened before">
            {list.repos.map((r) => (
              <li key={r.name} className="row">
                <button className="grow" onClick={() => onPick(r)}>
                  <SiteIcon repo={r} />
                  <span className="grow"><strong>{r.title ?? r.name}</strong><br /><span className="muted page-path">{r.folder}</span></span>
                  {r.pushedAt && <span className="hint opened">{ago(r.pushedAt)}</span>}
                  <ChevronRight size={16} aria-hidden />
                </button>
                <button className="ghost" aria-label={`Remove ${r.title ?? r.name} from this list`} title="Remove from this list. The folder stays." onClick={() => void forgetFolder(r.name).then(() => (r.name === opensWith && setOpensWith(''), onChange()))}><X size={14} /></button>
              </li>
            ))}
          </ul>
          <StartsWith className="row wrap starts-with" repos={list.repos} value={opensWith} onChange={setOpensWith} onError={setError} />
          <h2>Add a site</h2>
        </>
      )}
      {error && <div className="notice bad" role="alert">{error}</div>}
      {noGit && <div className="notice row"><span className="grow">Git is not on this computer, so you can write but not publish yet.</span><button className="button" onClick={() => setChecking(true)}>See what is missing</button></div>}
      <ul className="tiles ways">
        <li><button onClick={() => setWay('new')}><Sparkles size={22} /><span className="grow"><strong>Start a new site</strong><span className="hint">You have none yet, or want another one. It comes with a first page.</span></span></button></li>
        <li><button disabled={busy} onClick={() => void open()}><FolderOpen size={22} /><span className="grow"><strong>Open a folder</strong><span className="hint">Your site is on this computer. When it is new to Front Matter, you get help setting it up.</span></span></button></li>
        <li><button onClick={() => setWay('clone')}><CloudDownload size={22} /><span className="grow"><strong>Get a site from GitHub</strong><span className="hint">Your site is online, on GitHub or another place that uses Git.</span></span></button></li>
      </ul>
      <div className="row wrap start-more">
        <button className="link hint" onClick={() => setWay('settings')}>App preferences</button>
        <button className="link hint" onClick={() => setChecking(true)}>Check this computer</button>
      </div>
      {way === 'settings' && <AppSettingsDialog onClose={() => setWay(null)} />}
      {way === 'new' && <NewSite parent={parent} canPick={canPick} onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
      {way === 'clone' && <CloneSite parent={parent} canPick={canPick} onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
      {way === 'open' && <OpenFolder onDone={(id) => onPick(local(id))} onClose={() => setWay(null)} />}
    </main>
    </Shell>
  );
}

/** The first screen's own look: the logo, and what it is in front matter. */
function Shell({ version, sites, children }: { version: string; sites: number; children: ReactNode }) {
  return (
    <div className="start-shell">
      <aside className="masthead">
        <svg viewBox="172 164 680 696" preserveAspectRatio="xMinYMin" aria-hidden>
          <g>
            <rect className="page-far" x="282" y="164" width="460" height="300" rx="40" />
            <rect className="page-near" x="232" y="226" width="560" height="300" rx="46" />
            <rect className="page-front" x="172" y="294" width="680" height="566" rx="56" />
            <g transform="translate(244.2 303.6) scale(.62) skewX(-9)"><path d="M140 206H436V326H274V408H410V524H274V676H140ZM466 206H588L675 432L762 206H884V676H758V446L706 580H644L592 446V676H466Z" /><path className="fence" d="M140 86H356V150H140ZM404 86H620V150H404ZM668 86H884V150H668ZM140 732H356V796H140ZM404 732H620V796H404ZM668 732H884V796H668Z" /></g>
          </g>
        </svg>
        <div className="masthead-meta">
          <span aria-hidden>---</span>
          <span>title: Front Matter</span>
          <span>version: {version || 'development'}</span>
          <span>sites: {sites}</span>
          <span aria-hidden>---</span>
        </div>
      </aside>
      {children}
    </div>
  );
}

function SiteIcon({ repo }: { repo: Repo }) {
  const [broken, setBroken] = useState(false);
  const name = repo.title ?? repo.name;
  return <span className="site-icon" aria-hidden>{repo.icon && !broken ? <img src={siteIconUrl(repo.name)} alt="" onError={() => setBroken(true)} /> : name.replace(/^(web|www|site)[-_. ]+(?=\w)/i, '')[0]?.toUpperCase()}</span>;
}

/** “2 hours ago”, for when a site was opened. */
function ago(at: string): string {
  const seconds = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
  const [unit, size] = ([['day', 86400], ['hour', 3600], ['minute', 60]] as const).find(([, s]) => seconds >= s) ?? ['minute', 0];
  return size === 0 ? 'just now' : new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.floor(seconds / size), unit);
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
