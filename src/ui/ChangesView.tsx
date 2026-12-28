// Everything that changed in the folder, on a page of its own: for when there is more than a
// dialog has room for.

import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GitChange } from '../core/types';
import { type ApiError, getGit } from './api';
import { basename } from '../core/paths';
import { ChooseAll, ConfirmUndo, Describe, FileChanges, LISTED, MoreChanges, NoChanges, StatePill, type Sync, SyncButton, SyncError, SyncIntro, type SyncProps, useSync } from './sync';

export function ChangesView({ onOpen, onLost, ...props }: SyncProps & { onOpen: (path: string) => void; onLost: (error: ApiError) => void }) {
  const { site, unsaved } = props;
  const sync = useSync({ ...props, onLost });
  const { state, setState, error, changes, left, busy, working } = sync;
  const shown = changes.slice(0, LISTED);
  const list = useRef<HTMLUListElement>(null);
  const files = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState('');
  /** Until when scrolling is because of a click in the list, which already says where it is. */
  const jumped = useRef(0);

  // Files can change in another program while this is open. What is read here has to be what is
  // published, so after coming back it is all read again.
  const [moment, setMoment] = useState(() => String(Date.now()));
  useEffect(() => {
    let current = true;
    const look = () => {
      if (!working.current) {
        setMoment(String(Date.now()));
        getGit(site).then((s) => current && !working.current && setState(s), () => {});
      }
    };
    addEventListener('focus', look);
    return () => {
      current = false;
      removeEventListener('focus', look);
    };
  }, [site, setState, working]);

  // The file at the top of the window is the current one in the list.
  const names = shown.map((c) => c.path).join('\n');
  useEffect(() => {
    if (!files.current) {
      return;
    }
    const watch = new IntersectionObserver((seen) => {
      const first = seen.find((s) => s.isIntersecting);
      if (first && Date.now() > jumped.current) {
        setAt((first.target as HTMLElement).dataset.path!);
      }
    }, { rootMargin: '-25% 0px -74% 0px' });
    files.current.querySelectorAll('[data-path]').forEach((f) => watch.observe(f));
    return () => watch.disconnect();
  }, [names]);
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-current]');
    if (row && list.current) {
      // Not `scrollIntoView`: that can move the page as well.
      const [box, mine] = [list.current.getBoundingClientRect(), row.getBoundingClientRect()];
      list.current.scrollTop += mine.top < box.top ? mine.top - box.top : mine.bottom > box.bottom ? mine.bottom - box.bottom : 0;
    }
  }, [at]);
  /** The file that was gone to. The ones around it are read then and grow, so it is held in its
   *  place until someone scrolls. */
  const held = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const loose = () => (held.current = null);
    const by = ['wheel', 'touchmove', 'keydown', 'mousedown'] as const;
    by.forEach((e) => addEventListener(e, loose, { passive: true }));
    return () => by.forEach((e) => removeEventListener(e, loose));
  }, []);
  const hold = () => {
    if (held.current) {
      jumped.current = Date.now() + 500;
      held.current.scrollIntoView({ block: 'start' });
    }
    return !!held.current;
  };
  const jump = (path: string) => {
    setAt(path);
    held.current = [...(files.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])].find((f) => f.dataset.path === path) ?? null;
    hold();
    held.current?.focus({ preventScroll: true });
  };

  return (
    <main className="list wide changes">
      <div className={changes.length > 0 ? 'changes-body' : 'stack'}>
        <div className="changes-side">
        <h1>Changes</h1>
        {!state && !error && <p role="status">Looking at what changed…</p>}
        {state && <SyncIntro sync={sync} unsaved={unsaved} />}
        <form aria-label="Publish" onSubmit={(e) => (e.preventDefault(), void sync.publish())}>
          {changes.length > 0 ? (
            <>
              {changes.length > 1 && <ChooseAll sync={sync} />}
              <ul ref={list} aria-label="Changed files">
                {shown.map((c) => (
                  <li key={c.path}>
                    <input type="checkbox" aria-label={`Include ${c.path}`} checked={!left.has(c.path)} disabled={busy} onChange={() => sync.toggle(c.path)} />
                    <button type="button" title={c.path} aria-current={at === c.path || undefined} onClick={() => jump(c.path)}>
                      <span>{sync.title(c.path) ?? basename(c.path)}</span>
                      <StatePill state={c.state} />
                    </button>
                  </li>
                ))}
              </ul>
              <MoreChanges sync={sync} />
            </>
          ) : state && <NoChanges sync={sync} />}
          {state && <Describe sync={sync} />}
          <SyncError sync={sync} />
          <SyncButton sync={sync} />
        </form>
        </div>
        {changes.length > 0 && (
          <div className="changes-files" ref={files}>
            {shown.map((c) => <ChangedFile key={c.path} change={c} sync={sync} site={site} moment={moment} hold={hold} onOpen={onOpen} />)}
          </div>
        )}
      </div>
      <ConfirmUndo sync={sync} />
    </main>
  );
}

interface FileProps {
  change: GitChange;
  sync: Sync;
  site: SyncProps['site'];
  moment: string;
  /** Put the file that was gone to back in its place. False when there is none. */
  hold: () => boolean;
  onOpen: (path: string) => void;
}

function ChangedFile({ change: { path, state }, sync, site, moment, hold, onOpen }: FileProps) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  // Read when it comes near, from either side: there can be hundreds. One that is only read when
  // it is on the screen pushes away what is under it.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver(([seen]) => {
      if (seen.isIntersecting) {
        setNear(true);
        watch.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  // One above what is on the screen grows when it is read: what someone looks at stays in its place.
  const holds = useRef(hold);
  holds.current = hold;
  useEffect(() => {
    if (!near) {
      return;
    }
    const file = ref.current!;
    const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header'));
    let was = file.getBoundingClientRect().height;
    const watch = new ResizeObserver(() => {
      const { top, height } = file.getBoundingClientRect();
      const grew = height - was;
      was = height;
      if (grew !== 0) {
        watch.disconnect();
        if (!holds.current() && top < header) {
          scrollBy(0, grew);
        }
      }
    });
    watch.observe(file);
    return () => watch.disconnect();
  }, [near]);
  const title = sync.title(path);
  return (
    <section ref={ref} className="changes-file" data-path={path} tabIndex={-1} aria-label={path}>
      <header className="row">
        <button type="button" className="ghost" aria-expanded={open} aria-label={`Changes in ${path}`} title={open ? 'Hide' : 'Show'} onClick={() => setOpen(!open)}>{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
        <span className="grow">{title && <strong>{title}</strong>}<span className="page-path">{path}</span></span>
        <StatePill state={state} />
        {state !== 'deleted' && sync.isPage(path) && <button type="button" className="button" aria-label={`Open ${path}`} onClick={() => onOpen(path)}>Open</button>}
        {(state === 'changed' || state === 'deleted') && <button type="button" className="button" aria-label={`Undo changes in ${path}`} disabled={sync.busy} onClick={() => sync.setUndoing(path)}>Undo</button>}
        <label className="row"><input type="checkbox" checked={!sync.left.has(path)} disabled={sync.busy} onChange={() => sync.toggle(path)} /> Include</label>
      </header>
      {open && (
        <div className="stack tight">
          {state !== 'deleted' && sync.hints(path).map((h) => <span key={h} className="hint">{h}</span>)}
          {near ? <FileChanges site={site} path={path} moment={moment} /> : <p role="status">Reading the file…</p>}
        </div>
      )}
    </section>
  );
}
