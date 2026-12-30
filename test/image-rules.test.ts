import { describe, expect, it } from 'vitest';
import { fitBox, hasSize, imageRules, imageSize, isAnimated, middlePart, nameAs, sizeOfPart, sizeText, sizeWithin, writtenAs } from '../src/core/imageRules';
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
  it('reads the size of a field', () => {
    expect(imageSize(undefined)).toBeUndefined();
    expect(imageSize({ width: 0, height: 'x' })).toBeUndefined();
    expect(imageSize({ width: '1200', height: 630 })).toEqual({ width: 1200, height: 630 });
    expect(sizeText({ width: 1200, height: 630 })).toBe('1200 × 630');
    expect(sizeText({ height: 630 })).toBe('630 pixels high');
    expect(hasSize(1200, 900, { width: 1200 })).toBe(true);
    expect(hasSize(1200, 900, { width: 1200, height: 630 })).toBe(false);
  });
  it('takes the middle of a picture, in the shape of the field', () => {
    const cover = { width: 1200, height: 630 };
    expect(middlePart(1600, 2400, cover)).toEqual({ x: 0, y: 780, w: 1600, h: 840 });
    expect(middlePart(4000, 630, cover)).toEqual({ x: 1400, y: 0, w: 1200, h: 630 });
    expect(middlePart(4000, 3000, { width: 1200 })).toEqual({ x: 0, y: 0, w: 4000, h: 3000 });
  });
  it('makes every part that is large enough exactly the size of the field', () => {
    const cover = { width: 1200, height: 630 };
    for (let w = 1200; w < 2600; w += 7) {
      const { w: pw, h: ph } = fitBox({ x: 0, y: 0, w, h: 0 }, 3000, 3000, 1200 / 630);
      expect(sizeOfPart({ w: pw, h: ph }, cover)).toEqual(cover);
    }
    expect(sizeOfPart({ w: 600, h: 315 }, cover)).toEqual({ width: 600, height: 315 });
    expect(sizeOfPart({ w: 4000, h: 3000 }, { width: 1200 })).toEqual({ width: 1200, height: 900 });
  });
  it('can be set in the hosted app', () => {
    const type = (field: object) => JSON.stringify({ 'frontMatter.taxonomy.contentTypes': [{ name: 'post', fields: [{ name: 'cover', type: 'image', ...field }] }] });
    expect(refuseSettings(type({}), type({ imageSize: { width: 1200, height: 630 } }))).toBeNull();
    expect(refuseSettings('{}', '{ "frontMatter.media.optimize": { "maxWidth": 1600 } }')).toBeNull();
  });
});
