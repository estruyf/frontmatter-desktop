// Everything that is not online yet, to look at and to publish: the list on the left, and what
// is different in one of them next to it.

import { useEffect, useRef, useState } from 'react';
import { type ApiError, getGit } from './api';
import { basename } from '../core/paths';
import { ChooseAll, ConfirmUndo, Describe, FileChanges, LISTED, MoreChanges, NoChanges, StatePill, SyncButton, SyncError, SyncIntro, type SyncProps, useSync } from './sync';

export function ChangesView({ said, onOpen, onLost, ...props }: SyncProps & { said: string; onOpen: (path: string) => void; onLost: (error: ApiError) => void }) {
  const { site, unsaved } = props;
  const sync = useSync({ ...props, onLost });
  const { state, setState, error, changes, left, busy, working, remote, main } = sync;
  const shown = changes.slice(0, LISTED);
  const [wanted, setWanted] = useState('');
  /** The first one that goes along, until someone chooses. */
  const current = shown.find((c) => c.path === wanted) ?? shown.find((c) => !left.has(c.path)) ?? shown[0];

  // Files can change in another program while this is open. What is read here has to be what is
  // published, so after coming back it is all read again.
  const [moment, setMoment] = useState(() => String(Date.now()));
  useEffect(() => {
    let mine = true;
    const look = () => {
      if (!working.current) {
        setMoment(String(Date.now()));
        getGit(site).then((s) => mine && !working.current && setState(s), () => {});
      }
    };
    addEventListener('focus', look);
    return () => {
      mine = false;
      removeEventListener('focus', look);
    };
  }, [site, setState, working]);

  const list = useRef<HTMLUListElement>(null);
  const step = (by: number) => {
    const next = shown[shown.findIndex((c) => c.path === current?.path) + by];
    if (next) {
      setWanted(next.path);
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-current]')?.focus());
    }
  };
  const title = current && sync.title(current.path);
  return (
    <main className="list changes">
      <div className="stack tight">
        <h1>{remote || !state ? 'Put your changes online' : 'Keep a version'}</h1>
        {said && !error && <p className="saved" role="status">{said}</p>}
        {!state && !error && <p role="status">Looking at what changed…</p>}
        {state && <SyncIntro sync={sync} unsaved={unsaved} />}
      </div>
      <div className="changes-body">
        <form className="changes-side" aria-label="Publish" onSubmit={(e) => (e.preventDefault(), void sync.publish())}>
          {changes.length > 0 ? (
            <div className="sheet">
              {changes.length > 1 && <ChooseAll sync={sync} />}
              <ul ref={list} aria-label="Changed files" onKeyDown={(e) => {
                const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
                if (by) {
                  e.preventDefault();
                  step(by);
                }
              }}>
                {shown.map((c) => (
                  <li key={c.path}>
                    <input type="checkbox" aria-label={`Include ${c.path}`} checked={!left.has(c.path)} disabled={busy} onChange={() => sync.toggle(c.path)} />
                    <button type="button" title={c.path} aria-current={c === current || undefined} onClick={() => setWanted(c.path)}>
                      <strong>{sync.title(c.path) ?? basename(c.path)}</strong>
                      <StatePill state={c.state} />
                      {!left.has(c.path) && c.state !== 'deleted' && sync.hints(c.path).map((h) => <span key={h} className="hint wide-hint">{h}</span>)}
                    </button>
                  </li>
                ))}
              </ul>
              <MoreChanges sync={sync} />
            </div>
          ) : state && <NoChanges sync={sync} />}
          {state && <Describe sync={sync} />}
          <SyncError sync={sync} />
          <SyncButton sync={sync} />
          {remote && changes.length > 0 && (!main?.base || main.base === main.branch) && <p className="hint">Your site shows the changes once it is built again.</p>}
        </form>
        {current && (
          <section key={current.path} className="sheet changes-file" aria-label={current.path}>
            <header className="row wrap">
              <div className="grow"><h2>{title ?? basename(current.path)}</h2><p className="page-path">{current.path}</p></div>
              {current.state !== 'deleted' && sync.isPage(current.path) && <button type="button" className="button" onClick={() => onOpen(current.path)}>Open page</button>}
              {(current.state === 'changed' || current.state === 'deleted') && <button type="button" className="button" disabled={busy} onClick={() => sync.setUndoing(current.path)}>Undo these changes…</button>}
            </header>
            <FileChanges site={site} path={current.path} moment={moment} readable={sync.isPage(current.path) ? sync.nameOf(current.path) : undefined} />
          </section>
        )}
      </div>
      <ConfirmUndo sync={sync} />
    </main>
  );
}
