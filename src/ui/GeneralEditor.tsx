import { useEffect, useState } from 'react';
import { frameworks } from '../core/frameworks';
import { dirname, isInside, relative } from '../core/paths';
import { IMAGE_RULES, USUAL_QUALITY } from '../core/imageRules';
import { setAt } from '../core/jsonc';
import { originOf, plainPath, workspacePath } from '../core/settings';
import { getReview } from './api';
import { PathText, Select, Switch, Text } from './Form';
import { useTyped } from './typed';
import { fileTypes, type PanelProps, Prefix } from './TypesEditor';

const key = (name: string) => `frontMatter.${name}`;

export function GeneralEditor({ site, info, sources, file, disabled, onEdit }: PanelProps) {
  const { config } = site;
  /** Why this site cannot have reviews, if so: the switch alone would do nothing, without a word. */
  const [noReviews, setNoReviews] = useState('');
  useEffect(() => {
    let current = true;
    getReview(site).then((r) => current && setNoReviews(r.possible ? '' : (r.why ?? '')), () => {});
    return () => {
      current = false;
    };
  }, [site]);
  // Each setting is read from, and goes back to, the file it is in; a new one to the main file.
  const get = (name: string) => originOf(sources, key(name))?.raw[key(name)];
  const set = (name: string, value: unknown) => onEdit((t) => setAt(t, [key(name)], value), originOf(sources, key(name))?.path ?? file);
  const text = (name: string) => (v: string) => set(name, v || undefined);
  const number = (name: string) => (v: string) => set(name, v === '' ? undefined : Number(v));
  const root = dirname(info.path);
  const directories = info.directories.filter((d) => isInside(root, d)).map((d) => (root ? relative(root, d) : d));

  const folder = get('content.publicFolder');
  const images = typeof folder === 'object' && folder ? (folder as { path?: string; relative?: boolean }) : { path: folder as string | undefined, relative: false };
  const setImages = (path: string, relative: boolean) => set('content.publicFolder', relative || typeof folder === 'object' ? { ...(typeof folder === 'object' ? folder : {}), path: workspacePath(path), relative } : path || undefined);
  const rules = (get(IMAGE_RULES) ?? {}) as Record<string, unknown>;
  const setRule = (name: string, value: unknown) => {
    const next = Object.fromEntries(Object.entries({ ...rules, [name]: value }).filter(([, v]) => v !== undefined));
    set(IMAGE_RULES, Object.keys(next).length > 0 ? next : undefined);
  };
  const rule = (name: string) => (v: string) => setRule(name, Number(v) > 0 ? Number(v) : undefined);
  const draft = get('content.draftField') as { name?: string; type?: string; invert?: boolean } | undefined;
  const setDraft = (change: object) => set('content.draftField', { type: 'boolean', name: 'draft', ...draft, ...change });
  const draftName = useTyped(draft?.name ?? '', String, (v) => v.trim() || 'draft', (name) => setDraft({ name }));

  return (
    <div className="stack general">
      <section className="sheet entry stack" aria-label="The site">
        <h2>The site</h2>
        <div className="pair">
          <Select label="Made with" value={String(get('framework.id') ?? '')} disabled={disabled} options={[['', 'Not set'], ...frameworks.map((f): [string, string] => [f.id, f.title]), ...(get('framework.id') && !frameworks.some((f) => f.id === get('framework.id')) ? [[String(get('framework.id')), String(get('framework.id'))] as [string, string]] : [])]} onChange={text('framework.id')} />
          <Text label="Address of the site" type="url" placeholder={config.websiteHost ?? 'https://example.com'} value={get('website.host')} disabled={disabled} onChange={text('website.host')} />
          <Text label="Pages are under" code placeholder={config.preview.path ?? '/'} value={get('preview.pathName')} disabled={disabled} hint="The start of the address of a page, such as blog. A page type can have its own." onChange={text('preview.pathName')} />
          <Text label="Address on your computer" type="url" placeholder="http://localhost:4321" value={get('preview.host')} disabled={disabled} hint="For the preview in VS Code." onChange={text('preview.host')} />
        </div>
        <Switch label="Addresses end with a slash" checked={!!(get('preview.trailingSlash') ?? config.preview.trailingSlash)} disabled={disabled} onChange={(on) => set('preview.trailingSlash', on)} />
      </section>
      <section className="sheet entry stack" aria-label="Images">
        <h2>Images</h2>
        <div className="pair"><PathText label="Folder" options={directories} placeholder={config.staticFolder || 'public'} value={images.path} disabled={disabled} onChange={(v) => setImages(v, !!images.relative)} /></div>
        <Switch label="Pages point to images from their own folder" hint="Such as ../../assets/photo.png. Astro needs this for images in src/assets." checked={!!images.relative} disabled={disabled || !images.path} onChange={(on) => setImages(plainPath(images.path), on)} />
        <h3>When someone adds an image</h3>
        <p className="hint">A larger image is made smaller, in the same shape. Images that are on the site already stay as they are.</p>
        <div className="pair">
          <Text label="Not wider than, in pixels" type="number" placeholder="As it is" value={rules.maxWidth} disabled={disabled} onChange={rule('maxWidth')} />
          <Text label="Not higher than, in pixels" type="number" placeholder="As it is" value={rules.maxHeight} disabled={disabled} onChange={rule('maxHeight')} />
          <Text label="Quality, from 1 to 100" type="number" placeholder={String(USUAL_QUALITY)} value={rules.quality} disabled={disabled} hint="Lower makes smaller files. Not used for PNG." onChange={rule('quality')} />
        </div>
        <Switch label="Save it as WebP" hint="Mostly a lot smaller than PNG and JPEG. GIFs and images that move are left alone." checked={rules.format === 'webp'} disabled={disabled} onChange={(on) => setRule('format', on ? 'webp' : undefined)} />
      </section>
      <section className="sheet entry stack" aria-label="New pages">
        <h2>New pages</h2>
        <div className="pair">
          <Select label="File type" value={String(get('content.defaultFileType') ?? '').replace(/^\./, '')} disabled={disabled} options={fileTypes(get('content.defaultFileType') as string | undefined, 'Not set: Markdown (.md)')} onChange={text('content.defaultFileType')} />
          <Prefix value={get('templates.prefix')} inherit="Not set: the date" disabled={disabled} onChange={(v) => set('templates.prefix', v)} />
        </div>
      </section>
      <section className="sheet entry stack" aria-label="Dates and drafts">
        <h2>Dates and drafts</h2>
        <div className="pair">
          <Text label="How dates are written" code options={['yyyy-MM-dd', "yyyy-MM-dd'T'HH:mm:ss.SSSxxx", 'yyyy-MM-dd HH:mm']} placeholder={config.dateFormat ?? 'With the time, as 2026-12-24T09:00:00.000Z'} value={get('taxonomy.dateFormat')} disabled={disabled} onChange={text('taxonomy.dateFormat')} />
          <Text label="Time zone" options={Intl.supportedValuesOf('timeZone')} placeholder={config.timezone} value={get('global.timezone')} disabled={disabled} onChange={text('global.timezone')} />
          <Text label="Field that says it is a draft" code placeholder={config.draftField.name} value={draftName.value} disabled={disabled} onChange={draftName.change} />
        </div>
        {(draft?.type ?? 'boolean') === 'boolean' && <Switch label="That field says it is published instead" hint="For sites with “published: true”." checked={!!draft?.invert} disabled={disabled} onChange={(on) => setDraft({ invert: on || undefined })} />}
        <Switch label="Fill in the date of the last change when saving" checked={!!(get('content.autoUpdateDate') ?? config.autoUpdateDate)} disabled={disabled} onChange={(on) => set('content.autoUpdateDate', on)} />
      </section>
      <section className="sheet entry stack" aria-label="Publishing">
        <h2>Publishing</h2>
        <Switch label="Someone looks at changes before they are online" hint="For a site on GitHub. What you send becomes a pull request, for everyone who works on this site." checked={!!(get('git.review') ?? config.git.review)} disabled={disabled} onChange={(on) => set('git.review', on)} />
        {noReviews && <p className="notice">{noReviews} {(get('git.review') ?? config.git.review) ? 'Until then, your changes are published without a review.' : 'Turning this on changes nothing for now.'}</p>}
      </section>
      <section className="sheet entry stack" aria-label="Search engines">
        <h2>Search engines</h2>
        <p className="hint">Writers see a warning when a text is longer.</p>
        <div className="pair">
          <Text label="Length of a title" type="number" placeholder="60" value={get('taxonomy.seoTitleLength')} disabled={disabled} onChange={number('taxonomy.seoTitleLength')} />
          <Text label="Length of a description" type="number" placeholder="160" value={get('taxonomy.seoDescriptionLength')} disabled={disabled} onChange={number('taxonomy.seoDescriptionLength')} />
        </div>
      </section>
    </div>
  );
}
