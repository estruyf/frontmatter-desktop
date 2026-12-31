import { frameworks } from '../core/frameworks';
import { setAt } from '../core/jsonc';
import { flagOf, originOf } from '../core/settings';
import { Select, Switch, Text } from './Form';
import { templateName } from './TemplateDialog';
import { useTyped } from './typed';
import { fileTypes, type PanelProps, Prefix } from './TypesEditor';

const key = (name: string) => `frontMatter.${name}`;

export function GeneralEditor({ site, info, sources, file, disabled, onEdit }: PanelProps) {
  const { config } = site;
  // Each setting is read from, and goes back to, the file it is in; a new one to the main file.
  const get = (name: string) => originOf(sources, key(name))?.raw[key(name)];
  const set = (name: string, value: unknown) => onEdit((t) => setAt(t, [key(name)], value), originOf(sources, key(name))?.path ?? file);
  const flag = (name: string, now: boolean | undefined) => {
    const { on, write } = flagOf(sources, [info.text, ...(info.others ?? []).map((o) => o.text)], key(name), now);
    return { checked: on, onChange: (next: boolean) => set(name, write(next)) };
  };
  const text = (name: string) => (v: string) => set(name, v || undefined);
  const number = (name: string) => (v: string) => set(name, v === '' ? undefined : Number(v));
  const start = String(get('templates.default') ?? '');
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
        </div>
        <Switch label="Addresses end with a slash" {...flag('preview.trailingSlash', config.preview.trailingSlash)} disabled={disabled} />
      </section>
      <section className="sheet entry stack" aria-label="New pages">
        <h2>New pages</h2>
        <div className="pair">
          <Select label="File type" value={String(get('content.defaultFileType') ?? '').replace(/^\./, '')} disabled={disabled} options={fileTypes(get('content.defaultFileType') as string | undefined, 'Not set: Markdown (.md)')} onChange={text('content.defaultFileType')} />
          {(site.templates.length > 0 || !!start) && <Select label="Start with" value={start} disabled={disabled} hint="A template. Someone can still choose another one for a page." options={[['', 'An empty page'], ...[...new Set([...site.templates.map(templateName), ...(start ? [start] : [])])].map((name): [string, string] => [name, site.templates.some((t) => templateName(t) === name) ? name : `${name} (not there any more)`])]} onChange={text('templates.default')} />}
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
        <Switch label="Fill in the date of the last change when saving" {...flag('content.autoUpdateDate', config.autoUpdateDate)} disabled={disabled} />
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
