// A second page next to the one that is written, to read.

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { basename } from '../core/paths';
import type { Site } from '../core/types';
import { dataOf } from './publish';
import { type Draft, imageUrl, openPage, type SetDraft } from './site';
import { WritingPreview } from './WritingPreview';

interface Props {
  site: Site;
  path: string;
  /** With what was changed in it and not saved yet. */
  draft: Draft | undefined;
  setDraft: SetDraft;
  onOpen: () => void;
  onClose: () => void;
}

export function Beside({ site, path, draft, setDraft, onOpen, onClose }: Props) {
  const [error, setError] = useState('');
  const loaded = !!draft;
  useEffect(() => {
    if (loaded) {
      return;
    }
    let current = true;
    openPage(site, path).then((p) => current && setDraft(path, (d) => d ?? p), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [loaded, site, path, setDraft]);
  const data = draft ? dataOf(draft) : {};
  const title = String(data[site.config.seo.titleField] || data.title || basename(path));
  const description = data[site.config.seo.descriptionField];
  return (
    <>
      <div className="row beside-head">
        <div className="grow"><h2>{title}</h2><p className="page-path">{path}</p></div>
        <button className="button" title="Open it in a tab, to change it" onClick={onOpen}>Open</button>
        <button className="ghost" aria-label="Close the second page" title="Close" onClick={onClose}><X size={16} /></button>
      </div>
      {error ? <p className="notice bad" role="alert">{error}</p> : !draft ? <p role="status">Opening…</p> : (
        <div className="side-body beside">
          {typeof description === 'string' && description && <p className="hint">{description}</p>}
          <WritingPreview text={draft.body} mdx={/\.mdx$/i.test(path)} images={{ urlFor: (value) => draft.uploads.find((u) => u.path.endsWith(`/${basename(value)}`))?.url ?? imageUrl(site, value, path) }} />
        </div>
      )}
    </>
  );
}
