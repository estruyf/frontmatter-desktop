import { CheckSquare, Copy, Folder, FolderPlus, Play, Puzzle, Trash2, Upload as UploadIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CONTENT_TYPE } from '../core/config';
import { holdsMedia, imageValue, listFolder, mediaTop, newFolder, uploadPath } from '../core/media';
import { pageOf } from '../core/list';
import { basename, dirname, isInside, isVideo, join } from '../core/paths';
import type { FileChange, Site } from '../core/types';
import { assetUrl, saveAll, saveFiles } from './api';
import type { PendingRun } from './App';
import type { ListQuery, OnQuery } from './ContentList';
import { Confirm } from './Confirm';
import { ACCEPT, checkUpload, toBase64 } from './images';
import { Pager } from './Pager';
import { foldersKey } from './remember';
import { SelectionBar, useSelection } from './Selection';
import { mediaIndex, type Saved, store, stored } from './site';
import { MediaInsert } from './SnippetsView';
import { Thumb } from './Thumb';

interface Props {
  site: Site;
  onSaved: Saved;
  canRun: boolean;
  onRun: (run: PendingRun) => void;
}

export function MediaView({ site, query, onQuery, onSaved, canRun, onRun }: Props & { query: ListQuery; onQuery: OnQuery }) {
  const { config } = site;
  const { q: search = '' } = query;
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [naming, setNaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [added, setAdded] = useState(() => stored<string[]>(foldersKey(site), []));
  const index = mediaIndex(site);
  const { top, empty } = useMemo(() => {
    const paths = [...index.keys()];
    return { top: mediaTop([...paths, ...added.map((f) => `${f}/`)], config), empty: added.filter((f) => !paths.some((p) => isInside(f, p))) };
  }, [index, added, config]);
  const folder = query.folder || top;
  const words = search.toLowerCase().trim();
  const { folders, shown } = useMemo(() => {
    const paths = [...index.keys()];
    const here = words ? { folders: [], files: paths.filter((p) => isInside(folder, p) && p.toLowerCase().includes(words)) } : listFolder(paths, folder, empty);
    // Names often have a date or a number, so this puts recent images first.
    return { folders: here.folders, shown: here.files.sort((a, b) => b.localeCompare(a, undefined, { numeric: true })) };
  }, [index, folder, words, empty]);
  const { items, ...pager } = pageOf(shown, 60, query.page);
  const selection = useSelection(shown);
  const picked = shown.filter((p) => selection.picked.has(p));
  const fileScripts = canRun ? config.scripts.filter((s) => s.type === 'mediaFile') : [];
  // Above the public folder an image would not be on the site.
  const target = holdsMedia(folder, config) ? folder : config.staticFolder;
  const inTop = (f: string) => f.slice(top ? top.length + 1 : 0);
  const crumbs = [top, ...inTop(folder).split('/').filter(Boolean).map((_, i, all) => join(top, ...all.slice(0, i + 1))!)];
  const openFolder = (f: string) => {
    setStatus('');
    onQuery({ folder: f === top ? '' : f, q: '', page: '' }, true);
  };
  const keepFolders = (list: string[]) => {
    setAdded(list);
    store(foldersKey(site), list);
  };

  const upload = async (files: File[]) => {
    setError('');
    setStatus('Uploading…');
    try {
      const changes: FileChange[] = [];
      for (const file of files) {
        checkUpload(file.name, file.size);
        const path = uploadPath(target, file.name, (p) => index.has(p) || changes.some((c) => c.path === p));
        changes.push({ path, baseSha: null, base64: await toBase64(file) });
      }
      const names = changes.map((c) => basename(c.path));
      await saveAll(site, changes, names.length === 1 ? `Add ${names[0]}` : `Add ${names.length} files`, onSaved);
      setStatus(names.length === 1 ? `Added ${names[0]}.` : `Added ${names.length} files.`);
    } catch (e) {
      setStatus('');
      setError((e as Error).message);
    }
  };

  const folderScripts = config.scripts.filter((s) => s.type === 'mediaFolder');
  return (
    <main className="list">
      <div className="list-head">
        <h1>Media</h1>
        <input type="search" aria-label="Search media" placeholder={folder === top ? 'Search by name or folder' : `Search in ${basename(folder)}`} value={search} onChange={(e) => onQuery({ q: e.target.value, page: '' })} />
        {site.canPush && <button className="button" onClick={() => setNaming(true)}><FolderPlus size={16} /> New folder</button>}
        {site.canPush && (
          <label className="button primary">
            <UploadIcon size={16} /> Upload
            <input
              type="file"
              multiple
              accept={ACCEPT}
              className="visually-hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length > 0) {
                  void upload(files);
                }
              }}
            />
          </label>
        )}
      </div>
      <div className="filters">
        <nav className="crumbs" aria-label="Folder">
          {crumbs.map((f, i) => (
            <button key={f} aria-current={f === folder ? 'location' : undefined} onClick={() => openFolder(f)}>{i ? basename(f) : f || 'All folders'}</button>
          ))}
        </nav>
        <span className="hint">{site.canPush && target !== folder && <>Uploads go to {target}.</>}</span>
        <span className="grow" />
        <span role="status" className="saved">{status}</span>
        {shown.length > 0 && (site.canPush || fileScripts.length > 0) && <button className="button" aria-pressed={selection.on} onClick={() => (selection.on ? selection.stop() : selection.start())}><CheckSquare size={16} /> Select</button>}
        {canRun && folderScripts.map((s) => (
          <button key={s.title} className="button" onClick={() => onRun({ script: s, targets: [{ path: target }] })}><Play size={14} /> {s.title}</button>
        ))}
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {folders.length > 0 && pager.page === 1 && (
        <ul className="folders" aria-label="Folders">
          {folders.map((f) => (
            <li key={f.path}>
              <button onClick={() => openFolder(f.path)}><Folder size={18} /> <span className="page-title">{f.name}</span> <span className="muted">{f.count || 'Empty'}</span></button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid large">
        {items.map((path) => (
          <button key={path} title={path} className={selection.picked.has(path) ? 'picked' : undefined} aria-pressed={selection.on ? selection.picked.has(path) : undefined} onClick={(e) => (selection.on ? selection.toggle(path, items, e.shiftKey) : setOpen(path))}>
            {selection.on && <span className="pick" aria-hidden />}
            <Thumb path={path} url={assetUrl(site, path, index.get(path)!)} />
            <span>{basename(path)}</span>
            {words && <span className="page-path">{inTop(dirname(path)) || '/'}</span>}
          </button>
        ))}
      </div>
      <Pager of={pager} onPage={(page) => onQuery({ page: page > 1 ? String(page) : '' }, true)} />
      {shown.length === 0 && folders.length === 0 && (
        words ? <p className="hint">Nothing matches.</p> : (
          <div className="stack">
            <p className="hint">{site.media.length ? 'This folder is empty.' : 'This site has no images or videos yet.'}{empty.includes(folder) && (site.local ? ' It is made with the first file you upload here.' : ' It is saved to GitHub with the first file you upload here, because Git doesn’t keep empty folders.')}</p>
            {empty.includes(folder) && <div><button className="button" onClick={() => (keepFolders(added.filter((f) => f !== folder)), openFolder(crumbs.at(-2) ?? top))}><Trash2 size={14} /> Remove folder</button></div>}
          </div>
        )
      )}
      <SelectionBar selection={selection} all={shown} what={['file', 'files']} scripts={fileScripts} onRun={(script) => onRun({ script, targets: picked.map((path) => ({ path })) })} onDelete={site.canPush ? () => setDeleting(true) : undefined} />
      {deleting && (
        <Confirm
          title={picked.length === 1 ? `Delete ${basename(picked[0])}?` : `Delete ${picked.length} files?`}
          action={site.local ? 'Delete' : `Delete from ${site.branch}`}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const gone = picked.map((path): FileChange => ({ path, baseSha: index.get(path)!, remove: true }));
            await saveAll(site, gone, `Delete ${gone.length === 1 ? basename(gone[0].path) : `${gone.length} files`}`, onSaved);
            selection.stop();
          }}
        >
          <ul className="changed">{picked.slice(0, 8).map((p) => <li key={p}><code>{p}</code></li>)}{picked.length > 8 && <li>and {picked.length - 8} more</li>}</ul>
          <p>Pages that show these will have an empty spot.</p>
        </Confirm>
      )}
      {naming && (
        <FolderDialog
          parent={target}
          existing={[...index.keys(), ...added]}
          onClose={() => setNaming(false)}
          onCreate={(path) => {
            keepFolders([...added.filter((f) => empty.includes(f)), path]);
            openFolder(path);
          }}
        />
      )}
      {open && index.has(open) && <ImageDialog site={site} path={open} onSaved={onSaved} onClose={() => setOpen(null)} canRun={canRun} onRun={onRun} />}
    </main>
  );
}

function FolderDialog({ parent, existing, onCreate, onClose }: { parent: string; existing: string[]; onCreate: (path: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  let path = '';
  let problem = '';
  if (name.trim()) {
    try {
      path = newFolder(parent, name, existing);
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  return (
    <Confirm
      title="New folder"
      action="Create"
      onClose={onClose}
      onConfirm={async () => {
        if (!path) {
          throw new Error(problem ? 'Choose another name.' : 'Give the folder a name.');
        }
        onCreate(path);
      }}
    >
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
      {problem ? <p className="hint bad" role="alert">{problem}</p> : <p className="page-path">{path || (parent ? `${parent}/` : '/')}</p>}
    </Confirm>
  );
}

function ImageDialog({ site, path, onSaved, onClose, canRun, onRun }: Props & { path: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [size, setSize] = useState('');
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [asSnippet, setAsSnippet] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  const sha = mediaIndex(site).get(path)!;
  const value = imageValue(path, '', DEFAULT_CONTENT_TYPE, { ...site.config, staticRelative: false });
  const meta = site.media.find((m) => m.path === path)?.meta;
  const snippets = site.config.snippets.filter((s) => s.isMediaSnippet);
  const scripts = canRun ? site.config.scripts.filter((s) => s.type === 'mediaFile') : [];
  return (
    <>
      <dialog ref={ref} className="media image" onClose={() => !deleting && onClose()} aria-label={basename(path)}>
        {isVideo(path) ? (
          <video src={assetUrl(site, path, sha)} controls />
        ) : (
          <img src={assetUrl(site, path, sha)} alt="" onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
        )}
        <div>
          <h2>{basename(path)}</h2>
          <p className="page-path">{path}</p>
          <p className="hint">{[size, meta?.caption || meta?.alt || meta?.title].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row wrap">
          <button className="button" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}><Copy size={14} /> {copied ? 'Copied' : 'Copy path'}</button>
          {snippets.length > 0 && <button className="button" onClick={() => setAsSnippet(true)}><Puzzle size={14} /> Copy as snippet</button>}
          {scripts.map((s) => (
            <button key={s.title} className="button" onClick={() => (ref.current?.close(), onRun({ script: s, targets: [{ path }] }))}><Play size={14} /> {s.title}</button>
          ))}
          <span className="grow" />
          {site.canPush && <button className="button" onClick={() => setDeleting(true)}><Trash2 size={14} /> Delete</button>}
          <button className="button" onClick={() => ref.current?.close()}>Close</button>
        </div>
      </dialog>
      {asSnippet && (
        <MediaInsert picked={{ path, value, url: assetUrl(site, path, sha), meta }} snippets={snippets} config={site.config} action="Copy" onUse={(text) => void navigator.clipboard.writeText(text)} onClose={() => setAsSnippet(false)} />
      )}
      {deleting && (
        <Confirm
          title={`Delete ${basename(path)}?`}
          action={site.local ? 'Delete' : `Delete from ${site.branch}`}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const files: FileChange[] = [{ path, baseSha: sha, remove: true }];
            await saveFiles(site, files, `Delete ${basename(path)}`);
            onClose();
            onSaved(files);
          }}
        >
          <p>Pages that show this image will have an empty spot. {site.local ? 'The file is removed from the folder. One you never published can’t be brought back.' : 'The file stays in the history of the repository.'}</p>
        </Confirm>
      )}
    </>
  );
}
