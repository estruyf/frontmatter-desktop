import { useEffect, useRef, useState } from 'react';
import { contentTypeFor, missingRequired } from '../core/fields';
import { isImage } from '../core/paths';
import type { FileComparison, GitChange, GitState, Site } from '../core/types';
import { type ApiError, assetUrl, getChange, getGit, syncGit, type SyncStep, undoChange } from './api';
import { Changes } from './Changes';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';

interface Props {
  site: Site;
  /** Pages with edits that are not written to the folder yet. */
  unsaved: number;
  onDone: (state: GitState, steps: SyncStep[]) => void;
  /** A file in the folder went back to how it was. */
  onUndone: (state: GitState) => void;
  /** Whether the app looks for changes from others by itself. */
  looks: boolean;
  onLooks: (on: boolean) => void;
  onClose: () => void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LABEL: Record<GitChange['state'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted', conflict: 'Needs combining', folder: 'Updated' };
const SHOWN = 12;
/** More than anyone reads through. What is past it is published along, and it says so. */
const LISTED = 300;

/** What is different in one file, read when it is opened. */
function FileChanges({ site, path }: { site: Site; path: string }) {
  const [found, setFound] = useState<FileComparison | null>(null);
  const [error, setError] = useState('');
  // The moment in the address of a picture: it can have changed since it was last shown.
  const [moment] = useState(() => String(Date.now()));
  useEffect(() => {
    let current = true;
    getChange(site, path).then((c) => current && setFound(c), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [site, path]);
  if (error) {
    return <div className="notice bad" role="alert">{error}</div>;
  }
  if (!found) {
    return <p role="status">Reading the file…</p>;
  }
  if (isImage(path) && found.state !== 'deleted') {
    return <img className="review-image" src={assetUrl(site, path, moment)} alt={path} />;
  }
  if (found.unreadable) {
    return <p className="hint">{found.unreadable === 'large' ? 'This file is too large to compare here.' : 'This file is not text, so there is nothing to compare.'}</p>;
  }
  return <Changes before={found.before ?? ''} after={found.after ?? ''} />;
}

/** What a finished publish did, in a sentence. */
export function told(steps: SyncStep[], state: GitState): string {
  const saved = steps.reduce((n, s) => n + s.saved, 0);
  const received = steps.reduce((n, s) => n + s.received, 0);
  const sent = steps.some((s) => s.sent);
  const parts = [
    ...(saved > 0 ? [sent ? `Published ${count(saved, 'change')}.` : `Kept a version of ${count(saved, 'change')} on this computer.`] : sent ? ['Published.'] : []),
    ...(received > 0 ? [`Received ${count(received, 'change')} from others.`] : []),
  ];
  if (parts.length === 0) {
    return state.repos.some((r) => r.remote) ? 'Everything is up to date.' : 'There was nothing new to keep.';
  }
  return parts.join(' ');
}

/** Send the changes in the folder to where the site is published from, and get what is new there. */
export function SyncDialog({ site, unsaved, onDone, onUndone, looks, onLooks, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<GitState | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState('');
  const [undoing, setUndoing] = useState<string | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    let current = true;
    // First what is known here, then also what is new where it publishes to.
    getGit(site).then((s) => current && setState((now) => now ?? s), () => {});
    getGit(site, true).then((s) => current && setState(s), (e) => current && setError(e as ApiError));
    return () => {
      current = false;
    };
  }, [site]);

  const { git } = site.config;
  const repos = state?.repos ?? [];
  const main = repos.find((r) => r.path === '');
  const changes = repos.flatMap((r) => r.changes.filter((c) => c.state !== 'folder').map((c) => ({ ...c, path: r.path ? `${r.path}/${c.path}` : c.path })));
  const chosen = changes.filter((c) => !left.has(c.path));
  const title = (path: string) => {
    const page = site.pages.find((p) => p.path === path);
    return page && summarise(page, site).title;
  };
  /** What someone would want to know before this page goes online. */
  const hints = (path: string): string[] => {
    const page = site.pages.find((p) => p.path === path);
    if (!page) {
      return [];
    }
    const { data, draft } = summarise(page, site);
    const missing = missingRequired(contentTypeFor(data, path, site.config).fields, data);
    return [...(missing.length > 0 ? [`Still empty, but required: ${missing.join(', ')}.`] : []), ...(draft && site.config.draftField.type !== 'choice' ? ['Still a draft, so your site may not show it.'] : [])];
  };
  const behind = repos.reduce((n, r) => n + r.behind, 0);
  const ahead = repos.reduce((n, r) => n + r.ahead, 0);
  const remote = repos.some((r) => r.remote);
  const blocked = main && git.disabledBranches.includes(main.branch);
  const needsMessage = !!main && git.requiresCommitMessage.includes(main.branch);
  const nothing = !!state && changes.length === 0 && behind === 0 && ahead === 0 && !repos.some((r) => r.remote && !r.upstream && r.branch);

  /** Everything is left out, and there is nothing else to send or get. */
  const idle = chosen.length === 0 && behind === 0 && ahead === 0 && changes.length > 0;
  const working = useRef(false);
  const publish = async () => {
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await syncGit(site, message, chosen.map((c) => c.path));
      working.current = false;
      onDone(done.state, done.steps);
      ref.current?.close();
    } catch (e) {
      setError(e as ApiError);
      void getGit(site).then(setState, () => {});
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  return (
    <>
    {/* It stays while it works: a problem has to be seen. */}
    <dialog ref={ref} className="media" onCancel={(e) => working.current && e.preventDefault()} onClose={() => (working.current ? ref.current?.showModal() : onClose())} aria-label="Publish">
      <form className="stack" onSubmit={(e) => (e.preventDefault(), void publish())}>
        <h2>{remote || !state ? 'Publish' : 'Keep a version'}</h2>
        {!state && !error && <p role="status">Looking at what changed…</p>}
        {state && (
          <>
            <p>
              {remote
                ? `Your changes go to the site's repository${main?.branch ? `, on “${main.branch}”` : ''}. If your site deploys from there, they go live.`
                : 'This folder is not connected to a repository on the internet. A version is kept in Git on this computer, so you can go back to it.'}
            </p>
            {unsaved > 0 && <div className="notice" role="note">{count(unsaved, 'page has', 'pages have')} edits you did not save yet. Those are not included.</div>}
            {state.offline && <div className="notice" role="note">The repository could not be reached, so there may be changes from others that are not shown.</div>}
            {behind > 0 && <p className="hint">{count(behind, 'change')} from others will be brought in first.</p>}
            {changes.length > 0 ? (
              <div className="stack review">
                {changes.length > 1 && (
                  <label className="row review-all">
                    <input
                      type="checkbox"
                      checked={chosen.length === changes.length}
                      ref={(box) => {
                        if (box) {
                          box.indeterminate = chosen.length > 0 && chosen.length < changes.length;
                        }
                      }}
                      disabled={busy}
                      onChange={() => setLeft(chosen.length === changes.length ? new Set(changes.map((c) => c.path)) : new Set())}
                    />
                    {chosen.length} of {changes.length} chosen
                  </label>
                )}
                <ul aria-label="Changed files">
                  {changes.slice(0, LISTED).map((c) => (
                    <li key={c.path}>
                      <div className="row">
                        <label className="review-file">
                          <input
                            type="checkbox"
                            aria-label={`Include ${c.path}`}
                            checked={!left.has(c.path)}
                            disabled={busy}
                            onChange={() => setLeft((now) => (now.has(c.path) ? new Set([...now].filter((p) => p !== c.path)) : new Set([...now, c.path])))}
                          />
                          <span>
                            {title(c.path) && <strong>{title(c.path)}</strong>}
                            <span className="page-path">{c.path}</span>
                          </span>
                        </label>
                        <span className={`pill ${c.state === 'conflict' ? 'bad' : c.state === 'new' ? '' : 'info'}`}>{LABEL[c.state]}</span>
                        <button type="button" className="button" aria-expanded={open === c.path} aria-label={`Show changes in ${c.path}`} onClick={() => setOpen(open === c.path ? '' : c.path)}>{open === c.path ? 'Hide' : 'Show'}</button>
                        {(c.state === 'changed' || c.state === 'deleted') && <button type="button" className="button" aria-label={`Undo changes in ${c.path}`} disabled={busy} onClick={() => setUndoing(c.path)}>Undo</button>}
                      </div>
                      {c.state !== 'deleted' && !left.has(c.path) && hints(c.path).map((h) => <span key={h} className="hint review-hint">{h}</span>)}
                      {open === c.path && <FileChanges site={site} path={c.path} />}
                    </li>
                  ))}
                </ul>
                {changes.length > LISTED && <p className="hint">and {changes.length - LISTED} more, {changes.slice(LISTED).filter((c) => !left.has(c.path)).length} of them chosen</p>}
              </div>
            ) : (
              <p className="hint">{nothing ? 'Nothing has changed since the last time.' : ahead > 0 ? `${count(ahead, 'version')} kept on this computer will be sent.` : 'No files changed here.'}</p>
            )}
            {blocked && <div className="notice bad" role="alert">The settings of this site don’t allow publishing from “{main?.branch}”.</div>}
            {chosen.length > 0 && !blocked && (
              <label className="field">
                Describe the change{needsMessage ? ' *' : ''}
                <input value={message} placeholder={needsMessage ? '' : git.commitMessage} required={needsMessage} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
              </label>
            )}
          </>
        )}
        {error && (
          <div className="notice bad" role="alert">
            {error.message}
            {error.conflicts.length > 0 && <ul>{error.conflicts.slice(0, SHOWN).map((p) => <li key={p} className="page-path">{p}</li>)}</ul>}
          </div>
        )}
        {remote && <label className="row"><input type="checkbox" checked={looks} onChange={(e) => onLooks(e.target.checked)} /> Look for changes from others every 15 minutes</label>}
        <div className="row end">
          <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>{nothing ? 'Close' : 'Cancel'}</button>
          {!nothing && <button className="button primary" disabled={busy || !state || !!blocked || idle}>{busy ? 'Publishing…' : remote ? (chosen.length > 0 ? `Publish ${count(chosen.length, 'change')}` : behind > 0 && ahead === 0 ? 'Get the latest' : 'Publish') : 'Keep a version'}</button>}
        </div>
      </form>
    </dialog>
    {undoing && (
      <Confirm
        title={`Undo your changes to “${title(undoing) ?? undoing}”?`}
        action="Undo changes"
        onClose={() => setUndoing(null)}
        onConfirm={async () => {
          const next = await undoChange(site, undoing);
          setState(next);
          setOpen('');
          onUndone(next);
        }}
      >
        <p><code>{undoing}</code> goes back to the last version that was published or kept. What you changed since is gone.</p>
      </Confirm>
    )}
    </>
  );
}
