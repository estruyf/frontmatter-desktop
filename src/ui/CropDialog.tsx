import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { uploadPath } from '../core/media';
import { basename, dirname, extname } from '../core/paths';
import type { FileChange, Site } from '../core/types';
import { assetUrl, saveFiles } from './api';
import { checkUpload } from './images';
import { mediaIndex, type Saved } from './site';

/** The kinds a browser can write again without changing what they are. */
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const canCrop = (path: string) => extname(path) in TYPES;

const SHAPES = [['Any shape', 0], ['Wide (16:9)', 16 / 9], ['For sharing (1200 × 630)', 1200 / 630], ['Photo (4:3)', 4 / 3], ['Square', 1]] as const;
interface Box { x: number; y: number; w: number; h: number }
const LEAST = 16;

/** Keep a box in the picture, and in its shape. */
export function fitBox(box: Box, width: number, height: number, shape: number): Box {
  let w = Math.min(width, Math.max(LEAST, box.w));
  let h = shape ? w / shape : Math.min(height, Math.max(LEAST, box.h));
  if (h > height) {
    h = height;
    w = shape ? h * shape : w;
  }
  const [x, y] = [Math.min(width - w, Math.max(0, box.x)), Math.min(height - h, Math.max(0, box.y))];
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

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
  const drag = useRef<{ how: 'move' | 'size'; x: number; y: number; from: Box } | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  const index = mediaIndex(site);

  const place = (e: PointerEvent) => {
    const r = picture.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * size!.w, y: ((e.clientY - r.top) / r.height) * size!.h };
  };
  const fit = (b: Box, s = shape) => setBox(fitBox(b, size!.w, size!.h, s));
  const start = (how: 'move' | 'size') => (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { how, ...place(e), from: box };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) {
      return;
    }
    const at = place(e);
    const [dx, dy] = [at.x - d.x, at.y - d.y];
    fit(d.how === 'move' ? { ...d.from, x: d.from.x + dx, y: d.from.y + dy } : { ...d.from, w: Math.min(size!.w - d.from.x, d.from.w + dx), h: Math.min(size!.h - d.from.y, d.from.h + dy) });
  };
  const stop = () => (drag.current = null);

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
  const percent = (n: number, of: number) => `${(n / of) * 100}%`;
  return (
    <dialog ref={ref} className="media crop" onClose={() => onClose()} aria-label={`Crop ${basename(path)}`}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), void save())}>
        <h2>Crop {basename(path)}</h2>
        <div className="crop-area">
          <div onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}>
            <img
              ref={picture}
              src={assetUrl(site, path, index.get(path)!)}
              alt=""
              draggable={false}
              onError={() => setError('This image could not be opened.')}
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                setSize({ w, h });
                setBox({ x: 0, y: 0, w, h });
              }}
            />
            {size && (
              <div
                className="crop-box"
                role="group"
                tabIndex={0}
                aria-label="The part to keep. Move it with the arrow keys, and change its size with Shift and the arrow keys."
                style={{ left: percent(box.x, size.w), top: percent(box.y, size.h), width: percent(box.w, size.w), height: percent(box.h, size.h) }}
                onPointerDown={start('move')}
                onKeyDown={(e) => {
                  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
                  if (by) {
                    e.preventDefault();
                    const step = Math.max(1, Math.round(size.w / 100));
                    const [dx, dy] = by.map((n) => n * step);
                    // With a shape, the height follows the width.
                    fit(e.shiftKey ? { ...box, w: box.w + (shape ? dx || dy : dx), h: box.h + dy } : { ...box, x: box.x + dx, y: box.y + dy });
                  }
                }}
              >
                <span className="crop-handle" onPointerDown={start('size')} />
              </div>
            )}
          </div>
        </div>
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
