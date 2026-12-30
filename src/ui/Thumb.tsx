import { FileText, Film, Music } from 'lucide-react';
import { isAudio, isImage, isPdf } from '../core/paths';
import { smallUrl } from './api';

/** The icon of a file that is not an image. */
export const MediaIcon = ({ path, size = 28 }: { path: string; size?: number }) =>
  isPdf(path) ? <FileText size={size} aria-label="PDF" /> : isAudio(path) ? <Music size={size} aria-label="Audio" /> : <Film size={size} aria-label="Video" />;

/** A small picture of an image, or an icon for another file: loading those here is too heavy. */
export const Thumb = ({ path, url }: { path: string; url: string }) =>
  isImage(path) ? <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" /> : <span className="film"><MediaIcon path={path} /></span>;
