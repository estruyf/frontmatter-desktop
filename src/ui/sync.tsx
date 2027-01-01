// Publishing from a folder on this computer: what it does, and the parts of its screen.

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { contentTypeFor, missingRequired } from '../core/fields';
import { isImage } from '../core/paths';
import { compareTexts, type DiffLine } from '../core/diff';
import { type Passage, readChanges } from '../core/readable';
import { type Conversation, conversations, isAt, LineTalk, type Spot, type Talk, Thread } from './LineTalk';
import type { FileComparison, GitChange, GitState, Site } from '../core/types';
import { type ApiError, assetUrl, getChange, getGit, syncGit, type SyncStep, undoChange } from './api';
import { Changes } from './Changes';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';

/** What someone picked and typed. It is kept while looking at another screen. */
export interface Choice {
  /** Files that are not published now. */
  left: ReadonlySet<string>;
  message: string;
  /** For who reviews it. */
  note?: string;
}
export const EVERYTHING: Choice = { left: new Set(), message: '' };

export interface SyncProps {
  site: Site;
  /** Pages with edits that are not written to the folder yet. */
  unsaved: number;
  choice: Choice;
  onChoice: (change: (now: Choice) => Choice) => void;
  /** `said`: what to say about it, when it is not the usual. */
  onDone: (state: GitState, steps: SyncStep[], said?: string) => void;
  /** Two versions of a file have to be made into one first. */
  onCombine: () => void;
  /** A file in the folder went back to how it was. */
  onUndone: (state: GitState) => void;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LABEL: Record<GitChange['state'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted', conflict: 'Needs combining', folder: 'Updated' };
const SHOWN = 12;
/** More than anyone reads through. What is past it is published along, and it says so. */
export const LISTED = 300;

/** Every file that is not published yet, by its path in the site. */
export const changesOf = (state: GitState): GitChange[] => state.repos.flatMap((r) => r.changes.filter((c) => c.state !== 'folder').map((c) => ({ ...c, path: r.path ? `${r.path}/${c.path}` : c.path })));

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
export function useSync({ site, choice, onChoice, onDone, onUndone, onCombine, onLost }: SyncProps & { onLost?: (error: ApiError) => void }) {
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
  const changes = state ? changesOf(state) : [];
  const chosen = changes.filter((c) => !left.has(c.path));
  const behind = repos.reduce((n, r) => n + r.behind, 0);
  const ahead = repos.reduce((n, r) => n + r.ahead, 0);
  const remote = repos.some((r) => r.remote);
  const page = (path: string) => site.pages.find((p) => p.path === path);
  const working = useRef(false);
  return {
    state, setState, busy, error, undoing, setUndoing, changes, chosen, left, message, note: choice.note ?? '', behind, ahead, remote, main, working, combine: onCombine,
    blocked: !!main && git.disabledBranches.includes(main.branch),
    needsMessage: !!main && git.requiresCommitMessage.includes(main.branch),
    usualMessage: git.commitMessage,
    nothing: !!state && changes.length === 0 && behind === 0 && ahead === 0 && !repos.some((r) => r.remote && !r.upstream && r.branch),
    /** Everything is left out, and there is nothing else to send or get. */
    idle: chosen.length === 0 && behind === 0 && ahead === 0 && changes.length > 0,
    isPage: (path: string) => !!page(path),
    /** How the form calls a detail of this page. */
    nameOf: (path: string) => {
      const found = page(path);
      const fields = found ? contentTypeFor(summarise(found, site).data, path, site.config).fields : [];
      return (field: string) => fields.find((f) => f.name === field)?.title || field;
    },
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
    writeNote: (note: string) => onChoice((now) => ({ ...now, note })),
    /** True when it worked. `send`: another way than publishing. */
    publish: async (send: (only: string[]) => Promise<{ state: GitState; steps: SyncStep[]; said?: string }> = (only) => syncGit(site, message, only)): Promise<boolean> => {
      working.current = true;
      setBusy(true);
      setError(null);
      try {
        const done = await send(chosen.map((c) => c.path));
        working.current = false;
        setState(done.state);
        onDone(done.state, done.steps, done.said);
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

/** What changed in a page, in the words of the page itself. */
function Readable({ passages, talk }: { passages: Passage[]; talk?: (passage: Passage) => ReactNode }) {
  if (passages.length === 0) {
    return <p className="hint">Nothing changed in the text or the details. Only how the file is written is different.</p>;
  }
  const some = (sign: '+' | '-') => passages.some((p) => p.parts.some((x) => x.sign === sign));
  return (
    <div className="readable">
      <p className="row hint" aria-hidden>{some('+') && <ins>Added</ins>}{some('-') && <del>Removed</del>}</p>
      {passages.map((p, i) => (
        <div key={i}>
          {(p.detail || passages[i - 1]?.detail !== false || passages[i - 1].where !== p.where) && <h3>{p.where || 'Start of the text'}</h3>}
          <p>{p.parts.map((x, n) => (x.sign === '+' ? <ins key={n}>{x.text}</ins> : x.sign === '-' ? <del key={n}>{x.text}</del> : <span key={n}>{x.text}</span>))}</p>
          {talk?.(p)}
        </div>
      ))}
    </div>
  );
}

/** What is different in one file, read when it is shown. `moment`: another one reads it again.
 *  `readable`: it is a page, with this to name its details.
 *  `talk`: what people said about its lines, and a way to say something.
 *  `other`: versions that are not in the folder, and where a picture is in each of them. */
export interface OtherVersions {
  read: (path: string) => Promise<FileComparison>;
  picture: (path: string, which: 'before' | 'after') => string;
}
const spotOf = (l: DiffLine): Spot => ({ [l.sign === '-' ? 'before' : 'after']: [l.line, l.line] });
export function FileChanges({ site, path, moment, readable, other, talk }: { site: Site; path: string; moment?: string; readable?: (field: string) => string; other?: OtherVersions; talk?: Talk }) {
  const [found, setFound] = useState<FileComparison | null>(null);
  const [error, setError] = useState('');
  const [lines, setLines] = useState(false);
  // Part of the address of a picture: it can have changed since it was last shown.
  const [opened] = useState(() => String(Date.now()));
  useEffect(() => {
    let current = true;
    (other ? other.read(path) : getChange(site, path)).then((c) => current && (setFound(c), setError('')), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [site, path, moment, other]);
  const passages = useMemo(() => (found && readable && !found.unreadable ? readChanges(found.before ?? '', found.after ?? '', readable) : null), [found]); // eslint-disable-line react-hooks/exhaustive-deps
  const said = useMemo(() => conversations(talk?.remarks ?? []), [talk?.remarks]);
  // The lines that GitHub takes a comment on: what changed, and a little around it.
  const near = useMemo(() => (talk && found && !found.unreadable ? compareTexts(found.before ?? '', found.after ?? '', 3).flatMap((b) => (typeof b === 'number' ? [] : b)) : []), [found, !talk]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Those that have no place in what is shown. */
  const others = (left: Conversation[]) => talk && left.length > 0 && (
    <section className="stack tight" aria-label="Said about this file">{left.map((c, i) => <Thread key={c.first.id ?? i} of={c} talk={talk} />)}</section>
  );
  const alone = (what: ReactNode) => <>{what}{others(said)}</>;
  if (error) {
    return <div className="notice bad" role="alert">{error}</div>;
  }
  if (!found) {
    return <p role="status">Reading the file…</p>;
  }
  if (isImage(path) && other) {
    const sides = ([['before', 'It was'], ['after', 'It becomes']] as const).filter(([side]) => found.state !== (side === 'before' ? 'new' : 'deleted'));
    return alone(<div className="review-pictures">{sides.map(([side, label]) => <figure key={side}>{sides.length > 1 && <figcaption className="hint">{label}</figcaption>}<img className="review-image" src={other.picture(path, side)} alt={`${path}, ${label.toLowerCase()}`} /></figure>)}</div>);
  }
  if (isImage(path) && found.state !== 'deleted') {
    return <img className="review-image" src={assetUrl(site, path, moment ?? opened)} alt={path} />;
  }
  if (found.unreadable) {
    return alone(<p className="hint">{found.unreadable === 'large' ? 'This file is too large to compare here.' : 'This file is not text, so there is nothing to compare.'}</p>);
  }
  const spots: Spot[] = passages && !lines ? passages : compareTexts(found.before ?? '', found.after ?? '').flatMap((b) => (typeof b === 'number' ? [] : b.map(spotOf)));
  /** A conversation is shown once, at the first place it is about. */
  const at = (spot: Spot) => said.filter((c) => spots.find((s) => isAt(c, s)) === spot);
  const passageTalk = (p: Passage) => {
    const side = p.after ? 'after' : 'before';
    const own = p[side];
    if (!talk || !own) {
      return null;
    }
    const inside = near.filter((l) => (l.sign === '-') === (side === 'before') && l.line >= own[0] && l.line <= own[1]);
    return <LineTalk talk={talk} found={at(p)} side={side} line={(inside.findLast((l) => l.sign !== ' ') ?? inside.at(-1))?.line ?? own[1]} />;
  };
  const lineTalk = (l: DiffLine) => {
    const own = spotOf(l);
    return talk && <LineTalk talk={talk} found={said.filter((c) => isAt(c, own))} side={l.sign === '-' ? 'before' : 'after'} line={l.line} name={`Comment on line ${l.line}${l.sign === '-' ? ', which was removed' : ''}`} />;
  };
  return (
    <>
      {passages && !lines ? <Readable passages={passages} talk={talk && passageTalk} /> : <Changes before={found.before ?? ''} after={found.after ?? ''} talk={talk && lineTalk} />}
      {passages && <div><button type="button" className="link" onClick={() => setLines(!lines)}>{lines ? 'Show what changed in the text' : 'Show the changed lines in the file'}</button></div>}
      {others(said.filter((c) => !spots.some((s) => isAt(c, s))))}
    </>
  );
}

export const StatePill = ({ state }: { state: GitChange['state'] }) => <span className={`pill ${state === 'conflict' ? 'bad' : state === 'new' ? '' : 'info'}`}>{LABEL[state]}</span>;

/** Where it goes, and what to know before that. */
/** `where`: said instead of where it is published. */
export function SyncIntro({ sync, unsaved, where }: { sync: Sync; unsaved: number; where?: string }) {
  const { state, remote, main, behind } = sync;
  return (
    <>
      <p>
        {where ? where : remote
          ? `These are saved on this computer. ${main?.base && main.branch && main.base !== main.branch ? `Publishing puts them on “${main.branch}”, next to “${main.base}”.` : `Visitors see them after you publish${main?.branch ? `, from “${main.branch}”` : ''}.`}`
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
          What did you change?{sync.needsMessage ? ' *' : ''}
          <input value={sync.message} placeholder={sync.needsMessage ? '' : sync.usualMessage} required={sync.needsMessage} disabled={sync.busy} onChange={(e) => sync.write(e.target.value)} />
        </label>
      )}
    </>
  );
}

export function SyncError({ sync: { error, combine } }: { sync: Sync }) {
  return error && (
    <div className="notice bad" role="alert">
      {error.message}
      {error.conflicts.length > 0 && <ul>{error.conflicts.slice(0, SHOWN).map((p) => <li key={p} className="page-path">{p}</li>)}</ul>}
      {error.clash && <p><button type="button" className="button" onClick={combine}>Combine the two versions</button></p>}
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
