import { useEffect, useMemo, useRef, useState } from 'react';
import { contentTypeFor, draftState, missingRequired } from '../core/fields';
import { basename } from '../core/paths';
import type { PageFile, Site } from '../core/types';
import type { ApiError } from './api';
import { summarise } from './ContentList';
import { dataOf, NotSaved, type SavedPages, savePages } from './publish';
import type { Draft } from './site';

interface Props {
  site: Site;
  /** Pages with changes. */
  changed: Array<{ path: string; draft: Draft }>;
  onOpen: (path: string) => void;
  onSaved: (done: SavedPages) => void;
  onClose: () => void;
}

/** Choose which changed pages to save. */
export function SaveDialog({ site, changed: now, onOpen, onSaved, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // The list stays as it was when opened, also while it is being saved.
  const [changed] = useState(now);
  const [chosen, setChosen] = useState(() => new Set(changed.map((c) => c.path)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [warning, setWarning] = useState('');
  useEffect(() => ref.current?.showModal(), []);

  const { config } = site;
  const rows = useMemo(() => changed.map(({ path, draft }) => {
    const data = dataOf(draft);
    const type = contentTypeFor(data, path, config);
    const isNew = draft.sha === null;
    const page: PageFile | undefined = site.pages.find((p) => p.path === path);
    const title = String(data[config.seo.titleField] || data.title || (page ? summarise(page, site).title : basename(path)));
    const missing = missingRequired(type.fields, data);
    const hidden = config.draftField.type !== 'choice' && draftState(data, config);
    const flag = type.fields.find((f) => f.name === config.draftField.name)?.title || config.draftField.name;
    return {
      path, title, isNew,
      hints: [...(missing.length > 0 ? [`Still empty, but required: ${missing.join(', ')}.`] : []), ...(hidden ? [`“${flag}” is still on, so your site may not show it.`] : [])],
    };
  }), [changed]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = rows.filter((r) => chosen.has(r.path));
  const toggle = (path: string, on: boolean) => setChosen((c) => new Set(on ? [...c, path] : [...c].filter((p) => p !== path)));

  const working = useRef(false);
  const save = async () => {
    working.current = true;
    setBusy(true);
    setError(null);
    setProblems({});
    try {
      const done = await savePages(site, changed.filter((c) => chosen.has(c.path)));
      onSaved(done);
      working.current = false;
      if (done.warning) {
        setWarning(done.warning);
      } else {
        ref.current?.close();
      }
    } catch (e) {
      if (e instanceof NotSaved) {
        setProblems(e.pages);
        setChosen((c) => new Set([...c].filter((p) => !(p in e.pages))));
      } else {
        setError(e as ApiError);
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  return (
    // Typing while this runs would be lost when the saved version comes back.
    <dialog ref={ref} className="media publish" onCancel={(e) => working.current && e.preventDefault()} onClose={() => (working.current ? ref.current?.showModal() : onClose())} aria-label="Save changes">
      {warning ? (
        <>
          <h2>Saved</h2>
          <p className="notice">{warning}</p>
          <div className="row end"><button className="button primary" onClick={() => ref.current?.close()}>Close</button></div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h2>Save changes</h2>
          <p>The pages you choose are written to the folder of your site.</p>
          <ul className="choices">
            {rows.map((r) => (
              <li key={r.path}>
                <label>
                  <input type="checkbox" checked={chosen.has(r.path)} disabled={busy} onChange={(e) => toggle(r.path, e.target.checked)} />
                  <span className="stack tight">
                    <span className="row"><strong>{r.title}</strong>{r.isNew && <span className="pill">New</span>}</span>
                    <span className="page-path">{r.path}</span>
                    {chosen.has(r.path) && r.hints.map((h) => <span key={h} className="hint">{h}</span>)}
                  </span>
                </label>
                {problems[r.path] && <div className="notice bad" role="alert">{problems[r.path]} <button type="button" className="link" onClick={() => (ref.current?.close(), onOpen(r.path))}>Open the page</button></div>}
              </li>
            ))}
          </ul>
          {Object.keys(problems).length > 0 && <p>Nothing is saved yet. You can save the other pages now.</p>}
          {error && (
            <p className="notice bad" role="alert">{error.message}</p>
          )}
          <div className="row end">
            <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
            <button className="button primary" disabled={busy || picked.length === 0}>{busy ? 'Saving…' : `Save ${picked.length} ${picked.length === 1 ? 'page' : 'pages'}`}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
