// Every file of the site, in its folders, to look something up: what is in it, and its path to
// copy. Files are only read here. What can be changed has a screen of its own.

import { ChevronRight, Copy, ExternalLink, File, Folder, FolderOpen, MoreHorizontal, SquarePen } from 'lucide-react';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { basename, isAudio, isImage, isMedia, isPdf, isVideo } from '../core/paths';
import { findFiles, foldersOf, rowsOf, treeOf, type TreeRow } from '../core/tree';
import type { FileContent, Site, SiteFile } from '../core/types';
import { assetUrl, getFile, getFiles, openPdf, showInFolder } from './api';
import { FileText } from './FileText';
import { filesIn } from './FolderMenu';
import { Menu } from './MenuBox';
import { filesKey } from './remember';
import { store, stored } from './site';

const MOST = 300;
const sizeOf = (n: number) => (n < 1000 ? `${n} ${n === 1 ? 'byte' : 'bytes'}` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(1)} MB`);
/** Another one after every change to the file. */
const versionOf = (f: SiteFile) => `${f.mtime}-${f.size}`;
/** As the rest of this computer knows it. */
const fullPath = (site: Site, path: string) => {
  const windows = site.local.platform === 'windows';
  return [site.local.folder.replace(/[\\/]+$/, ''), windows ? path.replaceAll('/', '\\') : path].join(windows ? '\\' : '/');
};

interface Props {
  site: Site;
  nonce: string;
  /** The file that is open. */
  path?: string;
  onPath: (path: string) => void;
  /** It can be opened to write in. */
  isPage: (path: string) => boolean;
  onOpenPage: (path: string) => void;
}

export function FilesView({ site, nonce, path, onPath, isPage, onOpenPage }: Props) {
  const [files, setFiles] = useState<SiteFile[] | null>(null);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState('');
  const [open, setOpen] = useState(() => new Set([...stored<string[]>(filesKey(site), []), ...(path ? foldersOf(path) : [])]));
  /** The row that has the focus when someone comes to the list with Tab. */
  const [at, setAt] = useState(path ?? '');
  const [menu, setMenu] = useState<{ row: TreeRow; button: HTMLElement } | null>(null);
  /** The menu was open when its button was pressed, which closes it. */
  const closes = useRef(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let current = true;
    const look = () => void getFiles(site).then((f) => current && (setFiles(f), setError('')), (e: Error) => current && setError(e.message));
    look();
    // Another program can have changed them.
    addEventListener('focus', look);
    return () => {
      current = false;
      removeEventListener('focus', look);
    };
  }, [site]);
  useEffect(() => {
    if (said) {
      const timer = setTimeout(() => setSaid(''), 4000);
      return () => clearTimeout(timer);
    }
  }, [said]);

  const change = (next: Set<string>) => {
    setOpen(next);
    store(filesKey(site), [...next]);
  };
  // Opened from elsewhere, such as by going back: the tree shows where it is.
  useEffect(() => {
    if (path) {
      setAt(path);
      setOpen((now) => (foldersOf(path).every((f) => now.has(f)) ? now : new Set([...now, ...foldersOf(path)])));
    }
  }, [path]);
  const shown = files?.find((f) => f.path === path);
  const ready = !!files;
  useEffect(() => {
    if (ready) {
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [ready, path]);

  const paths = useMemo(() => (files ?? []).map((f) => f.path), [files]);
  const tree = useMemo(() => treeOf(paths), [paths]);
  const words = typed.trim();
  const found = useMemo(() => (words ? findFiles(paths, words) : []), [paths, words]);
  const rows = useMemo(() => (words ? found.slice(0, MOST).map((p): TreeRow => ({ path: p, name: basename(p), folder: false, level: 1 })) : rowsOf(tree, open)), [words, found, tree, open]);
  const entry = rows.some((r) => r.path === at) ? at : rows[0]?.path;

  const toggle = (folder: string) => {
    const next = new Set(open);
    if (!next.delete(folder)) {
      next.add(folder);
    }
    change(next);
  };
  const choose = (row: TreeRow) => {
    setAt(row.path);
    if (row.folder) {
      toggle(row.path);
    } else if (row.path !== path) {
      change(new Set([...open, ...foldersOf(row.path)]));
      onPath(row.path);
    }
  };
  const focus = (row: TreeRow | undefined) => {
    if (row) {
      setAt(row.path);
      (list.current?.children[rows.indexOf(row)] as HTMLElement | undefined)?.focus();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLLIElement>, row: TreeRow, i: number) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }
    const isOpen = row.folder && open.has(row.path);
    const does: Record<string, () => void> = {
      ArrowDown: () => focus(rows[i + 1]),
      ArrowUp: () => focus(rows[i - 1]),
      Home: () => focus(rows[0]),
      End: () => focus(rows.at(-1)),
      ArrowRight: () => (row.folder && !isOpen ? toggle(row.path) : isOpen && focus(rows[i + 1])),
      ArrowLeft: () => (isOpen ? toggle(row.path) : focus(rows.find((r) => r.path === foldersOf(row.path).at(-1)))),
      Enter: () => choose(row),
      ' ': () => choose(row),
    };
    if (does[e.key]) {
      e.preventDefault();
      does[e.key]();
    }
  };

  return (
    <main className="list wide files">
      <div className="list-head">
        <h1>Files</h1>
        <span role="status" className="saved">{said}</span>
        <input type="search" aria-label="Find a file" placeholder="Find a file" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!files ? !error && <p className="hint" role="status">Looking at your files…</p> : (
        <div className="files-body">
          <div className="files-side">
            <ul ref={list} role="tree" aria-label="Files of this site">
              {rows.map((row, i) => (
                <li
                  key={row.path} role="treeitem" title={row.path} tabIndex={row.path === entry ? 0 : -1} style={{ paddingLeft: 6 + (row.level - 1) * 15 }}
                  aria-label={row.name} aria-level={row.level} aria-selected={row.path === path} aria-expanded={row.folder ? open.has(row.path) : undefined}
                  onClick={() => choose(row)}
                  onKeyDown={(e) => onKey(e, row, i)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ row, button: e.currentTarget.querySelector('button')! });
                  }}
                >
                  {row.folder ? <ChevronRight size={14} aria-hidden className="files-arrow" /> : <span className="files-arrow" />}
                  {!row.folder ? <File size={15} aria-hidden /> : open.has(row.path) ? <FolderOpen size={15} aria-hidden /> : <Folder size={15} aria-hidden />}
                  <span className="grow">{row.name}{words && row.path !== row.name && <span className="page-path">{foldersOf(row.path).at(-1)}</span>}</span>
                  <button
                    className="files-more" tabIndex={row.path === entry ? 0 : -1} aria-label={`Actions for ${row.name}`} title="Actions" aria-haspopup="true" aria-expanded={menu?.row.path === row.path}
                    onPointerDown={() => (closes.current = menu?.row.path === row.path)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenu(closes.current ? null : { row, button: e.currentTarget });
                      closes.current = false;
                    }}
                  ><MoreHorizontal size={15} aria-hidden /></button>
                </li>
              ))}
            </ul>
            {rows.length === 0 && <p className="hint">{words ? 'Nothing matches.' : 'This folder is empty.'}</p>}
            {found.length > MOST && <p className="hint">The first {MOST} of {found.length.toLocaleString()}. Type more to find the one you need.</p>}
            <p className="hint">Packages, and what Git ignores, are not listed.</p>
          </div>
          {!path ? <p className="hint files-none">Choose a file to see what is in it.</p>
            : !shown ? <p className="hint files-none" role="status">“{path}” is not in the folder of this site.</p>
            : <FileShown key={path} site={site} file={shown} nonce={nonce} onSaid={setSaid} onOpenPage={isPage(path) ? () => onOpenPage(path) : undefined} />}
        </div>
      )}
      {menu && <FileMenu key={menu.row.path} site={site} row={menu.row} button={menu.button} onClose={closeMenu} onSaid={setSaid} onOpenPage={isPage(menu.row.path) ? () => onOpenPage(menu.row.path) : undefined} />}
    </main>
  );
}

function FileMenu({ site, row, button, onClose, onSaid, onOpenPage }: { site: Site; row: TreeRow; button: HTMLElement; onClose: () => void; onSaid: (said: string) => void; onOpenPage?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const close = () => {
    ref.current?.hidePopover();
    onClose();
  };
  /** The menu stays to say what went wrong. */
  const attempt = (work: () => Promise<unknown>, said = '') => () => {
    setError('');
    work().then(() => (close(), said && onSaid(said)), (e: Error) => setError(e.message));
  };
  return (
    <Menu box={ref} label={`Actions for ${row.name}`} button={button} size={error} icons onClose={onClose}>
      {onOpenPage && <button onClick={() => (close(), onOpenPage())}><SquarePen size={16} aria-hidden /> Open to write</button>}
      <button onClick={attempt(() => navigator.clipboard.writeText(row.path), 'Copied the path.')}><Copy size={16} aria-hidden /> Copy path</button>
      <button onClick={attempt(() => navigator.clipboard.writeText(fullPath(site, row.path)), 'Copied the full path.')}><Copy size={16} aria-hidden /> Copy full path</button>
      <button onClick={attempt(() => navigator.clipboard.writeText(row.name), 'Copied the name.')}><Copy size={16} aria-hidden /> Copy name</button>
      <button onClick={attempt(() => showInFolder(site, row.path))}><FolderOpen size={16} aria-hidden /> Show in {filesIn(site.local.platform)}</button>
      {error && <p className="notice bad" role="alert">{error}</p>}
    </Menu>
  );
}

/** One file: what is in it, and what to do with it. */
function FileShown({ site, file, nonce, onSaid, onOpenPage }: { site: Site; file: SiteFile; nonce: string; onSaid: (said: string) => void; onOpenPage?: () => void }) {
  const { path } = file;
  const version = versionOf(file);
  const media = isMedia(path);
  const [content, setContent] = useState<FileContent | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(site);
  latest.current = site;
  useEffect(() => {
    if (media) {
      return;
    }
    let current = true;
    getFile(latest.current, path).then((c) => current && (setContent(c), setError('')), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [media, path, version]);
  const copy = (text: string, said: string) => void navigator.clipboard.writeText(text).then(() => onSaid(said), (e: Error) => setError(e.message));
  const attempt = (work: Promise<unknown>) => void work.then(() => setError(''), (e: Error) => setError(e.message));
  const url = assetUrl(site, path, version);
  return (
    <section className="sheet files-shown" aria-label={basename(path)}>
      <header>
        <div className="grow">
          <h2>{basename(path)}</h2>
          <p><span className="page-path">{path}</span> <span className="hint">{sizeOf(file.size)}</span></p>
        </div>
        <div className="row">
          {onOpenPage && <button className="button" onClick={onOpenPage}><SquarePen size={15} aria-hidden /> Open to write</button>}
          <button className="button" onClick={() => copy(path, 'Copied the path.')}><Copy size={15} aria-hidden /> Copy path</button>
          <button className="button" title={fullPath(site, path)} onClick={() => copy(fullPath(site, path), 'Copied the full path.')}>Copy full path</button>
          {content?.kind === 'text' && <button className="button" onClick={() => copy(content.text, 'Copied the text.')}>Copy text</button>}
          <button className="button" aria-label={`Show in ${filesIn(site.local.platform)}`} title={`Show in ${filesIn(site.local.platform)}`} onClick={() => attempt(showInFolder(site, path))}><FolderOpen size={16} aria-hidden /></button>
        </div>
      </header>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {isImage(path) ? <div className="files-media"><img src={url} alt={basename(path)} /></div>
        : isVideo(path) ? <div className="files-media"><video src={url} controls /></div>
        : isAudio(path) ? <div className="files-media"><audio src={url} controls /></div>
        : isPdf(path) ? <div className="files-media"><button className="button" onClick={() => attempt(openPdf(site, path))}><ExternalLink size={15} aria-hidden /> Open the PDF</button></div>
        : !content ? !error && <p className="hint files-say" role="status">Opening…</p>
        : content.kind === 'text' ? (content.text ? <FileText path={path} text={content.text} nonce={nonce} /> : <p className="hint files-say">This file is empty.</p>)
        : <p className="hint files-say">{content.kind === 'large' ? 'This file is too large to show here.' : 'This is not a text, so it can’t be shown here.'}</p>}
    </section>
  );
}
