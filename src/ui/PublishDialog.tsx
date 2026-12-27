import { useEffect, useMemo, useRef, useState } from 'react';
import { contentTypeFor, draftState, missingRequired } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { basename } from '../core/paths';
import type { PageFile, Site } from '../core/types';
import type { ApiError } from './api';
import { summarise } from './ContentList';
import { dataOf, dropDraft, NotPublished, publishAll, type Published } from './publish';
import type { Draft } from './site';

interface Props {
  site: Site;
  /** Pages with changes. Without a draft it was saved on GitHub, and not opened in this tab. */
  changed: Array<{ path: string; draft?: Draft }>;
  onOpen: (path: string) => void;
  /** Called when the pages are on GitHub; `dropped` are pages whose saved draft is gone. */
  onPublished: (done: Published, dropped: string[]) => void;
  onClose: () => void;
}

/** Choose which changed pages to publish, in one commit. */
export function PublishDialog({ site, changed: now, onOpen, onPublished, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // The list stays as it was when opened, also while it is being published.
  const [changed] = useState(now);
  // Saved drafts can be someone else's unfinished work, so those are not chosen for you.
  const [chosen, setChosen] = useState(() => new Set(changed.filter((c) => c.draft).map((c) => c.path)));
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<string[]>([]);
  useEffect(() => ref.current?.showModal(), []);

  const { config } = site;
  // In a folder on this computer, this writes the files. Publishing is a step of its own.
  const local = !!site.local;
  const rows = useMemo(() => changed.map(({ path, draft }) => {
    const stored = site.drafts.find((d) => d.path === path);
    const data = draft ? dataOf(draft) : parseFile(stored?.head ?? '').data;
    const type = contentTypeFor(data, path, config);
    const isNew = draft ? draft.sha === null : !site.pages.some((p) => p.path === path);
    const page: PageFile | undefined = site.pages.find((p) => p.path === path);
    const title = String(data[config.seo.titleField] || data.title || (page ? summarise(page, site).title : basename(path)));
    const missing = missingRequired(type.fields, data);
    const hidden = config.draftField.type !== 'choice' && draftState(data, config);
    const flag = type.fields.find((f) => f.name === config.draftField.name)?.title || config.draftField.name;
    return {
      path, title, isNew, here: !!draft,
      hints: [...(missing.length > 0 ? [`Still empty, but required: ${missing.join(', ')}.`] : []), ...(hidden ? [`“${flag}” is still on, so your site may not show it.`] : [])],
    };
  }), [changed]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = rows.filter((r) => chosen.has(r.path));
  const verb = picked.length > 0 && picked.every((r) => r.isNew) ? 'Add' : 'Update';
  const note = message ?? (picked.length <= 2 ? `${verb} ${picked.map((r) => `“${r.title}”`).join(' and ')}` : `${verb} ${picked.length} pages`);
  const toggle = (path: string, on: boolean) => setChosen((c) => new Set(on ? [...c, path] : [...c].filter((p) => p !== path)));

  const working = useRef(false);
  const publish = async () => {
    working.current = true;
    setBusy(true);
    setError(null);
    setProblems({});
    try {
      const done = await publishAll(site, changed.filter((c) => chosen.has(c.path)), note);
      const left = await Promise.all(done.pages.map(async (p) => ({ ...p, problem: p.stored ? await dropDraft(site, p.path, p.stored) : null })));
      onPublished(done, left.filter((p) => p.stored && !p.problem).map((p) => p.path));
      const said = [...(done.warning ? [done.warning] : []), ...left.filter((p) => p.problem).map((p) => `${rows.find((r) => r.path === p.path)!.title}: ${p.problem}`)];
      working.current = false;
      if (said.length > 0) {
        setNotes(said);
      } else {
        ref.current?.close();
      }
    } catch (e) {
      if (e instanceof NotPublished) {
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
    // Typing while this runs would be lost when the published version comes back.
    <dialog ref={ref} className="media publish" onCancel={(e) => working.current && e.preventDefault()} onClose={() => (working.current ? ref.current?.showModal() : onClose())} aria-label={local ? 'Save changes' : 'Publish changes'}>
      {notes.length > 0 ? (
        <>
          <h2>{local ? 'Saved' : `Published to ${site.branch}`}</h2>
          <div className="notice"><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>
          <div className="row end"><button className="button primary" onClick={() => ref.current?.close()}>Close</button></div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void publish();
          }}
        >
          <h2>{local ? 'Save changes' : `Publish to ${site.branch}`}</h2>
          <p>{local ? 'The pages you choose are written to the folder of your site.' : 'The pages you choose go in one commit. If your site deploys from this branch, they go live.'}</p>
          <ul className="choices">
            {rows.map((r) => (
              <li key={r.path}>
                <label>
                  <input type="checkbox" checked={chosen.has(r.path)} disabled={busy} onChange={(e) => toggle(r.path, e.target.checked)} />
                  <span className="stack tight">
                    <span className="row"><strong>{r.title}</strong>{r.isNew && <span className="pill">New</span>}{!r.here && <span className="pill info">Saved draft</span>}</span>
                    <span className="page-path">{r.path}</span>
                    {chosen.has(r.path) && r.hints.map((h) => <span key={h} className="hint">{h}</span>)}
                  </span>
                </label>
                {problems[r.path] && <div className="notice bad" role="alert">{problems[r.path]} <button type="button" className="link" onClick={() => (ref.current?.close(), onOpen(r.path))}>Open the page</button></div>}
              </li>
            ))}
          </ul>
          {rows.some((r) => !r.here) && <p className="hint">A saved draft can be from someone else who works on this site.</p>}
          {Object.keys(problems).length > 0 && <p>{local ? 'Nothing is saved yet. You can save the other pages now.' : 'Nothing is published yet. You can publish the other pages now.'}</p>}
          {error && (
            <div className="notice bad" role="alert">
              {error.message}
              {error.status === 401 && <> <a href="/api/auth/login" target="_blank" rel="noreferrer">Sign in again in a new tab</a>, then publish. Your changes stay here.</>}
            </div>
          )}
          {!local && <label className="field">Describe the change<input value={picked.length === 0 && message === null ? '' : note} disabled={busy} onChange={(e) => setMessage(e.target.value)} /></label>}
          <div className="row end">
            <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
            <button className="button primary" disabled={busy || picked.length === 0}>{busy ? (local ? 'Saving…' : 'Publishing…') : `${local ? 'Save' : 'Publish'} ${picked.length} ${picked.length === 1 ? 'page' : 'pages'}`}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
