import { useEffect, useRef, useState } from 'react';
import { expandFields } from '../core/config';
import { newFields, newFile, newPath, typesFor } from '../core/create';
import { parseFile } from '../core/frontmatter';
import { join } from '../core/paths';
import type { Site } from '../core/types';
import { getPage } from './api';

interface Props {
  site: Site;
  /** Every page there is, including new ones that are not saved yet. */
  paths: string[];
  folder: string;
  onClose: () => void;
  onCreate: (path: string, text: string) => void;
}

export function NewPage({ site, paths, folder: wanted, onClose, onCreate }: Props) {
  const { config } = site;
  const folders = config.folders.filter((f) => !f.disableCreation && !f.path.includes('*'));
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  const [folderIndex, setFolderIndex] = useState(() => Math.max(0, folders.findIndex((f) => `${f.title}${f.locale ? ` (${f.locale})` : ''}` === wanted)));
  const [typeName, setTypeName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => ref.current?.showModal(), []);

  const folder = folders[folderIndex];
  const types = folder ? typesFor(folder, config) : [];
  const type = types.find((t) => t.name === typeName) ?? types[0];
  let path = '';
  let problem = '';
  if (folder && type && title.trim()) {
    try {
      path = newPath(title.trim(), folder, type, config, paths);
      problem = paths.includes(path) ? 'There already is a page with this name.' : '';
    } catch (e) {
      problem = (e as Error).message;
    }
  }

  const create = async () => {
    try {
      const template = type.template ? parseFile((await getPage(site, join(config.root, type.template.replace('[[workspace]]', '')) ?? '')).text) : null;
      const fields = newFields(title.trim(), { ...type, fields: expandFields(type.fields, config) }, path, config, template?.data);
      onCreate(path, newFile(fields, template?.body.trimStart() ?? '', config));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <dialog ref={ref} onClose={onClose} aria-label="New page">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h2>New page</h2>
        {!folder ? (
          <p>This site has no folder where new pages may be made. That is set in frontmatter.json.</p>
        ) : (
          <>
            <label className="field">Title<input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
            {folders.length > 1 && (
              <label className="field">Folder<select value={folderIndex} onChange={(e) => setFolderIndex(Number(e.target.value))}>{folders.map((f, i) => <option key={f.path + f.locale} value={i}>{f.title}{f.locale ? ` (${f.locale})` : ''}</option>)}</select></label>
            )}
            {types.length > 1 && (
              <label className="field">Type<select value={type.name} onChange={(e) => setTypeName(e.target.value)}>{types.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>
            )}
            {(problem || error) ? <p className="hint bad" role="alert">{problem || error}</p> : path && <p className="page-path">{path}</p>}
          </>
        )}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          {folder && <button className="button primary" disabled={!path || !!problem}>Create</button>}
        </div>
      </form>
    </dialog>
  );
}
