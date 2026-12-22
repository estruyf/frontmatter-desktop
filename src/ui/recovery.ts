import { useEffect, useRef, useState } from 'react';
import type { Site } from '../core/types';
import { done, inCopies } from './remember';
import { type Draft, isUnsaved } from './site';

interface Copy {
  id: string;
  scope: string;
  path: string;
  at: number;
  draft: Draft;
}

const remove = (id: string) => inCopies('readwrite', (store) => done(store.delete(id)));

export function restoreDraft(copy: Copy, revision: number): Draft {
  const uploads = copy.draft.uploads.map(({ path, base64 }) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return { path, base64, url: URL.createObjectURL(new Blob([bytes])) };
  });
  return { ...copy.draft, uploads, revision };
}

export function useRecovery(user: string, site: Site | null, drafts: Record<string, Draft>) {
  const scope = site?.canPush ? JSON.stringify([user, site.owner, site.repo, site.branch]) : '';
  const [copies, setCopies] = useState<Copy[]>([]);
  const [saved, setSaved] = useState<Record<string, Draft>>({});
  const [failed, setFailed] = useState(false);
  // Each tab owns its own copies, even when two tabs edit the same page.
  const active = useRef(new Map<string, Copy>());

  useEffect(() => {
    let current = true;
    active.current.clear();
    setSaved({});
    setCopies([]);
    setFailed(false);
    if (scope) {
      void inCopies('readonly', (store) => done<Copy[]>(store.index('scope').getAll(scope))).then((found) => {
        if (!current) return;
        if (found === null) setFailed(true);
        else setCopies(found.sort((a, b) => b.at - a.at));
      });
    }
    return () => { current = false; };
  }, [scope]);

  useEffect(() => {
    if (!scope || !site) return;
    const pending: Copy[] = [];
    for (const path of new Set([...active.current.keys(), ...Object.keys(drafts)])) {
      const draft = drafts[path];
      const last = active.current.get(path);
      if (!draft || !isUnsaved(draft, site)) {
        if (last) {
          active.current.delete(path);
          void remove(last.id).then((result) => { if (result === null) setFailed(true); });
          setSaved(({ [path]: _, ...rest }) => rest);
        }
      } else if (last?.draft !== draft) {
        const copy = { id: last?.id ?? crypto.randomUUID(), scope, path, draft, at: Date.now() };
        pending.push(copy);
      }
    }
    if (!pending.length) return;
    // Don't clone the page and its pending uploads for every keystroke.
    const write = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', flush);
      for (const copy of pending) active.current.set(copy.path, copy);
      void inCopies('readwrite', (store) => Promise.all(pending.map((copy) => done(store.put(copy))))).then((result) => {
        if (result === null) return setFailed(true);
        for (const copy of pending) {
          if (active.current.get(copy.path) === copy) setSaved((all) => ({ ...all, [copy.path]: copy.draft }));
        }
      });
    };
    const flush = () => { if (document.hidden) write(); };
    const timer = setTimeout(write, 300);
    document.addEventListener('visibilitychange', flush);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [scope, site, drafts]);

  const dismiss = (copy: Copy, restore: boolean) => {
    if (restore) active.current.set(copy.path, copy);
    else void remove(copy.id).then((result) => { if (result === null) setFailed(true); });
    setCopies((all) => all.filter((c) => c !== copy));
  };
  return { copies: copies.filter((c) => c.scope === scope), saved, failed, dismiss };
}
