import { ArrowLeft, CloudUpload, Database, FileText, Image, LogOut, MonitorPlay, Puzzle, Settings, Tags } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { frontMatterHead } from '../core/frontmatter';
import type { DraftFile, FrontMatterData, PageFile, Script, Site } from '../core/types';
import { ApiError, getSite, type Ref, signOut } from './api';
import { ContentList, type ListQuery, type OnQuery } from './ContentList';
import { DataView } from './DataView';
import { Editor } from './Editor';
import { MediaView } from './MediaView';
import type { Published } from './publish';
import { PublishDialog } from './PublishDialog';
import { forget, recall, recentKey, remember } from './remember';
import { restoreDraft, useRecovery } from './recovery';
import { RepoPicker } from './RepoPicker';
import { ScriptRun } from './ScriptRun';
import { afterSave, type Draft, freshDraft, isDirty, isUnsaved, openPage, type Saved, store, stored, withText } from './site';
import { type OpenSettings, SettingsView } from './SettingsView';
import { SetupView } from './SetupView';
import { SiteView } from './SiteView';
import { SnippetsView } from './SnippetsView';
import { TaxonomyView } from './TaxonomyView';
import type { Upload } from './images';
import { type Target, useWorkspace } from './workspace';

interface Route extends ListQuery {
  repo?: string;
  branch?: string;
  view?: string;
  file?: string;
}
const readRoute = (): Route => Object.fromEntries(new URLSearchParams(location.search));
const address = (route: Route) => {
  const search = new URLSearchParams(Object.entries(route).filter(([, v]) => v) as string[][]).toString();
  return search ? `/app?${search}` : '/app';
};
const refOf = (repo: string, branch?: string): Ref => ({ owner: repo.split('/')[0], repo: repo.split('/')[1], branch });
const RECENT = 8;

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

export function App({ nonce, user }: { nonce: string; user: string }) {
  const [route, setRoute] = useState(readRoute);
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The place the site was read from GitHub for. Until then it is how this browser last saw it.
  const [checked, setChecked] = useState('');
  const [stale, setStale] = useState('');
  // Kept per file, so moving between files never loses work.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [signingOut, setSigningOut] = useState(false);
  const recovery = useRecovery(user, signingOut ? null : site, drafts);
  const [dataDirty, setDataDirty] = useState(false);
  const [run, setRun] = useState<PendingRun | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState('');
  const [settings, setSettings] = useState<OpenSettings | null>(null);
  const workspace = useWorkspace(site, drafts);
  const unsavedPages = site ? Object.keys(drafts).filter((p) => isUnsaved(drafts[p], site)) : [];
  const unsaved = dataDirty || (!!settings && settings.text !== settings.info.text) || unsavedPages.length > 0;

  /** Write the address of a list that is still being changed. */
  const settle = useRef(() => {});
  const go = useCallback((next: Route) => {
    settle.current();
    history.pushState(null, '', address(next));
    setRoute(next);
    scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => {
      settle.current = () => {};
      setRoute(readRoute());
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!unsaved || signingOut) {
      return;
    }
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved, signingOut]);

  const { repo, branch, file, view = 'content' } = route;
  /** `step` is for something to go back from, like another page. A search or a filter is not. */
  const onQuery: OnQuery = (change, step = false) => {
    const next = { ...route, ...change };
    if (step) {
      return go(next);
    }
    setRoute(next);
    // Browsers refuse an address that changes with every letter.
    const write = () => {
      clearTimeout(timer);
      settle.current = () => {};
      history.replaceState(null, '', address(next));
    };
    const timer = setTimeout(() => settle.current === write && write(), 300);
    settle.current = write;
  };
  // Where "All content" goes back to.
  const list = useRef<Route>({});
  useEffect(() => {
    if (!file && view === 'content') {
      list.current = route;
    }
  }, [route, file, view]);
  const backToList = () => go(list.current.repo === repo && list.current.branch === branch ? list.current : { repo, branch });

  const place = `${repo ?? ''}@${branch ?? ''}`;
  /** Raised by every change to the site from here, and by every other site that is opened. */
  const changes = useRef(0);
  const visit = useRef(0);
  const working = useRef(false);
  useEffect(() => {
    working.current = unsaved;
  }, [unsaved]);
  const check = useCallback(async (at: string, ref: Ref, kept: Site | null) => {
    const mine = visit.current;
    setStale('');
    try {
      let next: Site;
      let before: number;
      do {
        before = changes.current;
        next = await getSite(ref, kept);
        if (visit.current !== mine) {
          return;
        }
        // After a save in the meantime, this answer can be from before it.
      } while (before !== changes.current);
      setSite(next);
      setChecked(at);
    } catch (e) {
      if (visit.current !== mine) {
        return;
      }
      const failed = e as ApiError;
      const gone = failed.setup || [401, 403, 404].includes(failed.status);
      if (gone) {
        void forget(user, ref);
      }
      if (!kept || (gone && !working.current)) {
        setSite(null);
        setError(failed);
      } else {
        setStale(failed.message);
      }
    }
  }, [user]);
  useEffect(() => {
    const mine = ++visit.current;
    setSite(null);
    setChecked('');
    setStale('');
    setError(null);
    setDrafts({});
    setDataDirty(false);
    setSettings(null);
    setPublishing(false);
    setPublished('');
    setRun(null);
    const [owner, name] = (repo ?? '').split('/');
    if (owner && name) {
      const ref = { owner, repo: name, branch };
      void recall(user, ref).then((kept) => {
        if (visit.current === mine) {
          setSite(kept);
          void check(`${repo}@${branch ?? ''}`, ref, kept);
        }
      });
    }
  }, [repo, branch, attempt, user, check]);

  useEffect(() => {
    if (site && repo && checked === place) {
      void remember(user, refOf(repo, branch), site);
    }
  }, [site, checked, place, user, repo, branch]);

  const setDraft = useCallback(
    (path: string, change: (d: Draft | undefined) => Draft | undefined) =>
      setDrafts((all) => {
        const next = change(all[path]);
        const { [path]: _, ...rest } = all;
        return next ? { ...rest, [path]: next } : rest;
      }),
    [],
  );

  const setStored = useCallback((path: string, stored: DraftFile | null) => {
    changes.current++;
    setSite((s) => s && { ...s, drafts: [...s.drafts.filter((d) => d.path !== path), ...(stored ? [stored] : [])] });
  }, []);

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

  const open = pages.find((p) => p.path === file);
  const opened = open?.path;
  useEffect(() => {
    if (opened && repo) {
      const key = recentKey(user, repo);
      store(key, [opened, ...stored<string[]>(key, []).filter((p) => p !== opened)].slice(0, RECENT));
    }
  }, [opened, repo, user]);

  const onSaved: Saved = (files, shas = {}) => {
    changes.current++;
    setSite((s) => s && afterSave(s, files, shas));
    // An open page without edits is read again; one with edits is combined when it is saved.
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([p, d]) => isDirty(d) || !files.some((f) => f.path === p))));
    workspace.put(files);
  };

  /** Settings decide what is a page and what an image is, so the whole site is read again. */
  const onSettings = async (path: string, text: string) => {
    workspace.put([{ path, baseSha: null, content: text }]);
    changes.current++;
    const next = await getSite(site!, site);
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
    if (!unsaved || confirm('Leave this site? Changes not saved on this device or GitHub will be lost.')) {
      go({});
    }
  };

  if (!repo) {
    return <RepoPicker onPick={(r) => go({ repo: `${r.owner}/${r.name}` })} />;
  }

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
        {site && checked !== place && !stale && <span className="muted text checking" role="status">Checking for changes…</span>}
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
        <button className="ghost" aria-label="Sign out" title="Sign out" disabled={signingOut} onClick={() => {
          if ((unsaved || recovery.copies.length) && !confirm('Sign out and clear all local edits on this device? Only changes saved to GitHub will remain.')) return;
          setSigningOut(true);
          void signOut().catch((e: Error) => {
            setSigningOut(false);
            setStale(`Sign out failed: ${e.message}`);
          });
        }}>
          <LogOut size={16} />
        </button>
      </header>
      {site && (
        <nav className="views" aria-label="Dashboards">
          {file ? (
            <button className="back" onClick={backToList}><ArrowLeft size={16} /> All content</button>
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
      {recovery.failed && <p className="notice bad old" role="alert">Local recovery is unavailable. Save your changes to GitHub before leaving.</p>}
      {checked === place && recovery.copies.filter((copy) => !file || file === copy.path).map((copy) => (
        <div className="notice old" key={copy.id}>
          <p>Local edits to <strong>{copy.path}</strong> from {new Date(copy.at).toLocaleString()} are on this device.</p>
          <div className="row">
            <button className="button primary" disabled={unsavedPages.includes(copy.path)} onClick={() => {
              const restored = restoreDraft(copy, (drafts[copy.path]?.revision ?? 0) + 1);
              recovery.dismiss(copy, true);
              setDraft(copy.path, () => restored);
              if (file !== copy.path) openFile(copy.path);
            }}>Restore local edits</button>
            <button className="button" onClick={() => {
              if (confirm('Permanently discard these local edits?')) recovery.dismiss(copy, false);
            }}>Discard local copy</button>
          </div>
        </div>
      ))}
      {site && stale && (
        <div className="notice bad old" role="alert">
          <span>This is the site as this browser last saw it. {stale}</span>
          <button className="button" onClick={() => void check(place, refOf(repo, branch), site)}>Try again</button>
        </div>
      )}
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
        <div className="empty" role="status"><p>Loading {repo}…</p><p className="hint">The first time takes a few seconds, because every page is read once.</p></div>
      ) : file && !open && checked !== place && !stale ? (
        <div className="empty" role="status"><p>Opening…</p></div>
      ) : file && !open ? (
        <div className="empty">
          <h1>This file isn’t here</h1>
          <p>“{file}” is not part of this site’s content.</p>
          <button className="button" onClick={() => go({ repo, branch })}>All content</button>
        </div>
      ) : open ? (
        <Editor key={open.path} site={site} checked={checked === place} page={open} draft={drafts[open.path]} localSaved={!!drafts[open.path] && recovery.saved[open.path] === drafts[open.path]} setDraft={setDraft} setStored={setStored} onSaved={onSaved} nonce={nonce} workspace={workspace} onRun={setRun} onGone={() => go({ repo, branch })} />
      ) : view === 'media' ? (
        <MediaView site={site} query={route} onQuery={onQuery} onSaved={onSaved} canRun={workspace.available} onRun={setRun} />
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
          site={site}
          pages={pages}
          query={route}
          onQuery={onQuery}
          unsaved={unsavedPages}
          recent={stored(recentKey(user, repo), [])}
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
