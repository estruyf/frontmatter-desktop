// What can be done with an image or another media file: the menu on it, looking at it in full, and
// making another version of it. The pictures are made by the window itself, so nothing has to be
// installed for it.

import { ArrowLeft, ArrowRight, Copy, Crop, Eye, FileImage, FolderOpen, Gauge, Pencil, Play, Scaling, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type ImageSize, imageSize, sizeText, USUAL_QUALITY, USUAL_SIZES } from '../core/imageRules';
import { uploadPath } from '../core/media';
import { basename, dirname, extname, isAudio, isImage, isPdf, isVideo } from '../core/paths';
import type { Script, Site } from '../core/types';
import { assetUrl, convertMedia, copyMediaMeta, getUses, openPdf, saveFiles, showInFolder } from './api';
import { Confirm } from './Confirm';
import { canCrop } from './CropDialog';
import { filesIn } from './FolderMenu';
import { checkUpload, makeImage, type Made, toBase64 } from './images';
import { Menu } from './MenuBox';
import { mediaIndex } from './site';
import { MediaIcon } from './Thumb';

export type Work = 'resize' | 'convert' | 'optimize';
/** A GIF can move and an SVG has no pixels, so those stay as they are. */
export const canWork = (path: string, how: Work) => canCrop(path) || (how === 'convert' && extname(path) === 'avif');
export const WORKS = [
  { how: 'resize', label: 'Resize…', icon: Scaling },
  { how: 'convert', label: 'Convert…', icon: FileImage },
  { how: 'optimize', label: 'Optimize…', icon: Gauge },
] as const;

const KINDS = [['webp', 'WebP', 'image/webp'], ['jpg', 'JPEG', 'image/jpeg'], ['png', 'PNG', 'image/png']] as const;
const kindOf = (path: string) => extname(path).replace('jpeg', 'jpg');
const bytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const less = (from: number, to: number) => `${bytes(from)} → ${bytes(to)}${to < from ? `, ${Math.round((1 - to / from) * 100)}% smaller` : ''}`;

export interface MenuProps {
  site: Site;
  path: string;
  /** What to write in a page for it. */
  value: string;
  button: HTMLElement;
  scripts: Script[];
  onClose: () => void;
  onView: () => void;
  onWork: (how: Work) => void;
  onStart: (what: 'rename' | 'crop') => void;
  onRun: (script: Script) => void;
  onDelete: () => void;
  onSaid: (said: string) => void;
}

export function MediaMenu({ site, path, value, button, scripts, onClose, onView, onWork, onStart, onRun, onDelete, onSaid }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const then = (action: () => void) => () => {
    ref.current?.hidePopover();
    onClose();
    action();
  };
  /** Something that can fail: the menu stays to say why. */
  const attempt = (work: () => Promise<unknown>, said = '') => () => {
    setError('');
    work().then(then(() => said && onSaid(said)), (e: Error) => setError(e.message));
  };
  return (
    <Menu box={ref} label={`Actions for ${basename(path)}`} button={button} size={error} icons onClose={onClose}>
      {isPdf(path) ? <button onClick={attempt(() => openPdf(site, path))}><Eye size={16} aria-hidden /> Open</button> : <button onClick={then(onView)}><Eye size={16} aria-hidden /> View</button>}
      <button onClick={attempt(() => navigator.clipboard.writeText(value), 'Copied the path.')}><Copy size={16} aria-hidden /> Copy path</button>
      <button onClick={attempt(() => showInFolder(site, path))}><FolderOpen size={16} aria-hidden /> Show in {filesIn(site.local.platform)}</button>
      {site.canPush && (
        <>
          <hr />
          <button onClick={then(() => onStart('rename'))}><Pencil size={16} aria-hidden /> Rename…</button>
          {canCrop(path) && <button onClick={then(() => onStart('crop'))}><Crop size={16} aria-hidden /> Crop…</button>}
          {WORKS.filter((w) => canWork(path, w.how)).map(({ how, label, icon: Icon }) => <button key={how} onClick={then(() => onWork(how))}><Icon size={16} aria-hidden /> {label}</button>)}
        </>
      )}
      {scripts.length > 0 && <hr />}
      {scripts.map((s, i) => <button key={`${s.title} ${i}`} onClick={then(() => onRun(s))}><Play size={16} aria-hidden /> {s.title}</button>)}
      {site.canPush && (
        <>
          <hr />
          <button className="danger" onClick={then(onDelete)}><Trash2 size={16} aria-hidden /> Delete…</button>
        </>
      )}
      {error && <p className="notice bad" role="alert">{error}</p>}
    </Menu>
  );
}

/** One file as large as the window allows, and the ones next to it with the arrow keys. */
export function Viewer({ site, paths, path, onPath, onClose }: { site: Site; paths: string[]; path: string; onPath: (path: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [size, setSize] = useState('');
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.focus();
  }, []);
  const at = paths.indexOf(path);
  const go = (by: number) => {
    const next = paths[at + by];
    if (at >= 0 && next) {
      setSize('');
      onPath(next);
      // A button that switches off at the last file would take the keys with it.
      ref.current?.focus();
    }
  };
  const url = assetUrl(site, path, mediaIndex(site).get(path) ?? '');
  return (
    <dialog
      ref={ref}
      className="viewer"
      tabIndex={-1}
      aria-label={basename(path)}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        // In a video those go through the video.
        if (by && !(e.target instanceof HTMLMediaElement)) {
          e.preventDefault();
          go(by);
        }
      }}
    >
      <header className="row">
        <strong className="grow">{basename(path)}</strong>
        <span className="hint">{size}</span>
        <button className="button" aria-label="Previous" title="Previous" disabled={at <= 0} onClick={() => go(-1)}><ArrowLeft size={16} aria-hidden /></button>
        <button className="button" aria-label="Next" title="Next" disabled={at < 0 || at >= paths.length - 1} onClick={() => go(1)}><ArrowRight size={16} aria-hidden /></button>
        <button className="button" aria-label="Close" title="Close" onClick={() => ref.current?.close()}><X size={16} aria-hidden /></button>
      </header>
      <div className="viewer-shown" key={path}>
        {isImage(path) ? <img src={url} alt="" onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} /> : isVideo(path) ? <video src={url} controls /> : isAudio(path) ? <audio src={url} controls /> : <MediaIcon path={path} size={60} />}
      </div>
    </dialog>
  );
}

const TITLES = { resize: 'Resize', convert: 'Convert', optimize: 'Optimize' };

interface WorkProps {
  site: Site;
  how: Work;
  paths: string[];
  /** Pages with edits that are not saved. */
  unsaved: string[];
  onClose: () => void;
  /** `path`: where the image is now, when it was about one. */
  onDone: (said: string, path?: string) => Promise<void>;
}

/** Make images smaller, or of another kind. */
export function WorkDialog({ site, how, paths, unsaved, onClose, onDone }: WorkProps) {
  const sizes = site.config.imageSizes ?? USUAL_SIZES;
  const [chosen, setChosen] = useState(sizes.length > 0 ? '0' : 'own');
  const [own, setOwn] = useState({ width: '', height: '' });
  const usable = paths.filter((p) => canWork(p, how));
  const [kind, setKind] = useState<string>(() => (usable.every((p) => kindOf(p) === 'webp') ? 'jpg' : 'webp'));
  const [quality, setQuality] = useState(String(site.config.imageRules?.quality ?? USUAL_QUALITY));
  const [keep, setKeep] = useState(false);
  const [progress, setProgress] = useState('');
  // What is of that kind already has nothing to be done.
  const list = how === 'convert' ? usable.filter((p) => kindOf(p) !== kind) : usable;
  const one = list.length === 1 ? list[0] : '';
  const size: ImageSize | undefined = how === 'resize' ? (chosen === 'own' ? imageSize(own) : sizes[Number(chosen)]) : undefined;
  const good = Math.min(100, Math.max(1, Math.round(Number(quality)) || USUAL_QUALITY));
  const type = how === 'convert' ? KINDS.find(([id]) => id === kind)![2] : undefined;
  const png = how === 'convert' ? kind === 'png' : list.length > 0 && list.every((p) => kindOf(p) === 'png');
  const index = mediaIndex(site);

  const make = async (path: string): Promise<{ before: File; made: Made | null }> => {
    const answer = await fetch(assetUrl(site, path, index.get(path)!));
    if (!answer.ok) {
      throw new Error(`${basename(path)} could not be read.`);
    }
    const before = new File([await answer.blob()], basename(path));
    const made = await makeImage(before, { size, type, quality: good });
    // Written again it can be larger, or lose something for next to nothing.
    const worth = made && (how === 'convert' ? true : how === 'resize' ? made.changed : made.file.size < before.size * 0.98);
    return { before, made: worth ? made : null };
  };
  const latest = useRef(make);
  latest.current = make;

  /** What it becomes, for one image: before anything is saved. */
  const [seen, setSeen] = useState<{ key: string; text: string } | null>(null);
  const key = one && (how !== 'resize' || size) ? [one, size?.width, size?.height, type, good].join() : '';
  useEffect(() => {
    if (!key) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      latest.current(one).then(({ before, made }) => {
        const text = made ? `${made.width} × ${made.height}${made.changed ? `, from ${made.from.width} × ${made.from.height}` : ''}. ${less(before.size, made.file.size)}.`
          : how === 'resize' ? 'It is not larger than that, so it stays as it is.' : how === 'optimize' ? 'It is about as small as it gets, so it stays as it is.' : 'This image can’t be converted, for instance because it moves.';
        if (current) {
          setSeen({ key, text });
        }
      }, (e: Error) => current && setSeen({ key, text: e.message }));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, one, how]);

  const run = async () => {
    if (how === 'resize' && !size) {
      throw new Error('Give a width or a height first.');
    }
    if (list.length === 0) {
      throw new Error('There is nothing to change here.');
    }
    if (how === 'convert' && !keep) {
      const uses = await getUses(site, list.slice(0, 200));
      const busy = [...new Set(Object.values(uses).flat())].filter((p) => unsaved.includes(p));
      if (busy.length > 0) {
        throw new Error(`Save your changes first in: ${busy.join(', ')}.`);
      }
    }
    let [done, before, after, last] = [0, 0, 0, ''];
    const pages = new Set<string>();
    const taken = new Set(index.keys());
    const said = () => `${{ resize: 'Resized', convert: 'Converted', optimize: 'Optimized' }[how]} ${done === 1 ? basename(last) : `${done} images`}: ${less(before, after)}.${pages.size > 0 ? ` Updated in ${pages.size} ${pages.size === 1 ? 'file' : 'files'}.` : ''}`;
    try {
      for (const [i, path] of list.entries()) {
        setProgress(list.length > 1 ? `${i + 1} of ${list.length}` : '');
        const { before: from, made } = await make(path);
        if (!made) {
          continue;
        }
        checkUpload(made.file.name, made.file.size);
        const base64 = await toBase64(made.file);
        let to = path;
        if (keep) {
          const end = how === 'resize' ? `-${made.width}x${made.height}` : how === 'optimize' ? '-small' : '';
          to = uploadPath(dirname(path), made.file.name.replace(/(\.\w+)$/, `${end}$1`), (p) => taken.has(p));
          await saveFiles(site, [{ path: to, baseSha: null, base64 }]);
          await copyMediaMeta(site, path, to);
        } else if (how === 'convert') {
          const moved = await convertMedia(site, path, index.get(path)!, kind, base64);
          to = moved.path;
          moved.changed.forEach((p) => pages.add(p));
        } else {
          await saveFiles(site, [{ path, baseSha: index.get(path)!, base64 }]);
        }
        taken.add(to);
        [done, before, after, last] = [done + 1, before + from.size, after + made.file.size, to];
      }
    } catch (e) {
      if (done === 0) {
        throw e;
      }
      // What was done stays done, and has to be shown that way.
      await onDone(`${said()} Then it stopped: ${(e as Error).message}`);
      return;
    } finally {
      setProgress('');
    }
    if (done === 0) {
      throw new Error(how === 'resize' ? 'Nothing here is larger than that, so nothing was changed.' : how === 'optimize' ? 'These are about as small as they get, so nothing was changed.' : 'This can’t be converted, for instance because it moves.');
    }
    await onDone(`${said()}${done < list.length ? ` The other ${list.length - done} stay as they are.` : ''}`, list.length === 1 ? last : undefined);
  };

  const left = paths.length - list.length;
  const cut = !!size?.width && !!size.height;
  return (
    <Confirm title={`${TITLES[how]} ${paths.length === 1 ? basename(paths[0]) : `${paths.length} files`}`} action={TITLES[how]} onClose={onClose} onConfirm={run}>
      {how === 'resize' && (
        <>
          <label className="field">Size<select value={chosen} onChange={(e) => setChosen(e.target.value)} autoFocus>
            {sizes.map((s, i) => <option key={i} value={i}>{s.title ? `${s.title} (${sizeText(s)})` : sizeText(s)}</option>)}
            <option value="own">Another size</option>
          </select></label>
          {chosen === 'own' && (
            <div className="pair">
              <label className="field">Width, in pixels<input type="number" min={1} value={own.width} onChange={(e) => setOwn({ ...own, width: e.target.value })} /></label>
              <label className="field">Height, in pixels<input type="number" min={1} value={own.height} onChange={(e) => setOwn({ ...own, height: e.target.value })} /></label>
            </div>
          )}
          <p className="hint">{cut ? 'It gets exactly this shape: what does not fit is cut off at the sides. Use Crop to choose the part yourself.' : 'It keeps its shape.'} An image is never made larger.</p>
        </>
      )}
      {how === 'convert' && (
        <label className="field">To<select value={kind} onChange={(e) => setKind(e.target.value)} autoFocus>{KINDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      )}
      {!png && <label className="field">Quality, from 1 to 100<input type="number" min={1} max={100} value={quality} onChange={(e) => setQuality(e.target.value)} /></label>}
      {how === 'convert' && kind === 'jpg' && <p className="hint">JPEG has no see-through parts: those become white.</p>}
      {how === 'optimize' && png && <p className="hint">PNG keeps every pixel, so there is little to win. Convert it to WebP to make it a lot smaller.</p>}
      {left > 0 && <p className="hint">{left === paths.length ? 'None of these can be changed' : `${left} ${left === 1 ? 'stays' : 'stay'} as ${left === 1 ? 'it is' : 'they are'}`}: {how === 'convert' ? 'already of that kind, or no picture that can be converted' : 'only PNG, JPEG and WebP images can be made smaller'}.</p>}
      <label className="row"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep the original, and save this as a new image</label>
      {!keep && <p className="hint">{how === 'convert' ? 'The original is removed, and pages and data files that show it point at the new one. Other sites that link to it, and the design of your site, keep the old name.' : 'Every page that shows it shows the new version.'} An original that you never published can’t be brought back.</p>}
      <p className="hint" role="status">{progress || (key ? (seen?.key === key ? seen.text : 'Looking at what it becomes…') : '')}</p>
    </Confirm>
  );
}
