// What is on the card of a page, also as the example in the settings. A site's own scripts can
// draw each part, as in VS Code.

import { FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { type CardPart, cardWords } from '../core/cards';
import type { CardLook, Site } from '../core/types';
import { smallUrl } from './api';
import { cardData, type Summary } from './ContentList';
import { CardSlot } from './extensibility';
import { imageUrl } from './site';

const MOST_TAGS = 3;

export const PartOfCard = ({ part, site, page, children }: { part: CardPart; site: Site; page: Summary; children?: ReactNode }) =>
  <CardSlot part={part} path={site.local ? `${site.local.folder}/${page.path}` : page.path} page={page} data={() => cardData(page, site)}>{children}</CardSlot>;

/** `state`: what to say about its status, or nothing. `text`: shown instead of the description. */
export function PageCard({ site, page, look, state, text }: { site: Site; page: Summary; look: CardLook; state: ReactNode; text?: ReactNode }) {
  const url = imageUrl(site, page.image, page.path);
  const words = cardWords(page, look);
  const slot = (part: CardPart, children?: ReactNode) => <PartOfCard part={part} site={site} page={page}>{children}</PartOfCard>;
  return (
    <>
      {slot('Image', <span className="thumb">{url ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <FileText size={26} />}</span>)}
      <span className="page-name">{slot('Title', words.title && <span className="page-title">{words.title}</span>)}</span>
      {text || slot('Description', words.description && <span className="page-text">{words.description}</span>)}
      {slot('Tags', words.tags.length > 0 && (
        <span className="card-tags">{words.tags.slice(0, MOST_TAGS).map((t) => <span key={t} className="card-tag">{t}</span>)}{words.tags.length > MOST_TAGS && <span className="muted" title={words.tags.slice(MOST_TAGS).join(', ')}>+{words.tags.length - MOST_TAGS}</span>}</span>
      ))}
      {slot('Status', state)}
      {slot('Date', look.date && <time>{page.day}</time>)}
    </>
  );
}
