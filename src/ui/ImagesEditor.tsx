import { IMAGE_RULES, IMAGE_SIZES, USUAL_QUALITY } from '../core/imageRules';
import { setAt } from '../core/jsonc';
import { dirname, isInside, relative } from '../core/paths';
import { originOf, plainPath, workspacePath } from '../core/settings';
import { PathText, Switch, Text } from './Form';
import { SizesEditor } from './SizesEditor';
import type { PanelProps } from './TypesEditor';

const key = (name: string) => `frontMatter.${name}`;

/** Where images are, and what happens to one that is added. */
export function ImagesEditor({ site, info, sources, file, disabled, onEdit }: PanelProps) {
  // Each setting is read from, and goes back to, the file it is in; a new one to the main file.
  const get = (name: string) => originOf(sources, key(name))?.raw[key(name)];
  const set = (name: string, value: unknown) => onEdit((t) => setAt(t, [key(name)], value), originOf(sources, key(name))?.path ?? file);
  const root = dirname(info.path);
  const directories = info.directories.filter((d) => isInside(root, d)).map((d) => (root ? relative(root, d) : d));

  const folder = get('content.publicFolder');
  const images = typeof folder === 'object' && folder ? (folder as { path?: string; relative?: boolean }) : { path: folder as string | undefined, relative: false };
  const setImages = (path: string, relative: boolean) => {
    const { path: _, relative: __, ...more } = (typeof folder === 'object' && folder ? folder : {}) as Record<string, unknown>;
    // With nothing but a folder to say, that is all it is.
    set('content.publicFolder', relative || Object.keys(more).length > 0 ? { ...more, path: workspacePath(path), ...(relative && { relative }) } : path || undefined);
  };
  const rules = (get(IMAGE_RULES) ?? {}) as Record<string, unknown>;
  const setRule = (name: string, value: unknown) => {
    const next = Object.fromEntries(Object.entries({ ...rules, [name]: value }).filter(([, v]) => v !== undefined));
    set(IMAGE_RULES, Object.keys(next).length > 0 ? next : undefined);
  };
  const rule = (name: string) => (v: string) => setRule(name, Number(v) > 0 ? Number(v) : undefined);

  return (
    <div className="stack general">
      <section className="sheet entry stack" aria-label="Where they are">
        <h2>Where they are</h2>
        <div className="pair"><PathText label="Folder" options={directories} placeholder={site.config.staticFolder || 'public'} value={images.path} disabled={disabled} onChange={(v) => setImages(v, !!images.relative)} /></div>
        <Switch label="Pages point to images from their own folder" hint="Such as ../../assets/photo.png. Astro needs this for images in src/assets." checked={!!images.relative} disabled={disabled || !images.path} onChange={(on) => setImages(plainPath(images.path), on)} />
      </section>
      <section className="sheet entry stack" aria-label="When someone adds an image">
        <h2>When someone adds an image</h2>
        <p className="hint">A larger image is made smaller, in the same shape. Images that are on the site already stay as they are.</p>
        <div className="pair">
          <Text label="Not wider than, in pixels" type="number" placeholder="As it is" value={rules.maxWidth} disabled={disabled} onChange={rule('maxWidth')} />
          <Text label="Not higher than, in pixels" type="number" placeholder="As it is" value={rules.maxHeight} disabled={disabled} onChange={rule('maxHeight')} />
          <Text label="Quality, from 1 to 100" type="number" placeholder={String(USUAL_QUALITY)} value={rules.quality} disabled={disabled} hint="Lower makes smaller files. Not used for PNG." onChange={rule('quality')} />
        </div>
        <Switch label="Save it as WebP" hint="Mostly a lot smaller than PNG and JPEG. GIFs and images that move are left alone." checked={rules.format === 'webp'} disabled={disabled} onChange={(on) => setRule('format', on ? 'webp' : undefined)} />
      </section>
      <section className="sheet entry stack" aria-label="When someone resizes an image">
        <h2>When someone resizes an image</h2>
        <SizesEditor value={get(IMAGE_SIZES)} disabled={disabled} onChange={(v) => set(IMAGE_SIZES, v)} />
      </section>
    </div>
  );
}
