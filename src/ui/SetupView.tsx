import { Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { type Advice, applyAdvice } from '../core/advise';
import type { Collection } from '../core/astro';
import { frameworks, usesRelativeImages } from '../core/frameworks';
import { isInside } from '../core/paths';
import { ownFolders, plainPath, readSettings } from '../core/settings';
import { type Images, newSettings, type Suggestion, suggestFolders, suggestImages, suggestionFor } from '../core/setup';
import type { SettingsInfo } from '../core/types';
import { Advise } from './Advise';
import { getSettings, type Ref, saveSettings } from './api';
import { PathText, Select, Switch, Text } from './Form';
import { PickContext } from './pick';
import { collectionsOf } from './SettingsView';
import { Origin } from './TypesEditor';

interface Props {
  place: Ref;
  onDone: () => void;
  onLeave: () => void;
}

/** A first frontmatter.json for a site that has none, filled in with what was found, on one page. */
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

  const local = owner === 'local';
  // The name of a folder ends with what tells it apart from another with the same name.
  const name = local ? repo.replace(/-[0-9a-f]{8}$/, '') : repo;
  return (
    <main className="list setup">
      <div className="list-head"><h1>Set up {name}</h1><button className="button" onClick={onLeave}>{local ? 'Choose another site' : 'Choose another repository'}</button></div>
      <p>This site is new to Front Matter. Nothing in it changes: only one file is added, <code>frontmatter.json</code>. You can change all of this later, under Site settings.</p>
      {error ? <p className="notice bad" role="alert">{error}</p> : loaded ? <Plan {...loaded} place={place} onDone={onDone} /> : <p className="hint" role="status">Looking at what is there…</p>}
    </main>
  );
}

function Plan({ info, collections, place, onDone }: { info: SettingsInfo; collections: Collection[]; place: Ref; onDone: () => void }) {
  const [framework, setFramework] = useState(info.framework?.id ?? '');
  const [host, setHost] = useState(info.about?.address ?? '');
  const [advice, setAdvice] = useState<Advice[]>([]);
  const [folders, setFolders] = useState(() => suggestFolders(info, collections));
  const [chosen, setChosen] = useState(() => new Set(folders.filter((f) => f.likely).map((f) => f.path)));
  const [own, setOwn] = useState<Images | null>(null);
  const [extra, setExtra] = useState(folders.length > 0 ? '' : info.framework?.id === 'astro' ? 'src/content/blog' : 'content');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const local = place.owner === 'local';
  const where = local ? 'folder' : 'repository';
  const images = own ?? suggestImages(info, framework, !!info.astro && usesRelativeImages(info.astro.files));
  const found = useMemo(
    () => newSettings(framework, info.framework?.folder === '' && info.framework.id === framework, folders.filter((f) => chosen.has(f.path)), images, host),
    [framework, folders, chosen, images, info, host],
  );
  const sources = useMemo(() => [{ path: info.path, text: found }], [info, found]);
  const text = useMemo(() => applyAdvice(sources, advice)[0].text, [sources, advice]);
  const ready = ownFolders(readSettings(text) ?? {}).length > 0;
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
  const titleOf = (id: string | undefined) => frameworks.find((f) => f.id === id)?.title;
  const title = titleOf(info.framework?.id);
  const count = info.folders.reduce((n, f) => n + f.count, 0);

  return (
    <PickContext value={info.canPick ? { site: place, root: '' } : null}>
    <form
      className="stack wide"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        saveSettings({ ...place, branch: info.branch }, info, text, 'Set up Front Matter').then(onDone, (x: Error) => (setError(x.message), setBusy(false)));
      }}
    >
      <h2>{count > 0 || title ? 'We looked at your site. Is this right?' : 'Tell us about your site'}</h2>
      <section className="sheet entry stack" aria-label="Your pages">
        <div><h3>Your pages</h3><p className="hint">{count === 0 && folders.length > 0 ? 'There are no pages yet. These are the folders your site has a template for.' : folders.length > 0 ? `${count === 1 ? '1 page was' : `${count} pages were`} found. Choose the folders you want to write in. Each gets a form with the fields its pages already use.` : 'No folders with Markdown pages were found. Add the one where they should go.'}</p></div>
        <ul className="choices">
          {folders.map((s) => (
            <li key={s.path}>
              <label>
                <input type="checkbox" checked={chosen.has(s.path)} onChange={(e) => toggle(s, e.target.checked)} />
                <span className="stack tight">
                  <span className="row wrap"><strong>{s.title}</strong>{s.count !== null && <span className="muted">{s.count === 0 ? 'no pages yet' : `${s.count} ${s.count === 1 ? 'page' : 'pages'}`}</span>}<span className="page-path">{s.path}</span></span>
                  <Origin suggestion={s} />
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="row bottom" onKeyDown={(e) => e.key === 'Enter' && plainPath(extra) && (e.preventDefault(), add())}>
          <div className="grow"><PathText label={folders.length > 0 ? 'Another folder' : 'Folder for your pages'} options={info.directories} placeholder="content/posts" value={extra} onChange={setExtra} /></div>
          <button type="button" className="button" disabled={!plainPath(extra)} onClick={add}><Plus size={14} /> Add</button>
        </div>
        {!ready && <p className="hint">Choose at least one folder to go on.</p>}
      </section>
      <Advise place={{ ...place, branch: info.branch }} subject={{ info, collections, sources, first: true }} onChosen={setAdvice} />
      <section className="sheet entry stack" aria-label="Your images">
        <div><h3>Your images</h3><p className="hint">Pictures you add to a page are saved in this folder. {!own && images.path && framework && `This is the usual one for ${titleOf(framework)}.`}</p></div>
        <div className="pair"><PathText label="Folder with images" options={info.directories} value={images.path} onChange={(path) => setOwn({ ...images, path })} /></div>
        <Switch label="Pages point to images from their own folder" hint="Such as ../../assets/photo.png. Astro needs this for images in src/assets. Not sure? Leave it as it is." checked={images.relative} onChange={(relative) => setOwn({ ...images, relative })} />
      </section>
      <section className="sheet entry stack" aria-label="Your site">
        <h3>Your site</h3>
        <div className="pair">
          <Select label="Made with" value={framework} hint={title ? `${title} was found in this ${where}.` : 'If you don’t know, leave it at “Something else”.'} options={[['', 'Something else'], ...frameworks.map((f): [string, string] => [f.id, f.title])]} onChange={setFramework} />
          <Text label="Address of your site" type="url" placeholder="https://example.com" value={host} hint="If it is online. You can fill this in later." onChange={setHost} />
        </div>
      </section>
      <details>
        <summary>Show frontmatter.json</summary>
        <pre className="result">{text}</pre>
      </details>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!info.canPush && <p className="notice bad">You have no write access to this repository, so you can’t save this.</p>}
      <div className="row">
        <button className="button primary" disabled={busy || !ready || !info.canPush}>{busy ? 'Saving…' : local ? 'Looks good, start writing' : `Save frontmatter.json to ${info.branch}`}</button>
      </div>
    </form>
    </PickContext>
  );
}
