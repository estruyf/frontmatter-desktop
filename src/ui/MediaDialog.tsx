import { Upload as UploadIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { basename } from '../core/paths';

interface Props {
  images: Array<{ path: string; url: string }>;
  folders: string[];
  preferred: string;
  onPick: (path: string) => void;
  onUpload: (file: File, folder: string) => Promise<void>;
  onClose: () => void;
}

export function MediaDialog({ images, folders, preferred, onPick, onUpload, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [folder, setFolder] = useState(preferred);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(60);
  const [error, setError] = useState('');

  useEffect(() => ref.current?.showModal(), []);
  const shown = images.filter((i) => i.path.toLowerCase().includes(search.toLowerCase()));

  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label="Choose an image">
      <div className="row">
        <h2 className="grow">Choose an image</h2>
        <button className="ghost" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
      </div>
      <div className="upload">
        <label className="button primary">
          <UploadIcon size={16} /> Upload an image
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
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
      <input type="search" aria-label="Search images" placeholder="Search images" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(60); }} />
      <div className="grid">
        {shown.slice(0, limit).map((i) => (
          <button key={i.path} title={i.path} onClick={() => onPick(i.path)}>
            <img src={i.url} alt="" loading="lazy" />
            <span>{basename(i.path)}</span>
          </button>
        ))}
      </div>
      {shown.length > limit && <button className="button" onClick={() => setLimit((n) => n + 60)}>Show more ({shown.length - limit})</button>}
      {shown.length === 0 && <p className="hint">{images.length ? 'No image matches.' : 'This site has no images yet.'}</p>}
    </dialog>
  );
}
