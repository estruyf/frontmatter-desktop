import { useEffect, useMemo, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { contentTypeFor } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import type { PageFile, Site } from '../core/types';
import { getPage } from './api';
import { summarise } from './ContentList';
import { type Heading, writingStats } from './writing';

interface Props {
  site: Site;
  path: string;
  headings: Heading[];
  selection: string;
  /** Where it goes now, to change a link that is there. */
  address?: string;
  /** With the link as Markdown, and what it is made of. */
  onClose: (markdown?: string, link?: { text: string; url: string }) => void;
}

export function LinkDialog({ site, path, headings, selection, address, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<PageFile | null>(null);
  const [sections, setSections] = useState<Heading[]>([]);
  const [error, setError] = useState('');
  const [label, setLabel] = useState(selection);
  const [url, setUrl] = useState(address ?? '');
  const name = address === undefined ? 'Insert link' : 'Change link';
  const [anchor, setAnchor] = useState('');
  /** The newest first, as in the list of pages. Without a date they come last. */
  const pages = useMemo(() => {
    const time = (page: PageFile) => summarise(page, site).date?.getTime() ?? -Infinity;
    return site.pages.filter((page) => page.path !== path).sort((a, b) => (time(a) === time(b) ? summarise(a, site).title.localeCompare(summarise(b, site).title) : time(b) - time(a)));
  }, [site, path]);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return pages.filter((page) => page.path.toLowerCase().includes(term) || summarise(page, site).title.toLowerCase().includes(term));
  }, [site, pages, query]);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!target) return;
    let current = true;
    getPage(site, target.path).then(
      ({ text }) => { if (current) setSections(writingStats(parseFile(text).body).headings); },
      (e: Error) => { if (current) setError(e.message); },
    );
    return () => { current = false; };
  }, [site, target]);

  const choose = (page: PageFile) => {
    const { data, title } = summarise(page, site);
    const { config } = site;
    setTarget(page);
    setSections([]);
    setError('');
    setAnchor('');
    setUrl(previewPath(page.path, data, contentTypeFor(data, page.path, config), folderFor(page.path, config), config));
    if (!selection) setLabel(title);
  };
  const href = url.trim() + anchor;
  return (
    <dialog ref={dialog} aria-label={name} onCancel={() => onClose()}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!href) return;
        const text = label.trim() || href;
        const destination = href.replace(/[\s()<>]/g, (c) => encodeURIComponent(c).replace('(', '%28').replace(')', '%29'));
        onClose(`[${text}](${destination})`, { text, url: destination });
      }}>
        <h2>{name}</h2>
        <input aria-label="URL" placeholder="Paste a URL or choose a page below" value={url} onChange={(e) => {
          setUrl(e.target.value);
          setTarget(null);
          setAnchor('');
          setError('');
        }} />
        <input aria-label="Link text" placeholder="Link text" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input type="search" aria-label="Search pages" placeholder="Search pages by title or path" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="link-results">
          {matches.slice(0, 50).map((page) => (
            <button type="button" key={page.path} aria-pressed={page === target} onClick={() => choose(page)}>
              {summarise(page, site).title} <span className="page-path">{page.path}</span>
            </button>
          ))}
          {!matches.length && <p className="hint">No matching pages.</p>}
          {matches.length > 50 && <p className="hint">Showing the newest 50. Refine your search for more.</p>}
        </div>
        {error && <p role="alert" className="notice bad">{error}</p>}
        {(target || !url) && (
          <select aria-label="Link to heading" value={anchor} onChange={(e) => {
            setAnchor(e.target.value);
            if (!selection && !target) setLabel(e.target.value ? e.target.selectedOptions[0].text : '');
          }}>
            <option value="">{target ? 'Top of page' : 'Heading on this page'}</option>
            {(target ? sections : headings).filter((h) => h.anchor).map((h) => <option key={h.from} value={`#${h.anchor}`}>{h.title}</option>)}
          </select>
        )}
        <div className="row">
          <button className="button primary" disabled={!href}>{name}</button>
          <button type="button" className="button" onClick={() => onClose()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
