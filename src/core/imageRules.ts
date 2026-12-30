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
