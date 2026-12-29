import { createContext, useContext } from 'react';
import type { MediaMeta } from '../core/types';
import { isImage, isUploadable } from '../core/paths';

/** An image added in this editing session, committed together with the text. */
export interface Upload {
  path: string;
  base64: string;
  url: string;
}

/** An image or another media file someone chose for a page. */
export interface Picked {
  path: string;
  /** What to write in the page to point at it. */
  value: string;
  url: string;
  meta?: MediaMeta;
}

export interface Images {
  /** Something an <img> can show, or null when the value points nowhere. */
  urlFor: (value: string) => string | null;
  /** Pick or upload an image, or any media file when `all` is set. */
  choose: (done: (picked: Picked) => void, all?: boolean) => void;
  add: (file: File, folder?: string) => Promise<Picked>;
}
export const ImagesContext = createContext<Images | null>(null);
export const useImages = () => useContext(ImagesContext)!;

export const ACCEPT_IMAGES = 'image/png,image/jpeg,image/gif,image/webp,image/avif';
export const ACCEPT = `${ACCEPT_IMAGES},video/mp4,video/webm,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.pdf`;

/** Refuse a file that can't be saved, with the reason. `local`: into a folder on this computer,
 *  where a recording can be a lot larger than what fits in one save to GitHub. */
export function checkUpload(name: string, size: number, local = false) {
  if (!isUploadable(name)) {
    throw new Error(`“${name}” can’t be used. Use a PNG, JPEG, GIF, WebP or AVIF image, an MP4 or WebM video, a sound file such as MP3, or a PDF.`);
  }
  const limit = isImage(name) ? 8_000_000 : local ? 40_000_000 : 15_000_000;
  if (size > limit) {
    throw new Error(`“${name}” is ${(size / 1e6).toFixed(1)} MB. The limit is ${limit / 1e6} MB.`);
  }
}

export const toBase64 = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(file);
  });
