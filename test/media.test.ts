import { describe, expect, it } from 'vitest';
import { holdsMedia, listFolder, mediaTop, newFolder } from '../src/core/media';
import type { SiteConfig } from '../src/core/types';

const config = (staticFolder: string, folders = ['src/content/blog']) => ({ staticFolder, folders: folders.map((path) => ({ title: path, path })) }) as SiteConfig;
const media = ['public/logo.png', 'public/uploads/2025/11/a.png', 'public/uploads/2025/11/b.png', 'public/uploads/2026/02/c.png', 'public/uploads/2026/10/d.png', 'public/icons/x/y/z.svg'];

describe('media folders', () => {
  it('starts at the public folder, or above it when content has images', () => {
    expect(mediaTop([], config('public'))).toBe('public');
    expect(mediaTop(['public/a/b.png'], config('public'))).toBe('public');
    expect(mediaTop(media, config('site/public'))).toBe('');
    expect(mediaTop(['src/content/blog/x/a.png'], config('src/assets'))).toBe('src');
    expect(mediaTop(['publicity/a.png'], config('public'))).toBe('');
    expect(mediaTop(['a.png'], config(''))).toBe('');
  });

  it('lists one folder, and skips folders that only hold another', () => {
    expect(listFolder(media, 'public')).toEqual({
      files: ['public/logo.png'],
      folders: [{ path: 'public/icons/x/y', name: 'icons/x/y', count: 1 }, { path: 'public/uploads', name: 'uploads', count: 4 }],
    });
    expect(listFolder(media, 'public/uploads').folders.map((f) => f.name)).toEqual(['2026', '2025/11']);
    expect(listFolder(media, 'public/uploads/2026').folders.map((f) => f.name)).toEqual(['10', '02']);
    expect(listFolder(media, '').folders).toEqual([{ path: 'public', name: 'public', count: 6 }]);
    expect(listFolder(media, 'pub')).toEqual({ files: [], folders: [] });
  });

  it('loses no file on the way down', () => {
    const walk = (folder: string): string[] => {
      const { files, folders } = listFolder(media, folder);
      return [...files, ...folders.flatMap((f) => walk(f.path))];
    };
    expect(walk('').sort()).toEqual([...media].sort());
  });

  it('shows new folders without files', () => {
    const { folders } = listFolder(media, 'public', ['public/new', 'public/uploads/2027', 'other']);
    expect(folders.map((f) => [f.name, f.count])).toEqual([['icons/x/y', 1], ['new', 0], ['uploads', 4]]);
    expect(listFolder(media, 'public/new', ['public/new'])).toEqual({ files: [], folders: [] });
  });

  it('knows where images can be', () => {
    expect(['public', 'public/a', 'src/content/blog/x', 'src', '', 'publicity'].map((f) => holdsMedia(f, config('public')))).toEqual([true, true, true, false, false, false]);
    expect(holdsMedia('', config(''))).toBe(true);
  });

  it('names new folders so that they work in any address', () => {
    expect(newFolder('public', 'Été 2026', media)).toBe('public/Ete-2026');
    expect(newFolder('public', ' 2027 / 01 ', media)).toBe('public/2027/01');
    expect(newFolder('', 'images', media)).toBe('images');
    expect(newFolder('public', '.github/x', media)).toBe('public/github/x');
    for (const name of ['', '/', '..', '../../.github/x', '💥', 'node_modules']) {
      expect(() => newFolder('public', name, media), name).toThrow('letters and numbers');
    }
    for (const name of ['uploads', 'Uploads/2025', 'logo.png']) {
      expect(() => newFolder('public', name, media), name).toThrow('already');
    }
  });
});
