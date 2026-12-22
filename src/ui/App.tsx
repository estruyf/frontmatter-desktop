import { ArrowLeft, CloudUpload, Database, FileText, Image, LogOut, MonitorPlay, Puzzle, Settings, Tags } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { frontMatterHead } from '../core/frontmatter';
import type { DraftFile, FrontMatterData, PageFile, Script, Site } from '../core/types';
import { ApiError, getSite, signOut } from './api';
import { ContentList } from './ContentList';
import { DataView } from './DataView';
import { Editor } from './Editor';
import { MediaView } from './MediaView';
import type { Published } from './publish';
import { PublishDialog } from './PublishDialog';
import { RepoPicker } from './RepoPicker';
import { ScriptRun } from './ScriptRun';
import { afterSave, type Draft, freshDraft, isDirty, isUnsaved, openPage, type Saved, withText } from './site';
import { type OpenSettings, SettingsView } from './SettingsView';
import { SetupView } from './SetupView';
import { SiteView } from './SiteView';
import { SnippetsView } from './SnippetsView';
import { TaxonomyView } from './TaxonomyView';
import type { Upload } from './images';
import { type Target, useWorkspace } from './workspace';

interface Route {
  repo?: string;
  branch?: string;
  view?: string;
  file?: string;
  tag?: string;
}
const readRoute = (): Route => Object.fromEntries(new URLSearchParams(location.search));

const VIEWS = [
  ['content', 'Content', FileText],
  ['media', 'Media', Image],
  ['snippets', 'Snippets', Puzzle],
  ['data', 'Data', Database],
  ['taxonomy', 'Taxonomy', Tags],
  ['site', 'Site', MonitorPlay],
  ['settings', 'Settings', Settings],
] as const;

export interface PendingRun {
  script: Script;
  targets: Target[];
}

export function App({ nonce }: { nonce: string }) {
  const [route, setRoute] = useState(readRoute);
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Kept per file, so moving between files never loses work.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [dataDirty, setDataDirty] = useState(false);
  const [run, setRun] = useState<PendingRun | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState('');
  const [settings, setSettings] = useState<OpenSettings | null>(null);
  const workspace = useWorkspace(site, drafts);
  const unsavedPages = site ? Object.keys(drafts).filter((p) => isUnsaved(drafts[p], site)) : [];
  const unsaved = dataDirty || (!!settings && settings.text !== settings.info.text) || unsavedPages.length > 0;

  const go = useCallback((next: Route) => {
    const search = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as string[][]).toString();
    history.pushState(null, '', search ? `/app?${search}` : '/app');
    setRoute(next);
    scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(readRoute());
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!unsaved) {
      return;
    }
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const { repo, branch, file, view = 'content' } = route;
  useEffect(() => {
    let current = true;
    setSite(null);
    setError(null);
    setDrafts({});
    setDataDirty(false);
    setSettings(null);
    setPublishing(false);
    setPublished('');
    setRun(null);
    const [owner, name] = (repo ?? '').split('/');
    if (owner && name) {
      getSite({ owner, repo: name, branch }).then(
        (s) => current && setSite(s),
        (e) => current && setError(e as ApiError),
      );
    }
    return () => {
      current = false;
    };
  }, [repo, branch, attempt]);

  const setDraft = useCallback(
    (path: string, change: (d: Draft | undefined) => Draft | undefined) =>
      setDrafts((all) => {
        const next = change(all[path]);
        const { [path]: _, ...rest } = all;
        return next ? { ...rest, [path]: next } : rest;
      }),
    [],
  );

  const setStored = useCallback((path: string, stored: DraftFile | null) => setSite((s) => s && { ...s, drafts: [...s.drafts.filter((d) => d.path !== path), ...(stored ? [stored] : [])] }), []);

  // Published pages, and new ones: in this tab, or saved as a draft.
  const pages = useMemo(() => {
    const known = new Set(site?.pages.map((p) => p.path));
    const fresh = Object.entries(drafts).filter(([p, d]) => d.sha === null && !known.has(p));
    const stored = (site?.drafts ?? []).filter((d) => !known.has(d.path) && !fresh.some(([p]) => p === d.path));
    return [
      ...fresh.map(([path, d]): PageFile => ({ path, sha: '', head: frontMatterHead(d.stored?.text ?? d.original) })),
      ...stored.map(({ path, head }): PageFile => ({ path, sha: '', head })),
      ...(site?.pages ?? []),
    ];
  }, [site, drafts]);

  const onSaved: Saved = (files, shas = {}) => {
    setSite((s) => s && afterSave(s, files, shas));
    // An open page without edits is read again; one with edits is combined when it is saved.
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([p, d]) => isDirty(d) || !files.some((f) => f.path === p))));
    workspace.put(files);
  };

  /** Settings decide what is a page and what an image is, so the whole site is read again. */
  const onSettings = async (path: string, text: string) => {
    workspace.put([{ path, baseSha: null, content: text }]);
    const next = await getSite(site!);
    setSite((s) => (s?.owner === next.owner && s.repo === next.repo && s.branch === next.branch ? next : s));
  };

  /** Take over what a script did to a page, as an unsaved edit. */
  const applyToPage = async (path: string, result: { text?: string; fields?: FrontMatterData; uploads: Upload[] }) => {
    const loaded = drafts[path] ? null : await openPage(site!, path);
    setDraft(path, (d) => {
      let next = d ?? loaded!;
      if (result.text !== undefined) {
        next = withText(next, result.text);
      }
      if (result.fields) {
        next = { ...next, changes: { ...next.changes, ...result.fields }, revision: next.revision + 1 };
      }
      return { ...next, uploads: [...next.uploads.filter((u) => !result.uploads.some((x) => x.path === u.path)), ...result.uploads] };
    });
  };

  /** Several pages went to GitHub in one commit. */
  const onPublished = (done: Published, dropped: string[]) => {
    onSaved(done.files, done.shas);
    done.pages.forEach(({ path, text, merged }) => setDraft(path, (d) => d && freshDraft(done.shas[path], text, d.revision + (merged ? 1 : 0))));
    dropped.forEach((path) => setStored(path, null));
    setPublished(`Published ${done.pages.length} ${done.pages.length === 1 ? 'page' : 'pages'} to ${site!.branch}.`);
  };

  const leaveSite = () => {
    if (!unsaved || confirm('You have unsaved changes in this site. Leave and lose them?')) {
      go({});
    }
  };

  if (!repo) {
    return <RepoPicker onPick={(r) => go({ repo: `${r.owner}/${r.name}` })} />;
  }

  const open = pages.find((p) => p.path === file);
  // Edited in this tab, or saved as a draft on GitHub.
  const changed = !site?.canPush ? [] : [
    ...Object.keys(drafts).filter((p) => isDirty(drafts[p])).map((path) => ({ path, draft: drafts[path] })),
    ...site.drafts.filter((d) => !drafts[d.path]).map(({ path }) => ({ path })),
  ];
  const edited = changed.some((c) => 'draft' in c);
  const openFile = (path: string) => go({ repo, branch, file: path });
  const counts: Record<string, number | undefined> = site
    ? { content: pages.length, media: site.media.length, snippets: site.config.snippets.length, data: site.config.dataFiles.length }
    : {};
  return (
    <div className="app">
      <div className="header">
      <header className="bar">
        <button className="crumb" onClick={leaveSite} title="Choose another repository">
          <img src="/icon.svg" alt="" width={24} height={24} />
          <span>{repo}</span>
        </button>
        {site && <span className="pill" title="Saves go to this branch">{site.branch}</span>}
        <span className="grow" />
        {site && workspace.available && workspace.state !== 'off' && (
          <button className="ghost running" onClick={() => go({ repo, branch, view: 'site' })} title="Show the running site">
            <span className={`dot ${workspace.state}`} /> <span className="text">{{ busy: 'Starting…', running: 'Site running', failed: 'Site stopped' }[workspace.state]}</span>
          </button>
        )}
        {published && changed.length === 0 && <span className="saved text" role="status">{published}</span>}
        {changed.length > 0 && (
          // On a wide screen the page that is open has its own button.
          <button className={`button ${edited ? 'primary' : ''} ${changed.length === 1 && changed[0].path === file ? 'narrow-only' : ''}`} onClick={() => (setPublished(''), setPublishing(true))}>
            <CloudUpload size={16} /> Publish {changed.length} {changed.length === 1 ? 'change' : 'changes'}
          </button>
        )}
        <button className="ghost" aria-label="Sign out" title="Sign out" onClick={() => (!unsaved || confirm('You have unsaved changes. Sign out and lose them?')) && void signOut()}>
          <LogOut size={16} />
        </button>
      </header>
      {site && (
        <nav className="views" aria-label="Dashboards">
          {file ? (
            <button className="back" onClick={() => go({ repo, branch })}><ArrowLeft size={16} /> All content</button>
          ) : (
            VIEWS.filter(([id]) => id !== 'site' || workspace.available).map(([id, label, Icon]) => (
              <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => go({ repo, branch, view: id === 'content' ? undefined : id })}>
                <Icon size={16} /> {label} {!!counts[id] && <span className="muted">{counts[id]}</span>}
              </button>
            ))
          )}
        </nav>
      )}
      </div>
      {error?.setup ? (
        <SetupView place={{ owner: repo.split('/')[0], repo: repo.split('/')[1], branch }} onDone={() => setAttempt((n) => n + 1)} onLeave={() => go({})} />
      ) : error ? (
        <div className="empty" role="alert">
          <h1>This site can’t be opened</h1>
          <p>{error.message}</p>
          <div className="row center">
            {error.status === 401 ? <a className="button primary" href="/api/auth/login">Sign in again</a> : <button className="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
            <button className="button" onClick={() => go({})}>Choose another repository</button>
          </div>
        </div>
      ) : !site ? (
        <div className="empty" role="status"><p>Loading {repo}…</p></div>
      ) : file && !open ? (
        <div className="empty">
          <h1>This file isn’t here</h1>
          <p>“{file}” is not part of this site’s content.</p>
          <button className="button" onClick={() => go({ repo, branch })}>All content</button>
        </div>
      ) : open ? (
        <Editor key={open.path} site={site} page={open} draft={drafts[open.path]} setDraft={setDraft} setStored={setStored} onSaved={onSaved} nonce={nonce} workspace={workspace} onRun={setRun} onGone={() => go({ repo, branch })} />
      ) : view === 'media' ? (
        <MediaView site={site} onSaved={onSaved} canRun={workspace.available} onRun={setRun} />
      ) : view === 'snippets' ? (
        <SnippetsView site={site} />
      ) : view === 'data' ? (
        <DataView site={site} onSaved={onSaved} onDirty={setDataDirty} />
      ) : view === 'taxonomy' ? (
        <TaxonomyView site={site} pages={pages} onTag={(tag) => go({ repo, branch, tag })} />
      ) : view === 'settings' ? (
        <SettingsView site={site} open={settings} setOpen={setSettings} onSaved={onSettings} />
      ) : view === 'site' && workspace.available ? (
        <SiteView site={site} pages={pages} workspace={workspace} onRun={setRun} />
      ) : (
        <ContentList
          key={route.tag ?? ''}
          site={site}
          pages={pages}
          tag={route.tag}
          unsaved={unsavedPages}
          onOpen={openFile}
          onCreate={(path, text) => {
            setDraft(path, () => freshDraft(null, text));
            openFile(path);
          }}
        />
      )}
      {publishing && site && <PublishDialog site={site} changed={changed} onOpen={openFile} onPublished={onPublished} onClose={() => setPublishing(false)} />}
      {run && site && (
        <ScriptRun
          run={run}
          site={site}
          workspace={workspace}
          onApply={applyToPage}
          edited={Object.keys(drafts).filter((p) => isDirty(drafts[p]))}
          onSaved={onSaved}
          onClose={() => setRun(null)}
        />
      )}
    </div>
  );
}
