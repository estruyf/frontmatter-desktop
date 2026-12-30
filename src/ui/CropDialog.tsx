import { useEffect, useRef, useState } from 'react';
import { type Box, fitBox, LEAST } from '../core/imageRules';
import { uploadPath } from '../core/media';
import { basename, dirname, extname } from '../core/paths';
import type { FileChange, Site } from '../core/types';
import { assetUrl, saveFiles } from './api';
import { CropArea } from './CropArea';
import { checkUpload } from './images';
import { mediaIndex, type Saved } from './site';

/** The kinds a browser can write again without changing what they are. */
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const canCrop = (path: string) => extname(path) in TYPES;

const SHAPES = [['Any shape', 0], ['Wide (16:9)', 16 / 9], ['For sharing (1200 × 630)', 1200 / 630], ['Photo (4:3)', 4 / 3], ['Square', 1]] as const;

/** Cut a picture, and make it smaller. */
export function CropDialog({ site, path, onSaved, onClose }: { site: Site; path: string; onSaved: Saved; onClose: (saved?: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const [shape, setShape] = useState(0);
  const [widest, setWidest] = useState('');
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  const index = mediaIndex(site);

  const fit = (b: Box, s = shape) => setBox(fitBox(b, size!.w, size!.h, s));

  const limit = Math.round(Number(widest)) || 0;
  const out = limit > 0 && limit < box.w ? { w: limit, h: Math.max(1, Math.round((box.h * limit) / box.w)) } : { w: box.w, h: box.h };
  const same = !!size && box.w === size.w && box.h === size.h && out.w === box.w;

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [out.w, out.h];
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(picture.current!, box.x, box.y, box.w, box.h, 0, 0, out.w, out.h);
      const type = TYPES[extname(path)];
      const base64 = canvas.toDataURL(type, 0.9);
      if (!base64.startsWith(`data:${type};`)) {
        throw new Error('This kind of image can’t be saved here.');
      }
      const data = base64.slice(base64.indexOf(',') + 1);
      checkUpload(basename(path), data.length * 0.75);
      const to = copy ? uploadPath(dirname(path), basename(path).replace(/(\.\w+)$/, '-cropped$1'), (p) => index.has(p)) : path;
      const files: FileChange[] = [{ path: to, baseSha: copy ? null : index.get(path)!, base64: data }];
      const { shas } = await saveFiles(site, files, copy ? `Add ${basename(to)}` : `Crop ${basename(path)}`);
      onSaved(files, shas);
      onClose(to);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <dialog ref={ref} className="media crop" onClose={() => onClose()} aria-label={`Crop ${basename(path)}`}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), void save())}>
        <h2>Crop {basename(path)}</h2>
        <CropArea
          src={assetUrl(site, path, index.get(path)!)}
          picture={picture}
          size={size}
          box={box}
          shape={shape}
          onError={() => setError('This image could not be opened.')}
          onSize={({ w, h }) => {
            setSize({ w, h });
            setBox({ x: 0, y: 0, w, h });
          }}
          onBox={setBox}
        />
        <div className="pair">
          <label className="field">
            Shape
            <select value={shape} onChange={(e) => {
              const next = Number(e.target.value);
              setShape(next);
              if (size) {
                // As large as fits, around the middle of what was chosen.
                const w = next ? Math.min(size.w, size.h * next) : box.w;
                const h = next ? w / next : box.h;
                fit({ x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }, next);
              }
            }}>
              {SHAPES.map(([name, value]) => <option key={name} value={value}>{name}</option>)}
            </select>
          </label>
          <label className="field">Not wider than, in pixels<input type="number" min={LEAST} placeholder="As it is" value={widest} onChange={(e) => setWidest(e.target.value)} /></label>
        </div>
        <label className="row"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /> Keep the original, and save this as a new image</label>
        {!copy && <p className="hint">Without a copy, every page that shows this image shows the new version.</p>}
        {error && <p className="notice bad" role="alert">{error}</p>}
        <div className="row end">
          <span className="hint grow" role="status">{size && `${out.w} × ${out.h}, from ${size.w} × ${size.h}`}</span>
          <button type="button" className="button" disabled={busy} onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy || !size || same}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </dialog>
  );
}
