import { Upload as UploadIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { pageOf } from '../core/list';
import { basename } from '../core/paths';
import { ACCEPT, ACCEPT_IMAGES } from './images';
import { Pager } from './Pager';
import { Thumb } from './Thumb';

interface Props {
  images: Array<{ path: string; url: string }>;
  /** Also videos, sound and PDFs. */
  all: boolean;
  folders: string[];
  preferred: string;
  onPick: (path: string) => void;
  onUpload: (file: File, folder: string) => Promise<void>;
  onClose: () => void;
}

export function MediaDialog({ images, all, folders, preferred, onPick, onUpload, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = all ? 'Choose an image or another file' : 'Choose an image';
  const [folder, setFolder] = useState(preferred);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const grid = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => ref.current?.showModal(), []);
  const shown = images.filter((i) => i.path.toLowerCase().includes(search.toLowerCase()));
  const { items, ...pager } = pageOf(shown, 60, page);

  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label={title}>
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button className="ghost" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
      </div>
      <div className="upload">
        <label className="button primary">
          <UploadIcon size={16} /> Upload
          <input
            type="file"
            accept={all ? ACCEPT : ACCEPT_IMAGES}
            className="visually-hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onUpload(file, folder).catch((x: Error) => setError(x.message));
              }
            }}
          />
        </label>
        <label className="row">to <select value={folder} onChange={(e) => setFolder(e.target.value)}>{folders.map((f) => <option key={f} value={f}>{f || '/'}</option>)}</select></label>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <input type="search" aria-label={all ? 'Search files' : 'Search images'} placeholder={all ? 'Search files' : 'Search images'} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      <div className="grid" ref={grid}>
        {items.map((i) => (
          <button key={i.path} title={i.path} onClick={() => onPick(i.path)}>
            <Thumb path={i.path} url={i.url} />
            <span>{basename(i.path)}</span>
          </button>
        ))}
      </div>
      <Pager of={pager} onPage={(n) => (setPage(n), grid.current?.scrollIntoView())} />
      {shown.length === 0 && <p className="hint">{images.length ? 'Nothing matches.' : all ? 'This site has no media yet.' : 'This site has no images yet.'}</p>}
    </dialog>
  );
}
