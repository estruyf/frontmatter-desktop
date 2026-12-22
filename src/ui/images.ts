import { createContext, useContext } from 'react';
import type { MediaMeta } from '../core/types';
import { isUploadable, isVideo } from '../core/paths';

/** An image added in this editing session, committed together with the text. */
export interface Upload {
  path: string;
  base64: string;
  url: string;
}

/** An image or video someone chose for a page. */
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
  /** Pick or upload an image, or a video too when `videos` is set. */
  choose: (done: (picked: Picked) => void, videos?: boolean) => void;
  add: (file: File, folder?: string) => Promise<Picked>;
}
export const ImagesContext = createContext<Images | null>(null);
export const useImages = () => useContext(ImagesContext)!;

export const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/webm';

/** Refuse a file that can't be saved, with the reason. */
export function checkUpload(name: string, size: number) {
  if (!isUploadable(name)) {
    throw new Error(`“${name}” can’t be used. Use a PNG, JPEG, GIF, WebP or AVIF image, or an MP4 or WebM video.`);
  }
  const limit = isVideo(name) ? 15_000_000 : 8_000_000;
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
