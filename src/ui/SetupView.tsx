import { Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Collection } from '../core/astro';
import { frameworks, usesRelativeImages } from '../core/frameworks';
import { isInside } from '../core/paths';
import { plainPath } from '../core/settings';
import { type Images, newSettings, type Suggestion, suggestFolders, suggestImages, suggestionFor } from '../core/setup';
import type { SettingsInfo } from '../core/types';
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

/** A first frontmatter.json for a site that has none, one question at a time. */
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
      <p>This site is new to Front Matter. In a few steps you say where your pages and images are. Nothing in your site changes: only one file is added, <code>frontmatter.json</code>.</p>
      {error ? <p className="notice bad" role="alert">{error}</p> : loaded ? <Plan {...loaded} place={place} onDone={onDone} /> : <p className="hint" role="status">Looking at what is there…</p>}
    </main>
  );
}

const STEPS = ['Your site', 'Your pages', 'Your images', 'Ready'];

function Plan({ info, collections, place, onDone }: { info: SettingsInfo; collections: Collection[]; place: Ref; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [framework, setFramework] = useState(info.framework?.id ?? '');
  const [host, setHost] = useState('');
  const [folders, setFolders] = useState(() => suggestFolders(info, collections));
  const [chosen, setChosen] = useState(() => new Set(folders.filter((f) => f.likely).map((f) => f.path)));
  const [own, setOwn] = useState<Images | null>(null);
  const [extra, setExtra] = useState(folders.length > 0 ? '' : info.framework?.id === 'astro' ? 'src/content/blog' : 'content');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    // The next step starts at its title, also for who listens to the page.
    if (moved.current) {
      heading.current?.focus();
    }
  }, [step]);
  const to = (next: number) => {
    moved.current = true;
    setStep(next);
  };
  const local = place.owner === 'local';
  const where = local ? 'folder' : 'repository';
  const images = own ?? suggestImages(info, framework, !!info.astro && usesRelativeImages(info.astro.files));
  const picked = folders.filter((f) => chosen.has(f.path));
  const text = useMemo(
    () => newSettings(framework, info.framework?.folder === '' && info.framework.id === framework, folders.filter((f) => chosen.has(f.path)), images, host),
    [framework, folders, chosen, images, info, host],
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
  const titleOf = (id: string | undefined) => frameworks.find((f) => f.id === id)?.title;
  const title = titleOf(info.framework?.id);
  const count = info.folders.reduce((n, f) => n + f.count, 0);
  const last = step === STEPS.length - 1;

  return (
    <PickContext value={info.canPick ? { site: place, root: '' } : null}>
    <form
      className="stack wide"
      onSubmit={(e) => {
        e.preventDefault();
        if (!last) {
          return to(step + 1);
        }
        setBusy(true);
        setError('');
        saveSettings({ ...place, branch: info.branch }, info, text, 'Set up Front Matter').then(onDone, (x: Error) => (setError(x.message), setBusy(false)));
      }}
    >
      <ol className="steps" aria-label="Steps">
        {STEPS.map((name, i) => <li key={name} aria-current={i === step ? 'step' : undefined} className={i < step ? 'done' : undefined}><button type="button" disabled={i >= step} onClick={() => to(i)}><span>{i + 1}</span> {name}</button></li>)}
      </ol>
      <section className="sheet entry stack" aria-label={STEPS[step]}>
        {step === 0 && (
          <>
            <h2 ref={heading} tabIndex={-1}>{title ? `This looks like a site made with ${title}` : 'What is your site made with?'}</h2>
            <p>{count > 0 ? `There ${count === 1 ? 'is 1 page' : `are ${count} pages`} in it. ` : 'There are no pages in it yet. '}{title ? 'Is this right?' : 'If you don’t know, leave it at “Something else”.'}</p>
            <div className="pair">
              <Select label="Made with" value={framework} hint={title && `${title} was found in this ${where}.`} options={[['', 'Something else'], ...frameworks.map((f): [string, string] => [f.id, f.title])]} onChange={setFramework} />
              <Text label="Address of your site" type="url" placeholder="https://example.com" value={host} hint="If it is online. You can fill this in later." onChange={setHost} />
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <h2 ref={heading} tabIndex={-1}>Which folders have your pages?</h2>
            <p className="hint">{folders.length > 0 ? 'Each folder gets a form to fill in, with the fields its pages already use.' : 'No folders with Markdown pages were found. Add the one where they should go.'}</p>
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
            <div className="row bottom" onKeyDown={(e) => e.key === 'Enter' && plainPath(extra) && (e.preventDefault(), add())}>
              <div className="grow"><PathText label={folders.length > 0 ? 'Another folder' : 'Folder for your pages'} options={info.directories} placeholder="content/posts" value={extra} onChange={setExtra} /></div>
              <button type="button" className="button" disabled={!plainPath(extra)} onClick={add}><Plus size={14} /> Add</button>
            </div>
            {chosen.size === 0 && <p className="hint">Choose at least one folder to go on.</p>}
          </>
        )}
        {step === 2 && (
          <>
            <h2 ref={heading} tabIndex={-1}>Where do your images go?</h2>
            <p className="hint">Pictures you add to a page are saved in this folder. {!own && images.path && framework && `This is the usual one for ${titleOf(framework)}.`}</p>
            <div className="pair"><PathText label="Folder with images" options={info.directories} value={images.path} onChange={(path) => setOwn({ ...images, path })} /></div>
            <Switch label="Pages point to images from their own folder" hint="Such as ../../assets/photo.png. Astro needs this for images in src/assets. Not sure? Leave it as it is." checked={images.relative} onChange={(relative) => setOwn({ ...images, relative })} />
          </>
        )}
        {last && (
          <>
            <h2 ref={heading} tabIndex={-1}>Ready to start</h2>
            <dl className="facts">
              <dt>Made with</dt><dd>{titleOf(framework) ?? 'Something else'}</dd>
              {host && <><dt>Address</dt><dd>{host}</dd></>}
              <dt>Pages</dt><dd>{picked.map((f) => <span key={f.path}><strong>{f.title}</strong> <span className="page-path">{f.path}</span> <span className="hint">{f.fields.map((x) => x.title || x.name).join(', ')}</span></span>)}</dd>
              <dt>Images</dt><dd><span className="page-path">{images.path || 'the folder of the site itself'}</span></dd>
            </dl>
            <p className="hint">You can change all of this later, under Settings.</p>
            <details>
              <summary>Show frontmatter.json</summary>
              <pre className="result">{text}</pre>
            </details>
          </>
        )}
      </section>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {!info.canPush && <p className="notice bad">You have no write access to this repository, so you can’t save this.</p>}
      <div className="row">
        {step > 0 && <button type="button" className="button" disabled={busy} onClick={() => to(step - 1)}>Back</button>}
        <button className="button primary" disabled={busy || (step >= 1 && chosen.size === 0) || (last && !info.canPush)}>{!last ? 'Next' : busy ? 'Saving…' : local ? 'Save and start writing' : `Save frontmatter.json to ${info.branch}`}</button>
      </div>
    </form>
    </PickContext>
  );
}
