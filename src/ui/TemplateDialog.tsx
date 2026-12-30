// Keep a page as something to start others with: a file in the folder for templates.

import { useState } from 'react';
import { asTemplate } from '../core/create';
import { clean } from '../core/media';
import { basename, extname, join } from '../core/paths';
import type { ContentType, FrontMatterData, Site } from '../core/types';
import { type ApiError, getPage, saveFiles } from './api';
import { Confirm } from './Confirm';
import { Switch } from './Form';

/** What a template is called: its file name, without the ending. */
export const templateName = (path: string) => basename(path).replace(/\.[^.]+$/, '');

interface Props {
  site: Site;
  path: string;
  type: ContentType;
  data: FrontMatterData;
  body: string;
  onSaved: (name: string) => void;
  onClose: () => void;
}

export function TemplateDialog({ site, path, type, data, body, onSaved, onClose }: Props) {
  const [name, setName] = useState('');
  const [whole, setWhole] = useState(true);
  const file = clean(name) ? join(site.config.templatesFolder, `${clean(name)}.${extname(path)}`) : null;
  // On a Mac or Windows computer, two names that only differ in capitals are one file.
  const there = site.templates.find((t) => t.toLowerCase() === file?.toLowerCase());
  return (
    <Confirm
      title="Make a template of this page" action={there ? 'Replace it' : 'Make it'} onClose={onClose}
      onConfirm={async () => {
        if (!file) {
          throw new Error('Give it a name with at least one letter or number.');
        }
        const target = there ?? file;
        try {
          await saveFiles(site, [{ path: target, baseSha: there ? (await getPage(site, there)).sha : null, content: asTemplate(data, whole ? body : '', type, site.config) }], `Add the template ${name.trim()}`);
        } catch (e) {
          throw (e as ApiError).status === 409 ? new Error('There is a file with this name already. Choose another name.') : e;
        }
        onSaved(templateName(target));
      }}
    >
      <p>New pages can then start as a copy of it, with their own title, address and dates.</p>
      <label className="field">Name<input value={name} placeholder="Such as Recipe" onChange={(e) => setName(e.target.value)} autoFocus /></label>
      <Switch label="With its text" hint="Without it, only what is filled in at the fields is kept." checked={whole} onChange={setWhole} />
      {there ? <p className="notice">There is a template “{templateName(there)}” already. This takes its place.</p> : file && <p className="hint">The file will be <code>{file}</code></p>}
    </Confirm>
  );
}
