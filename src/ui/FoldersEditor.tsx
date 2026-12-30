import { Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { dirname, isInside, relative } from '../core/paths';
import { addTo, setAt, swapWithNext } from '../core/jsonc';
import { FOLDERS, ownFolders, ownTypes, plainPath, TYPES, workspacePath } from '../core/settings';
import { folderSetting, type Suggestion, suggestFolders, typeFor } from '../core/setup';
import { Extras, ItemButtons, PathText, Switch, Text } from './Form';
import { type PanelProps, Prefix } from './TypesEditor';

const KNOWN = ['title', 'path', 'contentTypes', 'excludeSubdir', 'filePrefix', 'previewPath', 'disableCreation', 'defaultLocale', 'locales'];

export function FoldersEditor({ info, raw, collections, elsewhere, disabled, onEdit }: PanelProps) {
  const folders = ownFolders(raw);
  const types = ownTypes(raw).map((t) => t.name).filter(Boolean);
  const [selected, setSelected] = useState(0);
  const root = dirname(info.path);
  const folder = folders[selected];
  const path = [FOLDERS, selected];
  const set = (key: string, value: unknown) => onEdit((t) => setAt(t, [...path, key], value));
  const names = [...new Set([...types, ...elsewhere.types.map((t) => t.name)])];
  const chosen = Array.isArray(folder?.contentTypes) ? (folder.contentTypes as string[]) : [];
  const directories = info.directories.filter((d) => isInside(root, d)).map((d) => (root ? relative(root, d) : d));
  const suggestions = suggestFolders(info, collections, root, [...folders.map((f) => plainPath(f.path)), ...elsewhere.folders.map((f) => (root && isInside(root, f.path) ? relative(root, f.path) : f.path))]).slice(0, 6);
  const add = (s: Suggestion) => {
    onEdit((t) => {
      // A content type that is there already, such as one made from the same collection.
      const type = typeFor(s, []);
      const there = names.includes(type.name);
      return addTo(there ? t : addTo(t, [TYPES], type), [FOLDERS], folderSetting(s, type.name));
    });
    setSelected(folders.length);
  };

  return (
    <div className="stack wide">
      {suggestions.length > 0 && (
        <div className="notice" role="group" aria-label="Folders with pages">
          These folders have pages, but are not part of the site here:
          <div className="row">{suggestions.map((s) => <button key={s.path} className="button" disabled={disabled} onClick={() => add(s)}><Plus size={14} /> {s.path}{s.count !== null && <span className="muted">{s.count}</span>}</button>)}</div>
        </div>
      )}
      <div className="data">
        <div>
          <ul className="entries" aria-label="Folders">
            {folders.map((f, i) => <li key={i}><button aria-pressed={i === selected} onClick={() => setSelected(i)}>{String(f.title || plainPath(f.path) || 'New folder')}</button></li>)}
          </ul>
          <button className="button" disabled={disabled} onClick={() => (onEdit((t) => addTo(t, [FOLDERS], { title: '', path: '' })), setSelected(folders.length))}><Plus size={14} /> Add</button>
          {elsewhere.folders.length > 0 && (
            <div className="elsewhere">
              <p className="hint"><Lock size={12} /> In other settings files:</p>
              <ul className="hint">{elsewhere.folders.map((f) => <li key={`${f.path}-${f.title}`}>{f.title} <span className="page-path">{f.path}</span></li>)}</ul>
            </div>
          )}
        </div>
        {folder ? (
          <section className="sheet entry stack" key={selected} aria-label={String(folder.title || 'New folder')}>
            <div className="row end">
              <ItemButtons
                name="folder"
                index={selected}
                count={folders.length}
                disabled={disabled}
                onMove={(by) => (onEdit((t) => swapWithNext(t, [FOLDERS], by === 1 ? selected : selected - 1)), setSelected(selected + by))}
                onDelete={() => (onEdit((t) => setAt(t, path, undefined)), setSelected(Math.max(0, selected - 1)))}
              />
            </div>
            <div className="pair">
              <Text label="Title" value={folder.title} disabled={disabled} onChange={(v) => set('title', v)} />
              <PathText label="Folder" options={directories} value={folder.path} disabled={disabled} placeholder="content/posts" onChange={(v) => set('path', v ? workspacePath(v) : '')} />
            </div>
            <div className="field" role="group" aria-label="Page types">
              <span className="label">Page types</span>
              {names.length === 0 ? <p className="hint">There are none yet. Add one under “Page types”.</p> : (
                <div className="checks">
                  {names.map((n) => (
                    <label key={n}>
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={chosen.includes(n)}
                        onChange={(e) => {
                          const next = e.target.checked ? [...chosen, n] : chosen.filter((x) => x !== n);
                          set('contentTypes', next.length > 0 ? next : undefined);
                        }}
                      />
                      {n}
                    </label>
                  ))}
                </div>
              )}
              <p className="hint">{chosen.length === 0 ? 'Without a choice, new pages can have any of them.' : chosen.length === 1 ? 'Pages here get this form.' : 'New pages get a choice between these.'}</p>
            </div>
            <Switch label="Also pages in subfolders" checked={!folder.excludeSubdir} disabled={disabled} onChange={(on) => set('excludeSubdir', on ? undefined : true)} />
            <Switch label="New pages can be made here" checked={!folder.disableCreation} disabled={disabled} onChange={(on) => set('disableCreation', on ? undefined : true)} />
            <div className="pair">
              <Text label="Address on the site" code placeholder="As under “Basics”" value={folder.previewPath} disabled={disabled} hint="Used when the page type has none." onChange={(v) => set('previewPath', v || undefined)} />
              <Prefix value={folder.filePrefix} inherit="As under “Basics”" disabled={disabled} onChange={(v) => set('filePrefix', v)} />
            </div>
            {!!folder.defaultLocale && <p className="hint">These pages have translations. Which languages there are, is under “Languages”.</p>}
            <Extras value={folder} known={KNOWN} />
          </section>
        ) : <p className="hint">Add the folders that have the pages of your site.</p>}
      </div>
    </div>
  );
}
