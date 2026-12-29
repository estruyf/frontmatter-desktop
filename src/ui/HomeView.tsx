// Where the app opens: what you were writing, what waits for you, and for who is new here, what
// to try first.

import { FileText, Pin } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { statusOf } from '../core/list';
import type { PageFile, Site } from '../core/types';
import { smallUrl } from './api';
import { type Summary, summarise } from './ContentList';
import { imageUrl } from './site';

interface Props {
  site: Site;
  pages: PageFile[];
  /** Pages with edits that are not saved. */
  unsaved: string[];
  /** Pages the site does not show yet as they are here. */
  offline: ReadonlySet<string>;
  /** Paths of the pages opened last, newest first. */
  recent: string[];
  onOpen: (path: string) => void;
  onNew: () => void;
  onDrafts: () => void;
  onInsights: () => void;
  /** Help for who is new here. */
  children?: ReactNode;
}

const RECENT = 3;
const day = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });

export function HomeView({ site, pages: files, unsaved, offline, recent, onOpen, onNew, onDrafts, onInsights, children }: Props) {
  const { goOn, pinned, drafts, last } = useMemo(() => {
    const pages = files.map((p) => summarise(p, site));
    const byPath = new Map(pages.map((p) => [p.path, p]));
    const published = pages.filter((p) => p.date && statusOf(p, site.config) === 'published').sort((a, b) => b.date!.getTime() - a.date!.getTime());
    const newest = pages.filter((p) => p.date).sort((a, b) => b.date!.getTime() - a.date!.getTime());
    const known = [...new Set([...unsaved, ...recent, ...site.drafts.map((d) => d.path)])].flatMap((path) => byPath.get(path) ?? []);
    return {
      // Without anything opened before, the newest pages are the most likely ones.
      goOn: (known.length > 0 ? known : newest).slice(0, RECENT),
      pinned: (site.pins ?? []).flatMap((path) => byPath.get(path) ?? []),
      drafts: pages.filter((p) => p.draft || !p.published).length,
      last: published[0],
    };
  }, [files, site, unsaved, recent]);
  const known = recent.length > 0 || unsaved.length > 0 || site.drafts.length > 0;
  const state = (p: Summary) => (unsaved.includes(p.path) ? 'Not saved yet' : offline.has(p.path) ? (p.published ? 'Changed, not online yet' : 'New, not online yet') : p.draft ? 'Draft' : '');
  const about = (p: Summary) => (state(p) ? <span className="state waiting"><span className="dot waiting" aria-hidden />{state(p)}</span> : <span className="hint">{p.date ? `${p.date.getTime() > Date.now() ? 'Planned for' : 'From'} ${day(p.date)}` : 'No date'}</span>);
  const days = last ? Math.floor((Date.now() - last.date!.getTime()) / 86_400_000) : 0;
  const [first, ...rest] = goOn;
  return (
    <main className="list home">
      <h1>{!first ? 'Welcome' : known ? 'Pick up where you left off' : 'What do you want to work on?'}</h1>
      {!first ? (
        <div className="empty-list">
          <p className="hint">There are no pages yet. Make the first one, or check under Site settings where Front Matter looks for them.</p>
          {site.canPush && <button className="button primary" onClick={onNew}>Write the first page</button>}
        </div>
      ) : (
        <ul className="home-go-on" aria-label="Pages to go on with">
          <li className="first">
            <button onClick={() => onOpen(first.path)}>
              {about(first)}
              <strong>{first.title}</strong>
              {first.description && <span className="page-text">{first.description}</span>}
              <span className="button soft" aria-hidden>{known ? 'Continue writing' : 'Open'}</span>
            </button>
          </li>
          {rest.map((p) => <li key={p.path}><button onClick={() => onOpen(p.path)}><strong>{p.title}</strong>{about(p)}</button></li>)}
        </ul>
      )}
      {children}
      {pinned.length > 0 && (
        <section className="stack tight wide" aria-labelledby="home-pinned">
          <h2 id="home-pinned"><Pin size={15} aria-hidden /> Pinned</h2>
          <ul className="home-pinned">
            {pinned.map((p) => {
              const url = imageUrl(site, p.image, p.path);
              return <li key={p.path}><button onClick={() => onOpen(p.path)}><span className="row-image">{url ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <FileText size={18} />}</span><strong>{p.title}</strong></button></li>;
            })}
          </ul>
        </section>
      )}
      {first && (drafts > 0 || last) && (
        <div className="home-more">
          {drafts > 0 && <button onClick={onDrafts}><span className="hint">Drafts</span><strong>{drafts === 1 ? '1 waiting to be finished' : `${drafts} waiting to be finished`}</strong></button>}
          {last && <button onClick={onInsights}><span className="hint">Last post</span><strong>{days === 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`}</strong></button>}
        </div>
      )}
    </main>
  );
}
