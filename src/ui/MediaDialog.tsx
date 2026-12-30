import { Upload as UploadIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type Box, type ImageSize, middlePart, sizeOfPart, sizeText } from '../core/imageRules';
import { pageOf } from '../core/list';
import { basename } from '../core/paths';
import { CropArea, type Size } from './CropArea';
import { ACCEPT, ACCEPT_IMAGES, hasToBeCut } from './images';
import { Pager } from './Pager';
import { Thumb } from './Thumb';

interface Props {
  images: Array<{ path: string; url: string }>;
  /** Also videos, sound and PDFs. */
  all: boolean;
  /** What an added image is cut and made smaller to. */
  size?: ImageSize;
  folders: string[];
  preferred: string;
  onPick: (path: string) => void;
  onUpload: (file: File, folder: string, part?: Box) => Promise<void>;
  onClose: () => void;
}

export function MediaDialog({ images, all, size, folders, preferred, onPick, onUpload, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = all ? 'Choose an image or another file' : 'Choose an image';
  const [folder, setFolder] = useState(preferred);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const grid = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [cutting, setCutting] = useState<File | null>(null);

  useEffect(() => ref.current?.showModal(), []);
  const shown = images.filter((i) => i.path.toLowerCase().includes(search.toLowerCase()));
  const { items, ...pager } = pageOf(shown, 60, page);

  const upload = async (file: File) => {
    setError('');
    try {
      if (size && (await hasToBeCut(file, size))) {
        setCutting(file);
      } else {
        await onUpload(file, folder);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (cutting && size) {
    return (
      <dialog ref={ref} className="media crop" onClose={onClose} aria-label="Choose the part to keep">
        <CutStep file={cutting} size={size} onBack={() => setCutting(null)} onUse={(part) => onUpload(cutting, folder, part)} />
      </dialog>
    );
  }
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
                void upload(file);
              }
            }}
          />
        </label>
        <label className="row">to <select value={folder} onChange={(e) => setFolder(e.target.value)}>{folders.map((f) => <option key={f} value={f}>{f || '/'}</option>)}</select></label>
      </div>
      {size && <p className="hint">This field asks for {sizeText(size)}. An image you upload gets that size. One that is already on the site stays as it is.</p>}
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

/** An image with another shape than the field asks for: which part of it to use. */
function CutStep({ file, size, onBack, onUse }: { file: File; size: ImageSize; onBack: () => void; onUse: (part: Box) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [whole, setWhole] = useState<Size | null>(null);
  const [part, setPart] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  const out = whole && sizeOfPart(part, size);
  const use = async () => {
    setBusy(true);
    setError('');
    try {
      await onUse(part);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), void use())}>
      <h2>Choose the part to keep</h2>
      <p className="hint">This field asks for {sizeText(size)}, and “{file.name}” has another shape. Drag the box over the part you want.</p>
      {url && (
        <CropArea
          src={url}
          size={whole}
          box={part}
          shape={size.width! / size.height!}
          onError={() => setError('This image could not be opened.')}
          onSize={(s) => {
            setWhole(s);
            setPart(middlePart(s.w, s.h, size));
          }}
          onBox={setPart}
        />
      )}
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row end">
        <span className="hint grow" role="status">{out && (out.width < size.width! ? `${sizeText(out)}: this part is too small for ${sizeText(size)}, and an image is not made larger.` : sizeText(out))}</span>
        <button type="button" className="button" disabled={busy} onClick={onBack}>Back</button>
        <button className="button primary" disabled={busy || !whole}>{busy ? 'Adding…' : 'Use this part'}</button>
      </div>
    </form>
  );
}
