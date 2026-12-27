import { useEffect, useRef, useState } from 'react';
import type { GitChange, GitState, Site } from '../core/types';
import { type ApiError, getGit, syncGit, type SyncStep } from './api';

interface Props {
  site: Site;
  /** Pages with edits that are not written to the folder yet. */
  unsaved: number;
  onDone: (state: GitState, steps: SyncStep[]) => void;
  onClose: () => void;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LABEL: Record<GitChange['state'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted', conflict: 'Needs combining', folder: 'Updated' };
const SHOWN = 12;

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
export function SyncDialog({ site, unsaved, onDone, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<GitState | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    ref.current?.showModal();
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
  const behind = repos.reduce((n, r) => n + r.behind, 0);
  const ahead = repos.reduce((n, r) => n + r.ahead, 0);
  const remote = repos.some((r) => r.remote);
  const blocked = main && git.disabledBranches.includes(main.branch);
  const needsMessage = !!main && git.requiresCommitMessage.includes(main.branch);
  const nothing = !!state && changes.length === 0 && behind === 0 && ahead === 0 && !repos.some((r) => r.remote && !r.upstream && r.branch);

  const working = useRef(false);
  const publish = async () => {
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const done = await syncGit(site, message);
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
    // It stays while it works: a problem has to be seen.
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
              <ul className="choices">
                {changes.slice(0, SHOWN).map((c) => (
                  <li key={c.path}>
                    <span className="row"><span className={`pill ${c.state === 'conflict' ? 'bad' : c.state === 'new' ? '' : 'info'}`}>{LABEL[c.state]}</span><span className="page-path">{c.path}</span></span>
                  </li>
                ))}
                {changes.length > SHOWN && <li className="hint">and {changes.length - SHOWN} more</li>}
              </ul>
            ) : (
              <p className="hint">{nothing ? 'Nothing has changed since the last time.' : ahead > 0 ? `${count(ahead, 'version')} kept on this computer will be sent.` : 'No files changed here.'}</p>
            )}
            {blocked && <div className="notice bad" role="alert">The settings of this site don’t allow publishing from “{main?.branch}”.</div>}
            {changes.length > 0 && !blocked && (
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
        <div className="row end">
          <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>{nothing ? 'Close' : 'Cancel'}</button>
          {!nothing && <button className="button primary" disabled={busy || !state || !!blocked}>{busy ? 'Publishing…' : remote ? (changes.length > 0 ? `Publish ${count(changes.length, 'change')}` : behind > 0 && ahead === 0 ? 'Get the latest' : 'Publish') : 'Keep a version'}</button>}
        </div>
      </form>
    </dialog>
  );
}
