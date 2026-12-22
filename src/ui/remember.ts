// The sites opened last, kept in this browser so that they show right away the next time while
// GitHub is asked what changed. Nothing depends on it: without storage, every visit is a first one.

import type { Site } from '../core/types';
import type { Ref } from './api';

const KEEP = 5;
const RECENT = 'recent:';
const FOLDERS = 'folders:';

interface Kept {
  id: string;
  /** Another version of the app may expect other things in a site. */
  build: string;
  at: number;
  site: Site;
}

const idOf = (user: string, ref: Ref) => `${user} ${ref.owner}/${ref.repo} ${ref.branch ?? ''}`;
export const done = <T,>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** Some browsers let a database wait forever. The rest of the app shouldn't. */
const soon = <T,>(work: Promise<T>) => Promise.race([work, new Promise<null>((resolve) => setTimeout(resolve, 1000, null))]);

const inSites = <T,>(mode: IDBTransactionMode, run: (sites: IDBObjectStore) => Promise<T>) => soon(tryUse('sites', mode, run));
export const inCopies = <T,>(mode: IDBTransactionMode, run: (copies: IDBObjectStore) => Promise<T>) => soon(tryUse('copies', mode, run));
async function tryUse<T>(store: string, mode: IDBTransactionMode, run: (sites: IDBObjectStore) => Promise<T>): Promise<T | null> {
  try {
    const opening = indexedDB.open('frontmatter', 2);
    opening.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) opening.result.createObjectStore('sites', { keyPath: 'id' }).createIndex('at', 'at');
      opening.result.createObjectStore('copies', { keyPath: 'id' }).createIndex('scope', 'scope');
    };
    const db = await done(opening);
    try {
      const tx = db.transaction(store, mode);
      const committed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      const [result] = await Promise.all([run(tx.objectStore(store)), committed]);
      return result;
    } finally {
      db.close();
    }
  } catch {
    // Private browsing, or no space left.
    return null;
  }
}

export async function recall(user: string, ref: Ref): Promise<Site | null> {
  const found = await inSites('readonly', (sites) => done<Kept | undefined>(sites.get(idOf(user, ref))));
  return found?.build === __BUILD__ ? found.site : null;
}

export const remember = (user: string, ref: Ref, site: Site) =>
  inSites('readwrite', async (sites) => {
    const id = idOf(user, ref);
    // Oldest first.
    const others = (await done(sites.index('at').getAllKeys())).filter((k) => k !== id);
    others.slice(0, Math.max(0, others.length - KEEP + 1)).forEach((k) => sites.delete(k));
    await done(sites.put({ id, build: __BUILD__, at: Date.now(), site } satisfies Kept));
  });

export const forget = (user: string, ref: Ref) => inSites('readwrite', (sites) => done(sites.delete(idOf(user, ref))));

export function forgetAll() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(RECENT) || k.startsWith(FOLDERS)).forEach((k) => localStorage.removeItem(k));
  } catch {
    // Nothing is kept there either.
  }
  return Promise.all([inSites('readwrite', (sites) => done(sites.clear())), inCopies('readwrite', (copies) => done(copies.clear()))]);
}

/** Where these are, for `stored` and `store`: new folders for images, which Git only knows
 *  once there is a file in them, and the paths of the pages opened last. */
export const foldersKey = (site: Site) => `${FOLDERS}${site.owner}/${site.repo}`;
export const recentKey = (user: string, repo: string) => `${RECENT}${user} ${repo}`;
