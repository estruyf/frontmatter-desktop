// Find and replace in every page of the site. What changes is shown before anything does.

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { type Hit, replaceInPage } from '../core/findText';
import type { FileChange, Site } from '../core/types';
import { getPage, getTexts, saveAll } from './api';
import { summarise } from './ContentList';
import { pageCount } from './LinkedFrom';
import type { Saved } from './site';

interface Props {
  site: Site;
  start: string;
  /** Pages with edits that are not saved. */
  unsaved: string[];
  onSaved: Saved;
  onOpen: (path: string) => void;
  onClose: () => void;
}
const times = (n: number) => (n === 1 ? '1 place' : `${n} places`);
/** At once on the screen. */
const PAGES = 50;
const HITS = 3;

export function ReplaceDialog({ site, start, unsaved, onSaved, onOpen, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [find, setFind] = useState(start);
  const [to, setTo] = useState('');
  const [exact, setExact] = useState(false);
  const [word, setWord] = useState(false);
  const [addresses, setAddresses] = useState(false);
  const [texts, setTexts] = useState<Record<string, string> | null>(null);
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [most, setMost] = useState(PAGES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** What was done, and how to take it back. */
  const [done, setDone] = useState<{ said: string; back: FileChange[] } | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  const load = () => getTexts(site).then(setTexts, (e: Error) => setError(e.message));
  useEffect(() => void load(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const wanted = useDeferredValue(find);
  // One letter is in every page many times, and says nothing.
  const enough = wanted.trim().length > 1;
  const pages = useMemo(() => {
    if (!texts || !enough) {
      return [];
    }
    const low = wanted.toLowerCase();
    return site.pages.flatMap((page) => {
      const text = texts[page.path];
      if (!text || !text.toLowerCase().includes(low)) {
        return [];
      }
      const { hits } = replaceInPage(text, page.path, { find: wanted, exact, word }, null, site.config, addresses);
      return hits.length > 0 ? [{ path: page.path, title: summarise(page, site).title, hits }] : [];
    }).sort((a, b) => b.hits.length - a.hits.length || a.title.localeCompare(b.title));
  }, [texts, enough, wanted, exact, word, addresses, site]);
  const waits = (path: string) => unsaved.includes(path);
  const chosen = pages.filter((p) => !left.has(p.path) && !waits(p.path));
  const all = chosen.reduce((n, p) => n + p.hits.length, 0);
  const work = async (job: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load();
      setBusy(false);
    }
  };
  const replace = () => work(async () => {
    const files: FileChange[] = [];
    const before = new Map<string, string>();
    let count = 0;
    for (const { path } of chosen) {
      // As it is now: it can have changed since this window opened.
      const { sha, text } = await getPage(site, path);
      const next = replaceInPage(text, path, { find: wanted, exact, word }, to, site.config, addresses);
      if (next.text !== text) {
        count += next.hits.length;
        before.set(path, text);
        files.push({ path, baseSha: sha, content: next.text });
      }
    }
    const back: FileChange[] = [];
    const say = () => setDone({ said: `Replaced in ${times(count)}, in ${pageCount(back.length)}.`, back });
    try {
      await saveAll(site, files, (saved, shas) => {
        onSaved(saved, shas);
        saved.forEach(({ path }) => back.push({ path, baseSha: shas[path], content: before.get(path)! }));
      });
      say();
    } catch (e) {
      if (back.length > 0) {
        say();
      }
      throw e;
    }
  });
  const undo = (back: FileChange[]) => work(async () => {
    await saveAll(site, back, onSaved);
    setDone({ said: `${pageCount(back.length)} ${back.length === 1 ? 'is' : 'are'} as before.`, back: [] });
  });
  const change = <T,>(set: (value: T) => void) => (value: T) => (set(value), setDone(null), setMost(PAGES));
  const row = (h: Hit, i: number) => <li key={i}>{h.where && <strong>{h.where}: </strong>}{h.before}<del>{h.found}</del>{to && <ins>{to}</ins>}{h.after}</li>;
  return (
    <dialog ref={ref} className="replace" aria-label="Find and replace in all pages" onCancel={(e) => busy && e.preventDefault()} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), !busy && all > 0 && void replace())}>
        <h2>Find and replace in all pages</h2>
        <div className="pair">
          <label className="field">Find<input autoFocus value={find} disabled={busy} onChange={(e) => change(setFind)(e.target.value)} /></label>
          <label className="field">Replace with<input value={to} disabled={busy} onChange={(e) => change(setTo)(e.target.value)} /></label>
        </div>
        <div className="checks">
          {([['Capitals count', exact, setExact], ['Whole words only', word, setWord], ['Also in addresses of links and images', addresses, setAddresses]] as const).map(([label, on, set]) => (
            <label key={label} className="row"><input type="checkbox" checked={on} disabled={busy} onChange={(e) => change(set)(e.target.checked)} /> {label}</label>
          ))}
        </div>
        {error && <p className="notice bad" role="alert">{error}</p>}
        {done && <p className="notice row" role="status"><span className="grow">{done.said}</span>{done.back.length > 0 && <button type="button" className="button" disabled={busy} onClick={() => void undo(done.back)}>Undo</button>}</p>}
        <div className="replace-list">
          {!texts ? !error && <p className="hint">Looking at your pages…</p> : !enough ? <p className="hint">Type at least two letters. The text and the details of your pages are looked at, but not tags, slugs and dates.</p> : pages.length === 0 ? !done && <p className="hint">No page has this.</p> : (
            <ul>
              {pages.slice(0, most).map((p) => (
                <li key={p.path}>
                  <div className="row">
                    <label className="row grow"><input type="checkbox" checked={!left.has(p.path) && !waits(p.path)} disabled={busy || waits(p.path)} onChange={() => setLeft((now) => new Set(now.has(p.path) ? [...now].filter((x) => x !== p.path) : [...now, p.path]))} /> <strong>{p.title}</strong> <span className="muted">{p.hits.length}</span></label>
                    <button type="button" className="ghost" title={p.path} disabled={busy} onClick={() => (ref.current?.close(), onOpen(p.path))}>Open</button>
                  </div>
                  {waits(p.path) && <p className="hint">Left out: it has changes that are not saved yet.</p>}
                  <ul className="replace-hits">{(open.has(p.path) ? p.hits : p.hits.slice(0, HITS)).map(row)}</ul>
                  {p.hits.length > HITS && !open.has(p.path) && <button type="button" className="link" onClick={() => setOpen(new Set([...open, p.path]))}>And {p.hits.length - HITS} more</button>}
                </li>
              ))}
            </ul>
          )}
          {pages.length > most && <button type="button" className="button" onClick={() => setMost(most + PAGES)}>Show more pages</button>}
        </div>
        <div className="row end">
          <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>Close</button>
          <button className="button primary" disabled={busy || all === 0 || wanted !== find || to === wanted}>{busy ? 'Working…' : all === 0 ? 'Replace' : `${to ? 'Replace' : 'Remove'} in ${times(all)}, ${pageCount(chosen.length)}`}</button>
        </div>
      </form>
    </dialog>
  );
}
