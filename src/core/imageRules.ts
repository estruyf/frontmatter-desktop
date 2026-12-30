// What happens to an image when it is added: how large it may be, and whether it becomes WebP.
// `frontMatter.media.optimize` is a setting only this app reads.

import { extname } from './paths';

export const IMAGE_RULES = 'media.optimize';
export interface ImageRules {
  /** In pixels. Without one, an image keeps its size. */
  maxWidth?: number;
  maxHeight?: number;
  webp: boolean;
  /** From 1 to 100, for JPEG and WebP. */
  quality: number;
}
export const USUAL_QUALITY = 82;
/** For an image that is too large to add as it is, on a site without rules. */
export const FALLBACK: ImageRules = { maxWidth: 2560, maxHeight: 2560, webp: false, quality: USUAL_QUALITY };

const pixels = (value: unknown) => (Number(value) >= 1 ? Math.round(Number(value)) : undefined);

/** The rules of a site, or undefined when images are added as they are. */
export function imageRules(value: unknown): ImageRules | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const { maxWidth, maxHeight, format, quality } = value as Record<string, unknown>;
  const rules = { maxWidth: pixels(maxWidth), maxHeight: pixels(maxHeight), webp: format === 'webp', quality: Math.min(100, pixels(quality) ?? USUAL_QUALITY) };
  return rules.maxWidth || rules.maxHeight || rules.webp || quality !== undefined ? rules : undefined;
}

/** The size within the rules, in the same shape. An image is never made larger. */
export function sizeWithin(width: number, height: number, { maxWidth = Infinity, maxHeight = Infinity }: Pick<ImageRules, 'maxWidth' | 'maxHeight'>) {
  const by = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
}

/** The size a field asks for, such as 1200 × 630 for a cover. `imageSize` of a field is a setting only this app reads. */
export interface ImageSize {
  width?: number;
  /** Without one of the two, an image keeps its shape. */
  height?: number;
}
export function imageSize(value: unknown): ImageSize | undefined {
  const { width, height } = (value ?? {}) as Record<string, unknown>;
  const size = { width: pixels(width), height: pixels(height) };
  return size.width || size.height ? size : undefined;
}
/** A size to choose when someone resizes an image. `media.sizes` is a setting only this app reads. */
export interface NamedSize extends ImageSize {
  title?: string;
}
export const IMAGE_SIZES = 'media.sizes';
export const USUAL_SIZES: NamedSize[] = [{ width: 1920 }, { width: 1600 }, { width: 1200 }, { width: 800 }, { width: 400 }];
/** The sizes of a site, or undefined when it has none of its own. A number is a width. */
export function imageSizes(value: unknown): NamedSize[] | undefined {
  const sizes = (Array.isArray(value) ? value : []).flatMap((v: unknown): NamedSize[] => {
    const size = imageSize(typeof v === 'number' ? { width: v } : v);
    const title = (v as { title?: unknown } | null)?.title;
    return size ? [{ ...size, ...(typeof title === 'string' && title.trim() && { title: title.trim() }) }] : [];
  });
  return sizes.length > 0 ? sizes : undefined;
}
export const sizeText = ({ width, height }: ImageSize) => (width && height ? `${width} × ${height}` : width ? `${width} pixels wide` : `${height} pixels high`);
export const hasSize = (width: number, height: number, size: ImageSize) => (size.width ?? width) === width && (size.height ?? height) === height;

/** A part of a picture, in its own pixels. */
export interface Box { x: number; y: number; w: number; h: number }
export const LEAST = 16;

/** Keep a box in the picture, and in its shape. */
export function fitBox(box: Box, width: number, height: number, shape: number): Box {
  let w = Math.min(width, Math.max(LEAST, box.w));
  let h = shape ? w / shape : Math.min(height, Math.max(LEAST, box.h));
  if (h > height) {
    h = height;
    w = shape ? h * shape : w;
  }
  const [x, y] = [Math.min(width - w, Math.max(0, box.x)), Math.min(height - h, Math.max(0, box.y))];
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** The most of a picture that has the shape of a size, from its middle. */
export function middlePart(width: number, height: number, size: ImageSize): Box {
  const shape = size.width && size.height ? size.width / size.height : width / height;
  const [w, h] = [Math.min(width, height * shape), Math.min(height, width / shape)];
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
}

/** What a part of a picture becomes for a field: exactly its size, or smaller when there is not enough picture. */
export function sizeOfPart(part: Pick<Box, 'w' | 'h'>, { width, height }: ImageSize) {
  if (!width || !height) {
    return sizeWithin(part.w, part.h, { maxWidth: width, maxHeight: height });
  }
  // The larger of the two, because a part is in whole pixels and can be less than one short.
  const by = Math.min(1, Math.max(part.w / width, part.h / height));
  return { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) };
}

const KINDS: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };
/** What an image is written as. Null for one that is left alone, such as a GIF. */
export function writtenAs(name: string, rules: ImageRules): string | null {
  const kind = KINDS[extname(name)] ?? null;
  // A browser can read AVIF but not write it, and that is already as small as WebP.
  return kind === 'image/avif' ? null : kind && rules.webp ? 'image/webp' : kind;
}
export const nameAs = (name: string, type: string) => (type === 'image/webp' ? name.replace(/\.\w+$/, '.webp') : name);

/** Drawing an image keeps only its first picture, so one that moves has to stay as it is. */
export function isAnimated(bytes: Uint8Array): boolean {
  // The mark is in the header, before the pictures themselves.
  const head = String.fromCharCode(...bytes.subarray(0, 4096));
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') {
    return head.slice(12, 16) === 'VP8X' && (bytes[20] & 2) !== 0;
  }
  if (head.startsWith('\x89PNG')) {
    // A long colour profile can come first, so go from part to part.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
      const part = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (part === 'acTL' || part === 'IDAT') {
        return part === 'acTL';
      }
    }
  }
  return false;
}
