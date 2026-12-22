import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Collection } from '../core/astro';
import { frameworks, usesRelativeImages } from '../core/frameworks';
import { isInside } from '../core/paths';
import { plainPath } from '../core/settings';
import { type Images, newSettings, type Suggestion, suggestFolders, suggestImages, suggestionFor } from '../core/setup';
import type { SettingsInfo } from '../core/types';
import { getSettings, type Ref, saveSettings } from './api';
import { PathText, Select, Switch } from './Form';
import { collectionsOf } from './SettingsView';
import { Origin } from './TypesEditor';

interface Props {
  place: Ref;
  onDone: () => void;
  onLeave: () => void;
}

/** A first frontmatter.json for a repository that has none. */
export function SetupView({ place, onDone, onLeave }: Props) {
  const [loaded, setLoaded] = useState<{ info: SettingsInfo; collections: Collection[] } | null>(null);
  const [error, setError] = useState('');
  const { owner, repo, branch } = place;
  useEffect(() => {
    let current = true;
    getSettings({ owner, repo, branch })
      .then(async (info) => ({ info, collections: await collectionsOf(info) }))
      .then((l) => current && setLoaded(l), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [owner, repo, branch]);

  return (
    <main className="list setup">
      <div className="list-head"><h1>Set up {repo}</h1><button className="button" onClick={onLeave}>Choose another repository</button></div>
      <p>There is no frontmatter.json in this repository yet. That file says where your pages are and which fields they have. The VS Code extension uses the same file.</p>
      {error ? <p className="notice bad" role="alert">{error}</p> : loaded ? <Plan {...loaded} place={place} onDone={onDone} /> : <p className="hint" role="status">Looking at what is there…</p>}
    </main>
  );
}

function Plan({ info, collections, place, onDone }: { info: SettingsInfo; collections: Collection[]; place: Ref; onDone: () => void }) {
  const [framework, setFramework] = useState(info.framework?.id ?? '');
  const [folders, setFolders] = useState(() => suggestFolders(info, collections));
  const [chosen, setChosen] = useState(() => new Set(folders.filter((f) => f.likely).map((f) => f.path)));
  const [own, setOwn] = useState<Images | null>(null);
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const images = own ?? suggestImages(info, framework, !!info.astro && usesRelativeImages(info.astro.files));
  const text = useMemo(
    () => newSettings(framework, info.framework?.folder === '' && info.framework.id === framework, folders.filter((f) => chosen.has(f.path)), images),
    [framework, folders, chosen, images, info],
  );
  const toggle = (s: Suggestion, on: boolean) => setChosen((c) => new Set(on ? [...c, s.path] : [...c].filter((p) => p !== s.path)));
  const add = () => {
    const path = plainPath(extra);
    if (path && !folders.some((f) => f.path === path)) {
      setFolders((f) => [...f, suggestionFor(path, info.folders.filter((x) => x.path === path || isInside(path, x.path)).flatMap((x) => x.heads))]);
    }
    if (path) {
      setChosen((c) => new Set([...c, path]));
    }
    setExtra('');
  };
  const title = frameworks.find((f) => f.id === info.framework?.id)?.title;

  return (
    <form
      className="stack wide"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        saveSettings({ ...place, branch: info.branch }, info, text, 'Set up Front Matter').then(onDone, (x: Error) => (setError(x.message), setBusy(false)));
      }}
    >
      <section className="sheet entry stack" aria-label="Pages">
        <h2>Which folders have your pages?</h2>
        {folders.length === 0 && <p className="hint">No folders with Markdown pages were found. Add the one where they should go.</p>}
        <ul className="choices">
          {folders.map((s) => (
            <li key={s.path}>
              <label>
                <input type="checkbox" checked={chosen.has(s.path)} onChange={(e) => toggle(s, e.target.checked)} />
                <span className="stack tight">
                  <span className="row"><strong>{s.title}</strong><span className="page-path">{s.path}</span>{s.count !== null && <span className="muted">{s.count} {s.count === 1 ? 'page' : 'pages'}</span>}</span>
                  <Origin suggestion={s} />
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="row bottom">
          <div className="grow"><PathText label="Another folder" options={info.directories} placeholder="content/posts" value={extra} onChange={setExtra} /></div>
          <button type="button" className="button" disabled={!plainPath(extra)} onClick={add}><Plus size={14} /> Add</button>
        </div>
      </section>
      <section className="sheet entry stack" aria-label="The site">
        <h2>The site</h2>
        <div className="pair">
          <Select label="Made with" value={framework} hint={title && `${title} was found in this repository.`} options={[['', 'Something else'], ...frameworks.map((f): [string, string] => [f.id, f.title])]} onChange={setFramework} />
          <PathText label="Folder with images" options={info.directories} value={images.path} onChange={(path) => setOwn({ ...images, path })} />
        </div>
        <Switch label="Pages point to images from their own folder" hint="Such as ../../assets/photo.png. Astro needs this for images in src/assets." checked={images.relative} onChange={(relative) => setOwn({ ...images, relative })} />
      </section>
      <details>
        <summary>Show frontmatter.json</summary>
        <pre className="result">{text}</pre>
      </details>
      <p className="hint">You can change all of this later, under Settings.</p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!info.canPush && <p className="notice bad">You have no write access to this repository, so you can’t save this.</p>}
      <div><button className="button primary" disabled={busy || !info.canPush || chosen.size === 0}>{busy ? 'Saving…' : `Save frontmatter.json to ${info.branch}`}</button></div>
    </form>
  );
}
