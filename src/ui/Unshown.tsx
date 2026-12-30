// Folders that look like pages of the site and are not in its settings, so that nobody sees
// them here. Asked about where someone would look for them.

import { useEffect, useMemo, useState } from 'react';
import { addTo } from '../core/jsonc';
import { dirname, isInside, relative } from '../core/paths';
import { FOLDERS, ownTypes, readSettings, TYPES } from '../core/settings';
import { folderSetting, type Suggestion, suggestFolders, typeFor } from '../core/setup';
import type { SettingsInfo, Site } from '../core/types';
import { type ApiError, getSettings, saveSettings } from './api';
import { Confirm } from './Confirm';
import { Select } from './Form';
import { collectionsOf } from './SettingsView';
import { store, stored } from './site';

interface Props {
  site: Site;
  /** Changes to the settings wait to be saved: those go first. */
  waiting: boolean;
  onSettings: (path: string, text: string) => Promise<void>;
}

const keyOf = (site: Site) => `not-a-page-folder:${site.repo}`;
const takenOf = (site: Site, root: string) => site.config.folders.map((f) => (root && isInside(root, f.path) ? relative(root, f.path) : f.path));

export function Unshown({ site, waiting, onSettings }: Props) {
  const [found, setFound] = useState<Suggestion[]>([]);
  const [no, setNo] = useState<string[]>(() => stored(keyOf(site), []));
  const [adding, setAdding] = useState<Suggestion | null>(null);
  const folders = site.config.folders.map((f) => f.path).join('\n');
  useEffect(() => {
    if (!site.canPush) {
      return;
    }
    let current = true;
    void (async () => {
      const info = await getSettings(site);
      const root = dirname(info.path);
      const all = info.text ? suggestFolders(info, await collectionsOf(info), root, takenOf(site, root)) : [];
      if (current) {
        // Only what is quite sure: a folder with a README is no part of the site.
        setFound(all.filter((s) => s.likely && s.count));
      }
    })().catch(() => {});
    return () => {
      current = false;
    };
  }, [site.repo, site.branch, folders]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = found.filter((s) => !no.includes(s.path));
  const forget = (path: string) => {
    const next = [...no, path];
    store(keyOf(site), next);
    setNo(next);
  };
  return (
    <>
      {left.slice(0, 2).map((s) => (
        <div key={s.path} className="notice row wrap" role="group" aria-label={`Pages in ${s.path}`}>
          <span className="grow">{s.count === 1 ? '1 page' : `${s.count} pages`} in <code>{s.path}</code> {s.count === 1 ? 'isn’t' : 'aren’t'} shown here.</span>
          <button className="button" onClick={() => setAdding(s)}>Add this folder…</button>
          <button className="link" onClick={() => forget(s.path)}>No, leave it out</button>
        </div>
      ))}
      {adding && <AddFolder site={site} folder={adding} waiting={waiting} onSettings={onSettings} onClose={() => setAdding(null)} />}
    </>
  );
}

function AddFolder({ site, folder: s, waiting, onSettings, onClose }: Props & { folder: Suggestion; onClose: () => void }) {
  const types = site.config.contentTypes.map((t) => t.name);
  const made = useMemo(() => typeFor(s, types), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  // A page type with nearly the same fields is most likely meant for these pages too.
  const near = site.config.contentTypes.find((t) => s.fields.length > 1 && s.fields.every((f) => t.fields?.some((x) => x.name === f.name)));
  const [type, setType] = useState(near?.name ?? '');
  return (
    <Confirm title={`Add “${s.path}”`} action="Add" onClose={onClose} onConfirm={async () => {
      if (waiting) {
        throw new Error('You have changes under Site settings that are not saved. Save those first.');
      }
      // Read again, so that a change someone made in the meantime is not undone.
      const info: SettingsInfo = await getSettings(site);
      const own = ownTypes(readSettings(info.text) ?? {}).map((t) => t.name);
      const next = type ? null : typeFor(s, [...types, ...own]);
      const text = addTo(next ? addTo(info.text, [TYPES], next) : info.text, [FOLDERS], folderSetting(s, next?.name ?? type));
      try {
        await saveSettings(site, info, text);
      } catch (e) {
        throw (e as ApiError).status === 409 ? new Error('Someone changed the settings at the same time. Try it again.') : e;
      }
      await onSettings(info.path, text);
    }}>
      <p>Its pages are listed under Pages from then on. The pages themselves stay as they are.</p>
      <Select label="The form of these pages" value={type} options={[['', `A new page type, “${made.name}”`], ...types.map((t): [string, string] => [t, `As “${t}”`])]} onChange={setType} />
      {!type && <p className="hint">With the fields {s.from === 'astro' ? 'of your Astro collection' : 'these pages have'}: {made.fields.map((f) => f.title || f.name).join(', ')}. You can change that under Site settings → Page types.</p>}
    </Confirm>
  );
}
