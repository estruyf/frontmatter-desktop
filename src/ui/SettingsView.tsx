import { Blocks, Braces, Captions, CreditCard, FileText, FolderTree, GitPullRequest, Image, Languages, ListChecks, Search, SlidersHorizontal, SunMoon, Settings as Cog, Sparkles, Terminal, WandSparkles as Wand } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { type Advice, applyAdvice } from '../core/advise';
import type { Collection } from '../core/astro';
import { LANGUAGES } from '../core/languages';
import { dirname, isInside, join } from '../core/paths';
import { changedLines, FIELD_GROUPS, findProblems, FOLDERS, originOf, type Problem, ownFolders, ownTypes, MEDIA_TYPES, plainPath, readSettings, SCRIPTS, TYPES, whatIsBroken } from '../core/settings';
import type { SettingsInfo, Site } from '../core/types';
import { Advise } from './Advise';
import { AiSettings, useAi } from './ai';
import { AllSettings } from './AllSettings';
import { type ApiError, getSettings, saveSettings } from './api';
import { BlocksEditor } from './BlocksEditor';
import { CardsEditor } from './CardsEditor';
import { describeChanges } from '../core/describe';
import { FieldWorldContext, worldOf } from './fieldWorld';
import { FoldersEditor } from './FoldersEditor';
import { Diff } from './Form';
import { GeneralEditor } from './GeneralEditor';
import { ImagesEditor } from './ImagesEditor';
import { LanguagesEditor } from './LanguagesEditor';
import { JsonEditor } from './JsonEditor';
import { MediaTypesEditor } from './MediaTypesEditor';
import { PickContext } from './pick';
import { ScriptsEditor } from './ScriptsEditor';
import { ReviewSettings } from './ReviewSettings';
import { APP_PARTS } from './AppSettings';
import { useSections } from './sections';
import { type Elsewhere, type PanelProps, TypesEditor } from './TypesEditor';

/** The settings that are open, kept while looking at other parts of the site. */
export interface OpenSettings {
  info: SettingsInfo;
  /** The main settings file, with the changes made here. */
  text: string;
  /** The same for the other files, by path, once they are changed. */
  others?: Record<string, string>;
  /** The file the screens show; the main one when not set. */
  file?: string;
  /** The code of scripts that was changed and not saved, by path. */
  scripts?: Record<string, ScriptEdit>;
}

export interface ScriptEdit {
  sha: string | null;
  text: string;
}

interface Props {
  site: Site;
  open: OpenSettings | null;
  setOpen: (change: (o: OpenSettings | null) => OpenSettings | null) => void;
  panel?: string;
  onPanel: (panel: string) => void;
  /** Resolves when the site uses the new settings. */
  onSaved: (path: string, text: string) => Promise<void>;
  /** The settings of the app itself, which are in no file of the site. */
  app: React.ReactNode;
  nonce: string;
  /** To the screen where snippets are made. */
  onSnippets: () => void;
}

/** `key`: the setting the screen is about, which decides the file that it changes. */
export const PANELS = [
  { id: 'general', group: 'Your site', label: 'Basics', icon: Cog, hint: 'The address of your site, and how dates and new pages work.', key: '' },
  { id: 'images', group: 'Your site', label: 'Images', icon: Image, hint: 'Where images go, and what happens to one that is added.', key: '' },
  { id: 'reviews', group: 'Your site', label: 'Reviews', icon: GitPullRequest, hint: 'Whether someone looks at changes before they are online.', key: 'frontMatter.git.review' },
  { id: 'ai', group: 'Your site', label: 'AI assistant', icon: Sparkles, hint: 'Which AI tool helps you with titles, descriptions and texts.', key: '' },
  { id: 'advise', group: 'Your site', label: 'Improve with AI', icon: Wand, hint: 'Suggestions for your page types, fields and folders. Nothing changes until you save.', key: '' },
  { id: 'types', group: 'Your pages', label: 'Page types', icon: FileText, hint: 'The form next to a page. Each kind of page, such as a post or a recipe, can have its own fields.', key: TYPES },
  { id: 'blocks', group: 'Your pages', label: 'Blocks', icon: Blocks, hint: 'Fields that belong together and are used more than once, such as a quote or a step of a recipe.', key: FIELD_GROUPS },
  { id: 'folders', group: 'Your pages', label: 'Folders', icon: FolderTree, hint: 'The folders your pages are in. A folder that is not here, is not shown under Pages.', key: FOLDERS },
  { id: 'languages', group: 'Your pages', label: 'Languages', icon: Languages, hint: 'For a site with more than one language: which ones, and where their pages go.', key: LANGUAGES },
  { id: 'media', group: 'Your pages', label: 'Image details', icon: Captions, hint: 'What you can fill in for an image, a video or another file under Media, such as who took the picture.', key: MEDIA_TYPES },
  { id: 'cards', group: 'Your pages', label: 'Cards', icon: CreditCard, hint: 'What a page shows in the list under Pages, and the scripts on it.', key: '' },
  { id: 'scripts', group: 'Advanced', label: 'Scripts', icon: Terminal, hint: 'Small programs that do something with your pages or images, at the press of a button.', key: '' },
  { id: 'all', group: 'Advanced', label: 'All settings', icon: SlidersHorizontal, hint: 'Everything Front Matter knows. You need this only for something special.', key: '' },
  // A screen of its own: it belongs to the app and not to the site.
  { id: 'app', group: '', label: 'App preferences', icon: SunMoon, hint: 'Only for you, on this computer.', key: '' },
  // Not one of the forms, but all of them at once: the switch at the top shows it.
  { id: 'json', group: '', label: 'JSON', icon: Braces, hint: 'The settings as they are in the file. Comments and trailing commas are fine. What you change here is in the forms too.', key: '' },
] as const;
const EDITORS = { general: GeneralEditor, images: ImagesEditor, blocks: BlocksEditor, reviews: ReviewSettings, folders: FoldersEditor, languages: LanguagesEditor, types: TypesEditor, media: MediaTypesEditor, cards: CardsEditor, scripts: ScriptsEditor };

/** Forms with sections, which are listed under their name. The others are lists of what someone made. */
const LONG = ['general', 'images', 'cards', 'all'];

export function SettingsView({ site, open, setOpen, panel: wanted, onPanel, onSaved, app, nonce, onSnippets }: Props) {
  const shown = PANELS.find((p) => p.id === wanted) ?? PANELS[0];
  const panel = shown.id;
  const asJson = panel === 'json';
  /** A screen of its own, with its own list next to it. */
  const alone = panel === 'app';
  /** The form to go back to from the JSON, which begins at the same setting. */
  const [form, setForm] = useState('general');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  /** A save was tried with something missing. Counted, to go to the list each time. */
  const [tried, setTried] = useState(false);
  const [pointed, setPointed] = useState(0);
  const notice = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const sections = useSections(body, !!open && (alone || LONG.includes(panel)), panel);
  // A long list scrolls by itself, so that the one in view is in the list too.
  useEffect(() => {
    const [list, item] = [nav.current, nav.current?.querySelector<HTMLElement>('[aria-current="location"]')];
    if (list && item) {
      const [a, b] = [list.getBoundingClientRect(), item.getBoundingClientRect()];
      list.scrollTop += b.top < a.top ? b.top - a.top - 40 : b.bottom > a.bottom ? b.bottom - a.bottom + 40 : 0;
    }
  }, [sections.inView, sections.names]);
  const [attempt, setAttempt] = useState(0);
  const [collections, setCollections] = useState<Collection[]>([]);

  useEffect(() => {
    if (open) {
      return;
    }
    let current = true;
    setError('');
    getSettings(site).then((info) => current && setOpen(() => ({ info, text: info.text })), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [attempt, !open]); // eslint-disable-line react-hooks/exhaustive-deps

  const info = open?.info;
  useEffect(() => {
    let current = true;
    void collectionsOf(info).then((c) => current && setCollections(c));
    return () => {
      current = false;
    };
  }, [info]);

  // The files a setting can be in: the main one, and the ones it extends. A file under
  // .frontmatter/config holds one item and no settings by name, so it is not one of them.
  const files = useMemo(() => (info ? [{ path: info.path, sha: info.sha, saved: info.text }, ...(info.others ?? []).filter((o) => o.kind === 'extends').map((o) => ({ path: o.path, sha: o.sha as string | null, saved: o.text }))] : []), [info]);
  // As JSON those can be changed as well: it is their whole text.
  const all = useMemo(() => [...files, ...(info?.others ?? []).filter((o) => o.kind === 'split').map((o) => ({ path: o.path, sha: o.sha as string | null, saved: o.text }))], [files, info]);
  const textOf = (path: string) => (open && path !== info?.path ? (open.others?.[path] ?? all.find((f) => f.path === path)?.saved ?? '') : (open?.text ?? ''));
  const sources = useMemo(() => files.map((f) => ({ path: f.path, text: textOf(f.path), raw: readSettings(textOf(f.path)) ?? {} })), [files, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // The file this screen changes: the one that has these settings, so nobody has to know which.
  const holders = shown.key ? sources.filter((s) => s.raw[shown.key] !== undefined).map((s) => s.path) : [];
  const file = asJson ? (all.find((f) => f.path === open?.file)?.path ?? info?.path ?? '') : open?.file && holders.includes(open.file) ? open.file : ((shown.key && originOf(sources, shown.key)?.path) || (info?.path ?? ''));
  const current = open ? textOf(file) : '';
  const raw = useMemo(() => (open ? readSettings(current) : null), [open, current]);
  const elsewhere = useMemo((): Elsewhere => {
    const own = info ? readSettings(files.find((f) => f.path === file)?.saved ?? info.text) ?? {} : {};
    const root = info ? dirname(info.path) : '';
    const has = (all: unknown[], name: unknown) => all.includes(name);
    const folders = ownFolders(own).map((f) => join(root, plainPath(f.path)) ?? '');
    // Without any, the site has Front Matter's own content type, which is in no file.
    const builtIn = ownTypes(own).length === 0 && site.config.contentTypes.length === 1 && site.config.contentTypes[0].name === 'default';
    return {
      types: builtIn ? [] : site.config.contentTypes.filter((t) => !has(ownTypes(own).map((x) => x.name), t.name)),
      folders: site.config.folders.filter((f) => !folders.some((p) => p === f.path || (f.locale && isInside(p, f.path)))),
    };
  }, [info, site.config, file, files]);
  const problems = useMemo(() => {
    const root = info ? dirname(info.path) : '';
    const known = [...elsewhere.types.map((t) => t.name), ...sources.flatMap((s) => ownTypes(s.raw).map((t) => t.name))];
    // The file that is shown, and every other one that a save would change.
    const broken = all.filter((f) => textOf(f.path) !== f.saved).flatMap((f): Problem[] => {
      const wrong = whatIsBroken(textOf(f.path));
      return wrong ? [{ serious: true, text: `${f.path}, line ${wrong.line}: ${wrong.text}.` }] : [];
    });
    return [...broken, ...sources
      .filter((s) => s.path === file || textOf(s.path) !== files.find((f) => f.path === s.path)?.saved)
      .flatMap((s) => findProblems(s.raw, known, (f) => !f || info!.directories.includes(join(root, f) ?? '')))];
  }, [sources, file, info, elsewhere, all, open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (pointed > 0) {
      notice.current?.focus();
    }
  }, [pointed]);
  // All is filled in: what is added after this starts without a warning again.
  const complete = !problems.some((p) => p.serious);
  useEffect(() => {
    if (complete) {
      setTried(false);
    }
  }, [complete]);

  const toJson = () => {
    setForm(panel);
    setTried(false);
    setSearch('');
    // The file of this form, which is not always the main one.
    setOpen((o) => o && { ...o, file });
    onPanel('json');
  };
  const heading = (more?: React.ReactNode) => (
    <div className="list-head">
      <h1>{alone ? shown.label : 'Site settings'}</h1>
      {more}
      {panel !== 'app' && <div className="switcher" role="group" aria-label="Show the settings as">
        <button aria-pressed={!asJson} onClick={() => asJson && onPanel(form)}><ListChecks size={15} aria-hidden /> Form</button>
        <button aria-pressed={asJson} onClick={() => !asJson && toJson()}><Braces size={15} aria-hidden /> JSON</button>
      </div>}
    </div>
  );
  if (error && !open) {
    return <main className="list">{heading()}<div className="notice bad" role="alert">{error} <button className="link" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div></main>;
  }
  if (!open || !info) {
    return <main className="list">{heading()}<p className="hint" role="status">Opening…</p></main>;
  }
  if (!raw && !asJson) {
    return <main className="list">{heading()}<div className="notice bad row wrap" role="alert"><span className="grow">{file} is not valid JSON, so there is no form for it.</span><button className="button" onClick={toJson}>Fix it in the JSON</button></div>{file !== info.path && <button className="button" onClick={() => setOpen((o) => o && { ...o, file: undefined })}>Back to {info.path}</button>}</main>;
  }

  const changed = all.filter((f) => textOf(f.path) !== f.saved).map((f) => ({ ...f, text: textOf(f.path) }));
  const dirty = changed.length > 0;
  const serious = problems.filter((p) => p.serious);
  // What was just added is empty, which is no mistake: only when it is about to be saved.
  // In the JSON, the line under it already says what is wrong while someone types.
  const said = problems.filter((p) => tried || (!asJson && !p.unfinished));
  const wrong = said.filter((p) => p.serious);
  const save = async () => {
    // One after the other: when one is refused, the ones before it are saved and say so.
    for (const f of changed) {
      const { sha } = await saveSettings(site, f, f.text);
      setOpen((o) => o && { ...o, info: f.path === o.info.path ? { ...o.info, sha, text: f.text } : { ...o.info, others: o.info.others?.map((x) => (x.path === f.path ? { ...x, sha, text: f.text } : x)) } });
    }
    setStatus('Saved.');
    await onSaved(info.path, textOf(info.path)).catch(() => setStatus('Saved. Reload this page to use the new settings.'));
  };
  const reload = () => {
    if (!dirty || confirm('Load the settings again, and lose your changes?')) {
      setStatus('');
      setOpen(() => null);
    }
  };
  const Editor = panel in EDITORS ? EDITORS[panel as keyof typeof EDITORS] : null;
  const toPanel = (id: string) => {
    setSearch('');
    onPanel(id);
  };
  const props: PanelProps = {
    site, info, raw: raw ?? {}, collections, elsewhere, disabled: !site.canPush,
    file, sources,
    scripts: open.scripts ?? {},
    onScript: (path, edit) => setOpen((o) => {
      if (!o) {
        return o;
      }
      const { [path]: _, ...rest } = o.scripts ?? {};
      return { ...o, scripts: edit ? { ...rest, [path]: edit } : rest };
    }),
    onEdit: (change, path = file) => {
      setStatus('');
      setOpen((o) => o && (path === o.info.path ? { ...o, text: change(o.text) } : { ...o, others: { ...o.others, [path]: change(o.others?.[path] ?? files.find((f) => f.path === path)?.saved ?? '') } }));
    },
  };

  const world = { ...worldOf(site, sources), edit: props.onEdit, toBlocks: panel === 'blocks' ? undefined : () => toPanel('blocks') };

  return (
    <FieldWorldContext value={world}>
    <PickContext value={info.canPick && site.canPush ? { site, root: dirname(info.path) } : null}>
    <main className="list settings">
      {heading(
        <>
          <span role="status" className="saved">{status}</span>
          {!alone && <label className="settings-search">
            <Search size={15} aria-hidden />
            <input type="search" aria-label="Search the settings" placeholder="Search the settings" value={search} onChange={(e) => (setSearch(e.target.value), panel !== 'all' && onPanel('all'))} />
          </label>}
        </>,
      )}
      {!site.canPush && <p className="notice">You can look, but not change anything: you have no write access to this folder.</p>}
      <div className="settings-body">
        {alone && <nav ref={nav} className="settings-nav" aria-label="Part of the preferences">
          {APP_PARTS.map(({ group, parts }) => (
            <div key={group} role="group" aria-label={group}>
              <p>{group}</p>
              {parts.map(([name, Icon]) => {
                const at = sections.names.indexOf(name);
                return at >= 0 && <button key={name} aria-current={at === sections.inView ? 'location' : undefined} onClick={() => sections.go(at)}><Icon size={16} aria-hidden /> {name}</button>;
              })}
            </div>
          ))}
        </nav>}
        {!alone && <nav ref={nav} className="settings-nav" aria-label="Part of the settings">
          {[...new Set(PANELS.filter((p) => p.group).map((p) => p.group))].map((group) => (
            <div key={group} role="group" aria-label={group}>
              <p>{group}</p>
              {PANELS.filter((p) => p.group === group).map(({ id, label, icon: Icon }) => (
                <Fragment key={id}>
                  <button aria-current={id === panel ? 'page' : undefined} onClick={() => toPanel(id)}><Icon size={16} aria-hidden /> {label}</button>
                  {id === panel && sections.names.length > 1 && (
                    <ul aria-label={`Sections of ${label}`}>
                      {sections.names.map((name, i) => <li key={name}><button aria-current={i === sections.inView ? 'location' : undefined} onClick={() => sections.go(i)}>{name}</button></li>)}
                    </ul>
                  )}
                </Fragment>
              ))}
            </div>
          ))}
        </nav>}
        <div ref={body} className="settings-panel stack">
          <div className="settings-title">
            {!alone && <h2>{shown.label}</h2>}
            <p className="hint">{shown.hint}</p>
            {asJson && all.length > 1 && (
              <div className="settings-files">
                <label htmlFor="settings-json-file" className="hint">File</label>
                <select id="settings-json-file" value={file} onChange={(e) => setOpen((o) => o && { ...o, file: e.target.value })}>
                  {all.map((f) => <option key={f.path} value={f.path}>{f.path}{textOf(f.path) !== f.saved ? ' (changed)' : ''}</option>)}
                </select>
              </div>
            )}
            {holders.length > 1 && (
              <div className="settings-files">
                <label htmlFor="settings-file" className="hint">This site has these in {holders.length} files. Showing</label>
                <select id="settings-file" value={file} onChange={(e) => setOpen((o) => o && { ...o, file: e.target.value })}>
                  {holders.map((path) => <option key={path} value={path}>{path}</option>)}
                </select>
              </div>
            )}
          </div>
          {panel !== 'ai' && panel !== 'advise' && panel !== 'app' && said.length > 0 && (
            <div ref={notice} tabIndex={-1} className={wrong.length > 0 ? 'notice bad' : 'notice'} role="group" aria-label="Problems">
              {wrong.length > 0 ? 'This has to be right before you can save:' : 'Worth a look:'}
              <ul>{(wrong.length > 0 ? wrong : said).map((p, i) => <li key={i}>{p.text}</li>)}</ul>
            </div>
          )}
          {Editor ? <Editor key={`${panel} ${file}`} {...props} /> : panel === 'ai' ? <AiSettings /> : panel === 'advise' ? <Improve {...props} onPanel={toPanel} /> : panel === 'app' ? app : asJson ? <JsonEditor key={file} path={file} value={current} readOnly={!site.canPush} nonce={nonce} at={form === 'scripts' ? SCRIPTS : PANELS.find((p) => p.id === form)?.key} onChange={(text) => props.onEdit(() => text)} /> : <AllSettings {...props} search={search} onPanel={(label) => label === 'Snippets' ? onSnippets() : toPanel(PANELS.find((p) => p.label === label)?.id ?? 'general')} />}
        </div>
      </div>
      {dirty && (
        <div className="save-bar" role="region" aria-label="Unsaved settings">
          <span className="grow"><strong>Unsaved changes</strong> <span className="hint">{wrong.length > 0 ? 'First fix what is listed at the top.' : `in ${changed.map((f) => f.path).join(' and ')}`}</span></span>
          <button className="button" onClick={() => confirm('Undo all changes since the last save?') && setOpen((o) => o && { ...o, text: o.info.text, others: undefined })}>Discard</button>
          <button className="button primary" disabled={!site.canPush} onClick={() => (serious.length > 0 ? (setTried(true), setPointed((n) => n + 1)) : setSaving(true))}>Save…</button>
        </div>
      )}
      {saving && <SaveDialog changed={changed} onSave={save} onReload={reload} onClose={() => setSaving(false)} />}
    </main>
    </PickContext>
    </FieldWorldContext>
  );
}

/** Suggestions from an AI tool, which go in the settings as changes that are not saved yet. */
function Improve({ site, info, collections, elsewhere, sources, disabled, onEdit, onPanel }: PanelProps & { onPanel: (id: string) => void }) {
  const { ready } = useAi();
  const [chosen, setChosen] = useState<Advice[]>([]);
  const [done, setDone] = useState(0);
  // What another of these files has is one of them, not elsewhere.
  const own = sources.flatMap((s) => ownTypes(s.raw).map((t) => t.name));
  const others = elsewhere.types.map((t) => t.name).filter((n) => !own.includes(n));
  if (!ready) {
    return <div className="notice row wrap"><span className="grow">This needs an AI tool on your computer, such as Claude Code or GitHub Copilot.</span><button className="button" onClick={() => onPanel('ai')}>Set up an AI tool</button></div>;
  }
  const use = () => {
    applyAdvice(sources, chosen, others).forEach((s, i) => s.text !== sources[i].text && onEdit(() => s.text, s.path));
    setDone((n) => n + 1);
    setChosen([]);
  };
  return (
    <>
      {done > 0 && chosen.length === 0 && <p className="notice" role="status">The suggestions are in the settings. Look at them under Page types and Folders, and save when you like what you see.</p>}
      <Advise place={site} subject={{ info, collections, sources, others, first: false }} onChosen={setChosen} done={done}>
        <div className="row"><button type="button" className="button primary" disabled={disabled || chosen.length === 0} onClick={use}>Use {chosen.length === 1 ? 'this suggestion' : `these ${chosen.length || ''} suggestions`}</button></div>
      </Advise>
    </>
  );
}

/** The parser is large, so it is only loaded for sites that have collections. */
export const collectionsOf = async (info: SettingsInfo | undefined): Promise<Collection[]> =>
  info?.astro ? (await import('../core/astro')).readCollections(info.astro.path, info.astro.files).catch(() => []) : [];

function SaveDialog({ changed, onSave, onReload, onClose }: { changed: Array<{ path: string; saved: string; text: string }>; onSave: () => Promise<void>; onReload: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  // What is shown is what was saved, also when the save has changed what is current.
  const [files] = useState(() => changed.map((f) => ({ path: f.path, lines: changedLines(f.saved, f.text), words: describeChanges(readSettings(f.saved || '{}') ?? {}, readSettings(f.text) ?? {}) })));
  const words = files.flatMap((f) => (f.words.length > 0 ? f.words : [`Only how “${f.path}” is written changes, such as its comments.`]));
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label="Save the settings">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          onSave().then(() => ref.current?.close(), (x: ApiError) => (setError(x), setBusy(false)));
        }}
      >
        <h2>Save the settings</h2>
        <ul className="changed bullets" aria-label="What changes">{words.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <p className="hint">This is for everyone who works on this site, also in VS Code.</p>
        <details>
          <summary>Show details</summary>
          <div className="stack">{files.map((f) => <div key={f.path} className="stack tight"><p className="page-path">{f.path}</p><Diff lines={f.lines} /></div>)}</div>
        </details>
        {error && (
          <div className="notice bad" role="alert">
            {error.status === 409 ? 'Someone else changed the settings since you opened them. Load them again to continue from their version.' : error.message}
            {error.status === 409 && <div className="row"><button type="button" className="button" onClick={() => (ref.current?.close(), onReload())}>Load them again</button></div>}
          </div>
        )}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </dialog>
  );
}
