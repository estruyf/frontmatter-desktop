// Choosing an image or another file for a page: the Media screen in a window of its own, with the same
// folders, details and scripts.

import { X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { type ImageSize, sizeText } from '../core/imageRules';
import type { MediaMeta, Site } from '../core/types';
import type { PendingRun } from './App';
import type { ListQuery } from './ContentList';
import { MediaView } from './MediaView';
import { pickKey } from './remember';
import { type Saved, store, stored } from './site';

/** What the window needs from the app around it, wherever it is opened. */
export interface MediaTools {
  canRun: boolean;
  onRun: (run: PendingRun) => void;
  /** Pages with edits that are not saved. */
  unsaved: string[];
  /** Read the folder again, after files in it were changed. */
  onReload: () => Promise<void>;
}
export const MediaToolsContext = createContext<MediaTools | null>(null);

interface Props {
  site: Site;
  /** Also videos, sound and PDFs. */
  all: boolean;
  /** What an added image is cut and made smaller to. */
  size?: ImageSize;
  /** The folder of the page, when its images belong next to it. */
  home?: string;
  /** Files that are not saved yet, so their names can't be used. */
  taken?: (path: string) => boolean;
  onSaved: Saved;
  onPick: (path: string, meta?: MediaMeta) => void;
  onClose: () => void;
}

export function MediaDialog({ site, all, size, home, taken, onSaved, onPick, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const tools = useContext(MediaToolsContext)!;
  const title = all ? 'Choose an image or another file' : 'Choose an image';
  /** Asks first when there are details that are not saved. */
  const mayLeave = useRef(() => true);
  const [query, setQuery] = useState<ListQuery>(() => {
    const last = stored(pickKey(site), '');
    return { folder: home ?? (site.media.some((m) => m.path.startsWith(`${last}/`)) ? last : '') };
  });
  useEffect(() => ref.current?.showModal(), []);
  const body = useRef<HTMLDivElement>(null);
  return (
    <dialog
      ref={ref} className="media choose" aria-label={title}
      onCancel={(e) => e.target === e.currentTarget && !mayLeave.current() && e.preventDefault()}
      onClose={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="row">
        <h2 className="grow">{title}</h2>
        <button type="button" className="ghost" aria-label="Close" onClick={() => mayLeave.current() && ref.current?.close()}><X size={18} /></button>
      </div>
      <p className="hint">{size ? `This field asks for ${sizeText(size)}. An image you upload gets that size. One that is already on the site stays as it is.` : 'Click one to see its details, or double-click to use it right away. You can also drop files here.'}</p>
      <div className="choose-body" ref={body}>
        <MediaView
          {...tools}
          site={site}
          query={query}
          onQuery={(change, step) => {
            setQuery((q) => ({ ...q, ...change }));
            if (change.folder !== undefined && !home) {
              store(pickKey(site), change.folder);
            }
            if (step) {
              body.current?.scrollTo(0, 0);
            }
          }}
          onSaved={onSaved}
          pick={{ all, size, home, taken, mayLeave, onPick }}
        />
      </div>
    </dialog>
  );
}
