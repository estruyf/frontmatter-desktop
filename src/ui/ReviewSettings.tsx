import { useEffect, useState } from 'react';
import { setAt } from '../core/jsonc';
import { flagOf, originOf } from '../core/settings';
import { getReview } from './api';
import { Switch } from './Form';
import type { PanelProps } from './TypesEditor';

const KEY = 'frontMatter.git.review';

export function ReviewSettings({ site, info, sources, file, disabled, onEdit }: PanelProps) {
  /** Why this site cannot have reviews, if so: the switch alone would do nothing, without a word. */
  const [noReviews, setNoReviews] = useState('');
  useEffect(() => {
    let current = true;
    getReview(site).then((r) => current && setNoReviews(r.possible ? '' : (r.why ?? '')), () => {});
    return () => {
      current = false;
    };
  }, [site]);
  // It is read from, and goes back to, the file it is in; a new one to the main file.
  const origin = originOf(sources, KEY);
  const { on, write } = flagOf(sources, [info.text, ...(info.others ?? []).map((o) => o.text)], KEY, site.config.git.review);

  return (
    <section className="sheet entry stack" aria-label="Reviews">
      <Switch label="Someone looks at changes before they are online" hint="For a site on GitHub. What you send becomes a pull request, for everyone who works on this site." checked={on} disabled={disabled} onChange={(v) => onEdit((t) => setAt(t, [KEY], write(v)), origin?.path ?? file)} />
      {noReviews && <p className="notice">{noReviews} {on ? 'Until then, your changes are published without a review.' : 'Turning this on changes nothing for now.'}</p>}
    </section>
  );
}
