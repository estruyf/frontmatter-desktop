import { createContext, useContext } from 'react';
import type { Site } from '../core/types';

/** An image added in this editing session, committed together with the text. */
export interface Upload {
  path: string;
  base64: string;
  url: string;
}

export interface Images {
  /** Something an <img> can show, or null when the value points nowhere. */
  urlFor: (value: string) => string | null;
  /** Pick or upload an image; resolves to what should be written in the file. */
  choose: (done: (value: string) => void) => void;
  add: (file: File, folder?: string) => Promise<string>;
  site: Site;
}
export const ImagesContext = createContext<Images | null>(null);
export const useImages = () => useContext(ImagesContext)!;

export const MAX_IMAGE = 8_000_000;

export const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('This image could not be read.'));
    reader.readAsDataURL(file);
  });
