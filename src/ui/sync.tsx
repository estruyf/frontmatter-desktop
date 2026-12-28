// Publishing from a folder on this computer: what the dialog and the page with all changes share.

import { useEffect, useRef, useState } from 'react';
import { contentTypeFor, missingRequired } from '../core/fields';
import { isImage } from '../core/paths';
import type { FileComparison, GitChange, GitState, Site } from '../core/types';
import { type ApiError, assetUrl, getChange, getGit, syncGit, type SyncStep, undoChange } from './api';
import { Changes } from './Changes';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';

/** What someone picked and typed. It goes along from the dialog to the page. */
export interface Choice {
  /** Files that are not published now. */
  left: ReadonlySet<string>;
  message: string;
}
export const EVERYTHING: Choice = { left: new Set(), message: '' };

export interface SyncProps {
  site: Site;
  /** Pages with edits that are not written to the folder yet. */
  unsaved: number;
  choice: Choice;
  onChoice: (change: (now: Choice) => Choice) => void;
  onDone: (state: GitState, steps: SyncStep[]) => void;
  /** A file in the folder went back to how it was. */
  onUndone: (state: GitState) => void;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LABEL: Record<GitChange['state'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted', conflict: 'Needs combining', folder: 'Updated' };
const SHOWN = 12;
/** More than anyone reads through. What is past it is published along, and it says so. */
export const LISTED = 300;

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

/** `onLost`: it went wrong after the screen it was started from was left. */
export function useSync({ site, choice, onChoice, onDone, onUndone, onLost }: SyncProps & { onLost?: (error: ApiError) => void }) {
  const [state, setState] = useState<GitState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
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
  const { left, message } = choice;
  const repos = state?.repos ?? [];
  const main = repos.find((r) => r.path === '');
  const changes = repos.flatMap((r) => r.changes.filter((c) => c.state !== 'folder').map((c) => ({ ...c, path: r.path ? `${r.path}/${c.path}` : c.path })));
  const chosen = changes.filter((c) => !left.has(c.path));
  const behind = repos.reduce((n, r) => n + r.behind, 0);
  const ahead = repos.reduce((n, r) => n + r.ahead, 0);
  const remote = repos.some((r) => r.remote);
  const page = (path: string) => site.pages.find((p) => p.path === path);
  const working = useRef(false);
  return {
    state, setState, busy, error, undoing, setUndoing, changes, chosen, left, message, behind, ahead, remote, main, working,
    blocked: !!main && git.disabledBranches.includes(main.branch),
    needsMessage: !!main && git.requiresCommitMessage.includes(main.branch),
    usualMessage: git.commitMessage,
    nothing: !!state && changes.length === 0 && behind === 0 && ahead === 0 && !repos.some((r) => r.remote && !r.upstream && r.branch),
    /** Everything is left out, and there is nothing else to send or get. */
    idle: chosen.length === 0 && behind === 0 && ahead === 0 && changes.length > 0,
    isPage: (path: string) => !!page(path),
    title: (path: string) => {
      const found = page(path);
      return found && summarise(found, site).title;
    },
    /** What someone would want to know before this page goes online. */
    hints: (path: string): string[] => {
      const found = page(path);
      if (!found) {
        return [];
      }
      const { data, draft } = summarise(found, site);
      const missing = missingRequired(contentTypeFor(data, path, site.config).fields, data);
      return [...(missing.length > 0 ? [`Still empty, but required: ${missing.join(', ')}.`] : []), ...(draft && site.config.draftField.type !== 'choice' ? ['Still a draft, so your site may not show it.'] : [])];
    },
    toggle: (path: string) => onChoice((now) => ({ ...now, left: now.left.has(path) ? new Set([...now.left].filter((p) => p !== path)) : new Set([...now.left, path]) })),
    toggleAll: () => onChoice((now) => ({ ...now, left: chosen.length === changes.length ? new Set(changes.map((c) => c.path)) : new Set() })),
    write: (text: string) => onChoice((now) => ({ ...now, message: text })),
    /** True when it worked. */
    publish: async (): Promise<boolean> => {
      working.current = true;
      setBusy(true);
      setError(null);
      try {
        const done = await syncGit(site, message, chosen.map((c) => c.path));
        working.current = false;
        setState(done.state);
        onDone(done.state, done.steps);
        return true;
      } catch (e) {
        if (here.current) {
          setError(e as ApiError);
          void getGit(site).then(setState, () => {});
        } else {
          onLost?.(e as ApiError);
        }
        return false;
      } finally {
        working.current = false;
        setBusy(false);
      }
    },
    undo: async (path: string) => {
      const next = await undoChange(site, path);
      setState(next);
      onUndone(next);
    },
  };
}
export type Sync = ReturnType<typeof useSync>;

/** What is different in one file, read when it is shown. `moment`: another one reads it again. */
export function FileChanges({ site, path, moment }: { site: Site; path: string; moment?: string }) {
  const [found, setFound] = useState<FileComparison | null>(null);
  const [error, setError] = useState('');
  // Part of the address of a picture: it can have changed since it was last shown.
  const [opened] = useState(() => String(Date.now()));
  useEffect(() => {
    let current = true;
    getChange(site, path).then((c) => current && (setFound(c), setError('')), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [site, path, moment]);
  if (error) {
    return <div className="notice bad" role="alert">{error}</div>;
  }
  if (!found) {
    return <p role="status">Reading the file…</p>;
  }
  if (isImage(path) && found.state !== 'deleted') {
    return <img className="review-image" src={assetUrl(site, path, moment ?? opened)} alt={path} />;
  }
  if (found.unreadable) {
    return <p className="hint">{found.unreadable === 'large' ? 'This file is too large to compare here.' : 'This file is not text, so there is nothing to compare.'}</p>;
  }
  return <Changes before={found.before ?? ''} after={found.after ?? ''} />;
}

export const StatePill = ({ state }: { state: GitChange['state'] }) => <span className={`pill ${state === 'conflict' ? 'bad' : state === 'new' ? '' : 'info'}`}>{LABEL[state]}</span>;

/** Where it goes, and what to know before that. */
export function SyncIntro({ sync, unsaved }: { sync: Sync; unsaved: number }) {
  const { state, remote, main, behind } = sync;
  return (
    <>
      <p>
        {remote
          ? `Your changes go to the site's repository${main?.branch ? `, on “${main.branch}”` : ''}. If your site deploys from there, they go live.`
          : 'This folder is not connected to a repository on the internet. A version is kept in Git on this computer, so you can go back to it.'}
      </p>
      {unsaved > 0 && <div className="notice" role="note">{count(unsaved, 'page has', 'pages have')} edits you did not save yet. Those are not included.</div>}
      {state?.offline && <div className="notice" role="note">The repository could not be reached, so there may be changes from others that are not shown.</div>}
      {behind > 0 && <p className="hint">{count(behind, 'change')} from others will be brought in first.</p>}
    </>
  );
}

export function ChooseAll({ sync }: { sync: Sync }) {
  const { chosen, changes } = sync;
  return (
    <label className="row review-all">
      <input
        type="checkbox"
        checked={chosen.length === changes.length}
        ref={(box) => {
          if (box) {
            box.indeterminate = chosen.length > 0 && chosen.length < changes.length;
          }
        }}
        disabled={sync.busy}
        onChange={sync.toggleAll}
      />
      {chosen.length} of {changes.length} chosen
    </label>
  );
}

/** What is not in the list any more, but does go along. */
export function MoreChanges({ sync }: { sync: Sync }) {
  const more = sync.changes.slice(LISTED);
  return more.length > 0 && <p className="hint">and {more.length} more, {more.filter((c) => !sync.left.has(c.path)).length} of them chosen</p>;
}

export function NoChanges({ sync }: { sync: Sync }) {
  return <p className="hint">{sync.nothing ? 'Nothing has changed since the last time.' : sync.ahead > 0 ? `${count(sync.ahead, 'version')} kept on this computer will be sent.` : 'No files changed here.'}</p>;
}

export function Describe({ sync }: { sync: Sync }) {
  return (
    <>
      {sync.blocked && <div className="notice bad" role="alert">The settings of this site don’t allow publishing from “{sync.main?.branch}”.</div>}
      {sync.chosen.length > 0 && !sync.blocked && (
        <label className="field">
          Describe the change{sync.needsMessage ? ' *' : ''}
          <input value={sync.message} placeholder={sync.needsMessage ? '' : sync.usualMessage} required={sync.needsMessage} disabled={sync.busy} onChange={(e) => sync.write(e.target.value)} />
        </label>
      )}
    </>
  );
}

export function SyncError({ sync: { error } }: { sync: Sync }) {
  return error && (
    <div className="notice bad" role="alert">
      {error.message}
      {error.conflicts.length > 0 && <ul>{error.conflicts.slice(0, SHOWN).map((p) => <li key={p} className="page-path">{p}</li>)}</ul>}
    </div>
  );
}

export function SyncButton({ sync }: { sync: Sync }) {
  const { busy, state, blocked, idle, remote, chosen, behind, ahead, nothing } = sync;
  return !nothing && <button className="button primary" disabled={busy || !state || blocked || idle}>{busy ? 'Publishing…' : remote ? (chosen.length > 0 ? `Publish ${count(chosen.length, 'change')}` : behind > 0 && ahead === 0 ? 'Get the latest' : 'Publish') : 'Keep a version'}</button>;
}

export function ConfirmUndo({ sync }: { sync: Sync }) {
  const path = sync.undoing;
  return path !== null && (
    <Confirm title={`Undo your changes to “${sync.title(path) ?? path}”?`} action="Undo changes" onClose={() => sync.setUndoing(null)} onConfirm={() => sync.undo(path)}>
      <p><code>{path}</code> goes back to the last version that was published or kept. What you changed since is gone.</p>
    </Confirm>
  );
}
