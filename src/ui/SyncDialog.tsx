import { useEffect, useRef, useState } from 'react';
import { ChooseAll, ConfirmUndo, Describe, FileChanges, LISTED, MoreChanges, NoChanges, StatePill, SyncButton, SyncError, SyncIntro, type SyncProps, useSync } from './sync';

interface Props extends SyncProps {
  /** Whether the app looks for changes from others by itself. */
  looks: boolean;
  onLooks: (on: boolean) => void;
  /** To the page with all changes. */
  onAll: () => void;
  onClose: () => void;
}

/** Send the changes in the folder to where the site is published from, and get what is new there. */
export function SyncDialog({ looks, onLooks, onAll, onClose, ...props }: Props) {
  const { site, unsaved } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const sync = useSync(props);
  const { state, error, busy, changes, left, remote, nothing, working } = sync;
  const [open, setOpen] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  return (
    <>
    {/* It stays while it works: a problem has to be seen. */}
    <dialog ref={ref} className="media" onCancel={(e) => working.current && e.preventDefault()} onClose={() => (working.current ? ref.current?.showModal() : onClose())} aria-label="Publish">
      <form className="stack" onSubmit={(e) => (e.preventDefault(), void sync.publish().then((done) => done && ref.current?.close()))}>
        <h2>{remote || !state ? 'Publish' : 'Keep a version'}</h2>
        {!state && !error && <p role="status">Looking at what changed…</p>}
        {state && (
          <>
            <SyncIntro sync={sync} unsaved={unsaved} />
            {changes.length > 0 ? (
              <div className="stack review">
                <div className="row review-top">
                  {changes.length > 1 && <ChooseAll sync={sync} />}
                  <span className="grow" />
                  <button type="button" className="link" disabled={busy} onClick={onAll}>View all changes</button>
                </div>
                <ul aria-label="Changed files">
                  {changes.slice(0, LISTED).map((c) => (
                    <li key={c.path}>
                      <div className="row">
                        <label className="review-file">
                          <input type="checkbox" aria-label={`Include ${c.path}`} checked={!left.has(c.path)} disabled={busy} onChange={() => sync.toggle(c.path)} />
                          <span>
                            {sync.title(c.path) && <strong>{sync.title(c.path)}</strong>}
                            <span className="page-path">{c.path}</span>
                          </span>
                        </label>
                        <StatePill state={c.state} />
                        <button type="button" className="button" aria-expanded={open === c.path} aria-label={`Show changes in ${c.path}`} onClick={() => setOpen(open === c.path ? '' : c.path)}>{open === c.path ? 'Hide' : 'Show'}</button>
                        {(c.state === 'changed' || c.state === 'deleted') && <button type="button" className="button" aria-label={`Undo changes in ${c.path}`} disabled={busy} onClick={() => sync.setUndoing(c.path)}>Undo</button>}
                      </div>
                      {c.state !== 'deleted' && !left.has(c.path) && sync.hints(c.path).map((h) => <span key={h} className="hint review-hint">{h}</span>)}
                      {open === c.path && <FileChanges site={site} path={c.path} />}
                    </li>
                  ))}
                </ul>
                <MoreChanges sync={sync} />
              </div>
            ) : (
              <NoChanges sync={sync} />
            )}
            <Describe sync={sync} />
          </>
        )}
        <SyncError sync={sync} />
        {remote && <label className="row"><input type="checkbox" checked={looks} onChange={(e) => onLooks(e.target.checked)} /> Look for changes from others every 15 minutes</label>}
        <div className="row end">
          <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>{nothing ? 'Close' : 'Cancel'}</button>
          <SyncButton sync={sync} />
        </div>
      </form>
    </dialog>
    <ConfirmUndo sync={sync} />
    </>
  );
}
