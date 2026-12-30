import { createContext, useContext } from 'react';
import { type Box, FALLBACK, type ImageSize, isAnimated, middlePart, nameAs, sizeOfPart, sizeWithin, USUAL_QUALITY, writtenAs } from '../core/imageRules';
import type { MediaMeta, SiteConfig } from '../core/types';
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
  /** Pick or upload an image, or any media file when `all` is set. With a size, an added image gets that size. */
  choose: (done: (picked: Picked) => void, all?: boolean, size?: ImageSize) => void;
  add: (file: File, folder?: string) => Promise<Picked>;
}
export const ImagesContext = createContext<Images | null>(null);
export const useImages = () => useContext(ImagesContext)!;

export const ACCEPT_IMAGES = 'image/png,image/jpeg,image/gif,image/webp,image/avif';
export const ACCEPT = `${ACCEPT_IMAGES},video/mp4,video/webm,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.pdf`;

/** The most an image can be in one save. */
const LARGEST = 8_000_000;

const moves = async (file: File) => isAnimated(new Uint8Array(await file.arrayBuffer()));

/** Whether someone has to say which part of an image to keep, because it has another shape than the field asks for. */
export async function hasToBeCut(file: File, { width, height }: ImageSize): Promise<boolean> {
  if (!width || !height || !writtenAs(file.name, FALLBACK) || (await moves(file))) {
    return false;
  }
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const { w, h } = middlePart(picture.width, picture.height, { width, height });
    const cut = w < picture.width * 0.99 || h < picture.height * 0.99;
    picture.close();
    return cut;
  } catch {
    return false;
  }
}

/** An image as the site wants it: not larger than its rules say, and as WebP when they say so.
 *  Without rules it stays as it is, unless it is too large to add at all.
 *  The size of a field goes before that of the site. `part` is what to keep, or else the middle. */
export async function prepareImage(file: File, config: Pick<SiteConfig, 'imageRules'>, size?: ImageSize, part?: Box): Promise<File> {
  const rules = config.imageRules ?? (file.size > LARGEST ? FALLBACK : size && { webp: false, quality: USUAL_QUALITY });
  const type = rules && writtenAs(file.name, rules);
  if (!rules || !type || (await moves(file))) {
    return file;
  }
  let picture: ImageBitmap;
  try {
    // Turned the way the camera was held.
    picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  try {
    const from = part ?? middlePart(picture.width, picture.height, size ?? {});
    const to = size ? sizeOfPart(from, size) : sizeWithin(picture.width, picture.height, rules);
    const changed = to.width !== picture.width || to.height !== picture.height;
    if (!changed && !config.imageRules && file.size <= LARGEST) {
      return file;
    }
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [to.width, to.height];
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, from.x, from.y, from.w, from.h, 0, 0, to.width, to.height);
    const write = (as: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, as, rules.quality / 100));
    let made = await write(type);
    if (made && made.type !== type) {
      // Safari can't write WebP. It can still make the image smaller.
      const own = writtenAs(file.name, { ...rules, webp: false })!;
      made = own === type ? null : await write(own);
    }
    if (!made || (!changed && made.size >= file.size)) {
      return file;
    }
    return new File([made], nameAs(file.name, made.type), { type: made.type, lastModified: file.lastModified });
  } finally {
    picture.close();
  }
}

export interface Made {
  file: File;
  width: number;
  height: number;
  from: { width: number; height: number };
  /** It has another size than before. */
  changed: boolean;
}
/** Another version of an image: in a size, of another kind, or only written again with less detail.
 *  Null for one that moves or can't be read. */
export async function makeImage(file: File, { size, type, quality }: { size?: ImageSize; type?: string; quality: number }): Promise<Made | null> {
  const to = type ?? writtenAs(file.name, { webp: false, quality });
  if (!to || (await moves(file))) {
    return null;
  }
  const picture = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!picture) {
    return null;
  }
  try {
    const part = middlePart(picture.width, picture.height, size ?? {});
    const { width, height } = size ? sizeOfPart(part, size) : picture;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [width, height];
    const context = canvas.getContext('2d')!;
    if (to === 'image/jpeg') {
      // Without this, what is see-through becomes black.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, part.x, part.y, part.w, part.h, 0, 0, width, height);
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, to, quality / 100));
    if (made?.type !== to) {
      return null;
    }
    const name = type ? file.name.replace(/\.\w+$/, `.${to === 'image/jpeg' ? 'jpg' : to.slice(6)}`) : file.name;
    return { file: new File([made], name, { type: to }), width, height, from: { width: picture.width, height: picture.height }, changed: width !== picture.width || height !== picture.height };
  } finally {
    picture.close();
  }
}

/** Refuse a file that can't be saved, with the reason. */
export function checkUpload(name: string, size: number) {
  if (!isUploadable(name)) {
    throw new Error(`“${name}” can’t be used. Use a PNG, JPEG, GIF, WebP or AVIF image, an MP4 or WebM video, a sound file such as MP3, or a PDF.`);
  }
  const limit = isImage(name) ? LARGEST : 40_000_000;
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
