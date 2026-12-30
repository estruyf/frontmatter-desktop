import { describe, expect, it } from 'vitest';
import { imageRules, isAnimated, nameAs, sizeWithin, writtenAs } from '../src/core/imageRules';
import { refuseSettings } from '../src/core/settings';

describe('image rules', () => {
  it('reads the setting, and has none when nothing useful is in it', () => {
    expect(imageRules(undefined)).toBeUndefined();
    expect(imageRules([])).toBeUndefined();
    expect(imageRules({ maxWidth: 0, format: 'other' })).toBeUndefined();
    expect(imageRules({ maxWidth: '1600' })).toEqual({ maxWidth: 1600, maxHeight: undefined, webp: false, quality: 82 });
    expect(imageRules({ format: 'webp', quality: 500 })).toMatchObject({ webp: true, quality: 100 });
  });
  it('keeps the shape, and never makes an image larger', () => {
    expect(sizeWithin(4000, 3000, { maxWidth: 1600 })).toEqual({ width: 1600, height: 1200 });
    expect(sizeWithin(4000, 3000, { maxWidth: 1600, maxHeight: 600 })).toEqual({ width: 800, height: 600 });
    expect(sizeWithin(400, 300, { maxWidth: 1600 })).toEqual({ width: 400, height: 300 });
    expect(sizeWithin(9000, 2, { maxWidth: 100 })).toEqual({ width: 100, height: 1 });
  });
  it('leaves files alone that would lose something', () => {
    const webp = { webp: true, quality: 82 };
    expect(writtenAs('a.gif', webp)).toBeNull();
    expect(writtenAs('a.svg', webp)).toBeNull();
    expect(writtenAs('a.avif', webp)).toBeNull();
    expect(writtenAs('clip.mp4', webp)).toBeNull();
    expect(writtenAs('A.JPG', webp)).toBe('image/webp');
    expect(writtenAs('a.png', { ...webp, webp: false })).toBe('image/png');
    expect(nameAs('my.photo.JPG', 'image/webp')).toBe('my.photo.webp');
    expect(nameAs('photo.jpg', 'image/jpeg')).toBe('photo.jpg');
  });
  it('knows an image that moves', () => {
    const png = (...parts: Array<[string, number]>) => {
      const out = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
      for (const [name, size] of parts) {
        out.push(size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255, ...[...name].map((c) => c.charCodeAt(0)), ...Array<number>(size + 4).fill(0));
      }
      return new Uint8Array(out);
    };
    expect(isAnimated(png(['IHDR', 13], ['iCCP', 9000], ['acTL', 8], ['IDAT', 10]))).toBe(true);
    expect(isAnimated(png(['IHDR', 13], ['IDAT', 10]))).toBe(false);
    const webp = (flags: number) => new Uint8Array([...'RIFF0000WEBPVP8X0000'].map((c) => c.charCodeAt(0)).concat(flags, 0, 0, 0));
    expect(isAnimated(webp(2))).toBe(true);
    expect(isAnimated(webp(16))).toBe(false);
    expect(isAnimated(new Uint8Array())).toBe(false);
  });
  it('can be set in the hosted app', () => {
    expect(refuseSettings('{}', '{ "frontMatter.media.optimize": { "maxWidth": 1600 } }')).toBeNull();
  });
});
