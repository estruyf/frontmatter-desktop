import { Copy, Play, Puzzle, Trash2, Upload as UploadIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_CONTENT_TYPE } from '../core/config';
import { imageValue, mediaFolders, uploadPath } from '../core/media';
import { basename, dirname, isInside, isVideo } from '../core/paths';
import type { FileChange, Site } from '../core/types';
import { assetUrl, saveFiles } from './api';
import type { PendingRun } from './App';
import { Confirm } from './Confirm';
import { ACCEPT, checkUpload, toBase64 } from './images';
import { mediaIndex, type Saved } from './site';
import { MediaInsert } from './SnippetsView';
import { Thumb } from './Thumb';

interface Props {
  site: Site;
  onSaved: Saved;
  canRun: boolean;
  onRun: (run: PendingRun) => void;
}

export function MediaView({ site, onSaved, canRun, onRun }: Props) {
  const { config } = site;
  const [folder, setFolder] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(60);
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const index = mediaIndex(site);
  const { folders, preferred } = mediaFolders([...index.keys()], '', DEFAULT_CONTENT_TYPE, config);
  const all = [...new Set([...folders, ...site.media.map((m) => dirname(m.path))])].sort((a, b) => a.localeCompare(b));
  const words = search.toLowerCase().trim();
  const shown = site.media
    .filter((m) => folder === null || dirname(m.path) === folder || isInside(folder, m.path))
    .filter((m) => m.path.toLowerCase().includes(words))
    // Upload folders are usually named after the date, so this puts recent images first.
    .sort((a, b) => b.path.localeCompare(a.path, undefined, { numeric: true }));
  const label = (f: string) => (isInside(config.staticFolder, f) && config.staticFolder ? f.slice(config.staticFolder.length + 1) : f) || '/';
  const target = folder ?? preferred;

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
      const result = await saveFiles(site, changes, names.length === 1 ? `Add ${names[0]}` : `Add ${names.length} files`);
      onSaved(changes, result.shas);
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
        <input type="search" aria-label="Search media" placeholder="Search by name or folder" value={search} onChange={(e) => (setSearch(e.target.value), setLimit(60))} />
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
        <select aria-label="Folder" value={folder ?? '*'} onChange={(e) => (setFolder(e.target.value === '*' ? null : e.target.value), setLimit(60))}>
          <option value="*">All folders</option>
          {all.map((f) => <option key={f} value={f}>{label(f)}</option>)}
        </select>
        <span className="hint">{site.canPush && <>Uploads go to {label(target)}.</>}</span>
        <span className="grow" />
        <span role="status" className="saved">{status}</span>
        {canRun && folderScripts.map((s) => (
          <button key={s.title} className="button" onClick={() => onRun({ script: s, targets: [{ path: target }] })}><Play size={14} /> {s.title}</button>
        ))}
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="grid large">
        {shown.slice(0, limit).map((m) => (
          <button key={m.path} title={m.path} onClick={() => setOpen(m.path)}>
            <Thumb path={m.path} url={assetUrl(site, m.path, m.sha)} />
            <span>{basename(m.path)}</span>
          </button>
        ))}
      </div>
      {shown.length > limit && <button className="button" onClick={() => setLimit((n) => n + 60)}>Show more ({shown.length - limit})</button>}
      {shown.length === 0 && <p className="hint">{site.media.length ? 'Nothing matches.' : 'This site has no images or videos yet.'}</p>}
      {open && index.has(open) && <ImageDialog site={site} path={open} onSaved={onSaved} onClose={() => setOpen(null)} canRun={canRun} onRun={onRun} />}
    </main>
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
          action={`Delete from ${site.branch}`}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const files: FileChange[] = [{ path, baseSha: sha, remove: true }];
            await saveFiles(site, files, `Delete ${basename(path)}`);
            onClose();
            onSaved(files);
          }}
        >
          <p>Pages that show this image will have an empty spot. The file stays in the history of the repository.</p>
        </Confirm>
      )}
    </>
  );
}
