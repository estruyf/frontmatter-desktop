import { Film } from 'lucide-react';
import { isVideo } from '../core/paths';
import { smallUrl } from './api';

/** A small picture of an image, or an icon for a video: loading those here is too heavy. */
export const Thumb = ({ path, url }: { path: string; url: string }) =>
  isVideo(path) ? <span className="film"><Film size={28} aria-label="Video" /></span> : <img src={smallUrl(url)} alt="" loading="lazy" decoding="async" />;
