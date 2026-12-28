import { useEffect, useRef, useState } from 'react';
import type { FileVersion, Site } from '../core/types';
import { getHistory, getVersion } from './api';
import { Changes } from './Changes';

/** As many as the list shows. The server sends one more, to compare the oldest with. */
const SHOWN = 50;

interface Props {
  site: Site;
  path: string;
  /** The page as it is in the editor. */
  now: string;
  unsaved: boolean;
  onUse: (text: string) => void;
  onClose: () => void;
}

/** The versions of a page that were kept or published, and a way back to each. */
export function HistoryDialog({ site, path, now, unsaved, onUse, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [found, setFound] = useState<{ git: boolean; versions: FileVersion[] } | null>(null);
  const [error, setError] = useState('');
  /** Which version is shown, or `now`. Null until someone chooses: then it is the newest. */
  const [chosen, setChosen] = useState<number | 'now' | null>(null);
  const [mode, setMode] = useState<'then' | 'now'>('then');
  /** The text of each version that was opened. Null: the page was not there yet. */
  const [texts, setTexts] = useState<Record<string, string | null>>({});
  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    let current = true;
    getHistory(site, path).then((h) => current && setFound(h), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [site, path]);

  const versions = found?.versions ?? [];
  // What was changed since the last version is not in Git yet, but it is what people look for first.
  const newest = versions[0] as FileVersion | undefined;
  const last = newest && texts[newest.commit];
  const changed = typeof last === 'string' && last !== now;
  const open = chosen ?? (changed ? 'now' : 0);
  const version = open === 'now' ? undefined : (versions[open] as FileVersion | undefined);
  const earlier = open === 'now' ? undefined : (versions[open + 1] as FileVersion | undefined);
  useEffect(() => {
    let current = true;
    setError('');
    for (const v of [newest, version, earlier]) {
      if (v) {
        getVersion(v, site).then((text) => current && setTexts((all) => ({ ...all, [v.commit]: text })), (e: Error) => current && setError(e.message));
      }
    }
    return () => {
      current = false;
    };
  }, [site, newest, version, earlier]);

  const text = version && texts[version.commit];
  const before = earlier ? texts[earlier.commit] : '';
  const ready = open === 'now' || (typeof text === 'string' && typeof before === 'string');
  // Until it is known whether there is something newer, nothing is chosen.
  const looking = !error && (!found || (!!newest && last === undefined));
  const when = (v: FileVersion) => new Date(v.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <dialog ref={ref} className="media history" onClose={onClose} aria-label="Page history">
      <div className="stack">
        <h2>Page history</h2>
        {error && <div className="notice bad" role="alert">{error}</div>}
        {looking && <p role="status">Looking for earlier versions…</p>}
        {found && versions.length === 0 && (
          <p>{found.git ? 'This page has no versions yet. One is kept each time you publish.' : 'This folder is not kept in Git, so there are no earlier versions of its pages.'}</p>
        )}
        {newest && !looking && (
          <div className="history-body">
            <ol className="history-list" aria-label="Versions">
              {changed && (
                <li>
                  <button type="button" aria-pressed={open === 'now'} onClick={() => setChosen('now')}>
                    <strong>Now</strong>
                    <span>{unsaved ? 'With changes you did not save yet' : 'Saved, not published yet'}</span>
                  </button>
                </li>
              )}
              {versions.slice(0, SHOWN).map((v, i) => (
                <li key={v.commit}>
                  <button type="button" aria-pressed={i === open} onClick={() => setChosen(i)}>
                    <strong>{when(v)}</strong>
                    <span>{v.message}</span>
                    <span className="hint">{v.author}</span>
                  </button>
                </li>
              ))}
              {versions.length > SHOWN && <li className="hint">Older versions are in Git.</li>}
            </ol>
            <div className="stack">
              {open === 'now' ? <p className="hint">What changed since the last version, of {when(newest)}.</p> : <div className="row">
                <div className="switcher" role="group" aria-label="Compare">
                  <button type="button" aria-pressed={mode === 'then'} onClick={() => setMode('then')}>What changed then</button>
                  <button type="button" aria-pressed={mode === 'now'} onClick={() => setMode('now')}>Compared with now</button>
                </div>
              </div>}
              {version && version.path !== path && <p className="hint">The file was called <code>{version.path}</code> then.</p>}
              {ready ? <Changes before={(open === 'now' ? last : mode === 'then' ? before : text) ?? ''} after={(open === 'now' || mode === 'now' ? now : text) ?? ''} /> : !error && <p role="status">Opening this version…</p>}
            </div>
          </div>
        )}
        {version && <p className="hint">Going back changes the page in the editor. The file changes when you save.</p>}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Close</button>
          {version && (
            <button
              type="button"
              className="button primary"
              disabled={typeof text !== 'string' || text === now}
              onClick={() => {
                if (typeof text === 'string' && (!unsaved || confirm('Go back to this version, and lose the changes you did not save?'))) {
                  onUse(text);
                  ref.current?.close();
                }
              }}
            >
              Go back to this version
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
