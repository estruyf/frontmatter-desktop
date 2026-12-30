// Which pages link to a page: useful before it gets another name, and before it goes away.

import { useEffect, useState } from 'react';
import type { Site } from '../core/types';
import { getLinksTo } from './api';
import { summarise } from './ContentList';

export type Linking = Array<{ path: string; count: number }>;

/** Null while it is not known. Several pages count together, and links between them do not. */
export function useLinksTo(site: Site, paths: string[]): Linking | null {
  const [found, setFound] = useState<Linking | null>(null);
  const key = paths.join('\n');
  useEffect(() => {
    let current = true;
    setFound(null);
    linksToAll(site, key ? key.split('\n') : []).then((f) => current && setFound(f), () => {});
    return () => {
      current = false;
    };
  }, [site, key]);
  return found;
}
export async function linksToAll(site: Site, paths: string[]): Promise<Linking> {
  const all = new Map<string, number>();
  for (const found of await Promise.all(paths.slice(0, 50).map((p) => getLinksTo(site, p)))) {
    found.filter((f) => !paths.includes(f.path)).forEach((f) => all.set(f.path, (all.get(f.path) ?? 0) + f.count));
  }
  return [...all].map(([path, count]) => ({ path, count })).sort((a, b) => a.path.localeCompare(b.path));
}

export const pageCount = (n: number) => (n === 1 ? '1 page' : `${n} pages`);

/** The list, with a way to open each. */
export function LinkedFrom({ site, path, onOpen }: { site: Site; path: string; onOpen: (path: string) => void }) {
  const found = useLinksTo(site, [path]);
  const titleOf = (p: string) => {
    const page = site.pages.find((x) => x.path === p);
    return page ? summarise(page, site).title : p;
  };
  return (
    <section className="stack tight" aria-label="Pages that link here">
      <h3>Pages that link here</h3>
      {!found ? <p className="hint">Looking…</p> : found.length === 0 ? <p className="hint">No other page of your site links to this one.</p> : (
        <ul className="linked">
          {found.map((f) => (
            <li key={f.path}>
              {site.pages.some((p) => p.path === f.path) ? <button className="link" title={f.path} onClick={() => onOpen(f.path)}>{titleOf(f.path)}</button> : <span className="page-path">{f.path}</span>}
              {f.count > 1 && <span className="muted"> {f.count} times</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
