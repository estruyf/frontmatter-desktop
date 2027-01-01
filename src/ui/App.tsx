import { Menu, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { THEMES } from '../core/preferences';
import { frontMatterHead, parseFile, sameValue } from '../core/frontmatter';
import { afterMove } from '../core/move';
import { contentTypeFor } from '../core/fields';
import { basename, isMedia } from '../core/paths';
import { scriptsFor } from '../core/scripts';
import type { FrontMatterData, GitState, PageFile, Script, Site } from '../core/types';
import { AiProvider } from './ai';
import { ApiError, getGit, getPage, getSettings, getSite, leaveReview, pullGit, saveFiles, saveSettings, type Ref, type SyncStep, trustFolder } from './api';
import { AppSettings, THEME_NAMES } from './AppSettings';
import { saveWaiting } from './autosave';
import { BranchDialog } from './BranchDialog';
import { Boundary } from './Boundary';
import { CalendarView } from './CalendarView';
import { ChangesView } from './ChangesView';
import { Beside } from './Beside';
import { CombineView } from './CombineView';
import { ContentList, type ListQuery, type OnQuery, summarise } from './ContentList';
import type { DataDraft } from './DataBuilder';
import { type DataEdit, DataView } from './DataView';
import { Editor } from './Editor';
import { Extensions, ExtensionsNotice } from './extensibility';
import { openFeedback } from './Feedback';
import { waysOut } from './FolderMenu';
import { FilesView } from './FilesView';
import { Guide } from './Guide';
import { HomeView } from './HomeView';
import { type MediaTools, MediaToolsContext } from './MediaDialog';
import { MediaView } from './MediaView';
import { PageTabs, TabPage } from './PageTabs';
import { NewPage } from './NewPage';
import { ReplaceDialog } from './ReplaceDialog';
import { type Command, Palette, isMac, isSettingsKey, ONLY_COMMANDS } from './Palette';
import { changePages, dataOf, type SavedPages } from './publish';
import { offerSettings, prefer, usePreferences } from './preferences';
import { foldersKey, forget, mediaKey, recall, recentKey, remember } from './remember';
import { restoreDraft, useRecovery } from './recovery';
import { SaveDialog } from './SaveDialog';
import { ScriptRun } from './ScriptRun';
import { setAt } from '../core/jsonc';
import { NonceContext } from './nonce';
import { afterSave, baseOf, type Draft, draftText, freshDraft, isDirty, openPage, type Saved, store, stored } from './site';
import { type OpenSettings, PANELS, SettingsView } from './SettingsView';
import { SetupView } from './SetupView';
import { PublishCard, SCREENS, Sidebar, useRail } from './Sidebar';
import { SitePicker } from './SitePicker';
import { SiteView } from './SiteView';
import { fromText, hasWork, newSnippet, type SnippetDraft } from './SnippetBuilder';
import { SnippetsView } from './SnippetsView';
import { readReviewId, reviewId } from '../core/review';
import { answerOf, useReview } from './review';
import { ReviewsView, useReviews } from './ReviewsView';
import { type Choice, changesOf, count, EVERYTHING, told } from './sync';
import { InsightsView } from './InsightsView';
import { pageCount } from './LinkedFrom';
import { SiteCheckView } from './SiteCheckView';
import { add, nextTo, NO_TABS, only, rename, step, type Tabs } from './tabs';
import { TaxonomyView } from './TaxonomyView';
import { Translate } from './Translate';
import type { Move } from './PageActions';
import { type Target, useWorkspace } from './workspace';

interface Route extends ListQuery {
  repo?: string;
  branch?: string;
  view?: string;
  /** The part of the settings that is open. */
  panel?: string;
  /** The year that is open under Insights. */
  year?: string;
  /** The month that is open in the calendar. */
  month?: string;
  /** The site's own filters of the content list, as `name=value` pairs. */
  by?: string;
  file?: string;
  /** What is open under Files. */
  path?: string;
  /** The number of the review that is open. */
  review?: string;
}
const readRoute = (): Route => Object.fromEntries(new URLSearchParams(location.search));
const address = (route: Route) => {
  const search = new URLSearchParams(Object.entries(route).filter(([, v]) => v) as string[][]).toString();
  return search ? `/app?${search}` : '/app';
};
const refOf = (repo: string, branch?: string): Ref => ({ owner: repo.split('/')[0], repo: repo.split('/')[1], branch });
const RECENT = 8;
const tabsKey = (user: string, repo: string, branch = '') => `tabs:${user} ${repo}@${branch}`;
const LOOK_EVERY = 15 * 60_000;
declare global {
  interface Window {
    frontMatterTabs?: { close: () => boolean };
    /** The app’s window waits for this before it closes. */
    frontMatterSave?: () => Promise<void>;
  }
}

export interface PendingRun {
  script: Script;
  targets: Target[];
  /** The field whose button started it: what the script gives goes in there. */
  field?: string;
  /** Nobody asked for it just now, so it only stays in view when it has something to say. */
  quiet?: boolean;
}

/** `extended`: the site whose own scripts this page may load, which is settled when it is loaded. */
export function App({ nonce, user, extended }: { nonce: string; user: string; extended?: string }) {
  const [route, setRoute] = useState(readRoute);
  const [site, setSite] = useState<Site | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The place the site was read for. Until then it is how this window last saw it.
  const [checked, setChecked] = useState('');
  /** What Git knows about the folder. */
  const [git, setGit] = useState<GitState | null>(null);
  const [choice, setChoice] = useState<Choice>(EVERYTHING);
  /** Whether to ask now and then if others published something. */
  const [looks, setLooks] = useState(() => stored('look-for-changes', true));
  const changeLooks = (on: boolean) => (setLooks(on), store('look-for-changes', on));
  const { theme, autosave } = usePreferences();
  /** In a narrow window the sidebar opens on top of the page. */
  const { rail, toggle: onRail } = useRail();
  const [around, setAround] = useState(false);
  const [creating, setCreating] = useState(false);
  /** What is typed in the search of the title bar when it opens. */
  const [finding, setFinding] = useState<string | null>(null);
  /** Find and replace in all pages is open, and with this to start with. */
  const [replacing, setReplacing] = useState<string | null>(null);
  const [kept, setKept] = useState<Tabs>(NO_TABS);
  /** The page to read next to the one that is shown. */
  const [beside, setBeside] = useState<string | null>(null);
  /** The page to translate, and where the other one goes. */
  const [translating, setTranslating] = useState<{ path: string; to: string } | null>(null);
  const [choosing, setChoosing] = useState<'beside' | 'tab' | null>(null);
  const [pulling, setPulling] = useState(false);
  /** What getting the latest did. Also shown next to unsaved edits, so it goes away by itself. */
  const [pulled, setPulled] = useState('');
  useEffect(() => {
    if (pulled) {
      const timer = setTimeout(() => setPulled(''), 8000);
      return () => clearTimeout(timer);
    }
  }, [pulled]);
  const [branching, setBranching] = useState(false);
  const [pullError, setPullError] = useState<ApiError | null>(null);
  const [stale, setStale] = useState('');
  // Kept per file, so moving between files never loses work.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const recovery = useRecovery(user, site, drafts);
  const [dataEdit, setDataEdit] = useState<DataEdit | null>(null);
  const [dataDraft, setDataDraft] = useState<DataDraft | null>(null);
  const [snippetDraft, setSnippetDraft] = useState<SnippetDraft | null>(null);
  const [run, setRun] = useState<PendingRun | null>(null);
  const [choosingSaves, setChoosingSaves] = useState(false);
  const [published, setPublished] = useState('');
  const [settings, setSettings] = useState<OpenSettings | null>(null);
  const workspace = useWorkspace(site);
  const unsavedPages = Object.keys(drafts).filter((p) => isDirty(drafts[p]));
  const unsavedSettings = !!settings && (settings.text !== settings.info.text || (settings.info.others ?? []).some((o) => (settings.others?.[o.path] ?? o.text) !== o.text) || Object.keys(settings.scripts ?? {}).length > 0);
  const unsaved = !!dataEdit || !!dataDraft?.chosen || hasWork(snippetDraft) || unsavedSettings || unsavedPages.length > 0;

  /** Write the address of a list that is still being changed. */
  const settle = useRef(() => {});
  /** The person said that unsaved changes can go. */
  const leaving = useRef(false);
  const go = useCallback((next: Route) => {
    settle.current();
    // Every site gets a page of its own: what a site's own scripts may do
    // is part of the page, and what they did must not stay for the next site.
    if (next.repo !== readRoute().repo) {
      location.assign(address(next));
      return;
    }
    history.pushState(null, '', address(next));
    setRoute(next);
    setAround(false);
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
    if (!unsaved) {
      return;
    }
    const warn = (e: BeforeUnloadEvent) => !leaving.current && e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const { repo, branch, file } = route;
  // An address from before there was a home screen can have only a search or a filter.
  // Snippets were changed among the settings before, and an address can be kept.
  const view = route.view === 'settings' && route.panel === 'snippets' ? 'snippets' : route.view ?? (file || [route.q, route.tag, route.folder, route.status, route.lang, route.by, route.sort, route.page].some(Boolean) ? 'content' : 'home');
  /** `step` is for something to go back from, like another page. A search or a filter is not. */
  const onQuery: OnQuery = (change, step = false) => {
    const next = { ...route, view, ...change };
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
  // Where "All content" goes back to, or the changes when a page was opened from there.
  const list = useRef<Route>({ view: 'content' });
  useEffect(() => {
    if (!file && (view === 'content' || view === 'changes')) {
      list.current = route;
    } else if (!file) {
      list.current = { view: 'content' };
    }
  }, [route, file, view]);
  const cameFrom = list.current.repo === repo && list.current.branch === branch ? list.current : { repo, branch, view: 'content' };
  const backToList = () => go(cameFrom);
  /** What was searched under Media, and which part of the list. The folder is kept for the next time as well. */
  const lastMedia = useRef<Route>({});
  useEffect(() => {
    if (site && !file && view === 'media') {
      lastMedia.current = route;
      store(mediaKey(site), route.folder ?? '');
    }
  }, [route, file, view, site]);
  /** Media opens where it was left. When it is open already, it goes to the start. */
  const toView = (to: string) => {
    if (to !== 'media' || !site || (view === 'media' && !file)) {
      return go({ repo, branch, view: to });
    }
    const folder = stored(mediaKey(site), '');
    // It can be gone, or be a new one that has no files yet.
    const there = !folder || site.media.some((m) => m.path.startsWith(`${folder}/`)) || stored<string[]>(foldersKey(site), []).includes(folder);
    const { q, page, ...last } = lastMedia.current;
    go({ repo, branch, view: to, ...(there && folder ? { folder } : {}), ...(there && last.repo === repo && (last.folder ?? '') === folder ? { q, page } : {}) });
  };

  const place = `${repo ?? ''}@${branch ?? ''}`;
  // Every read of the folder can have found other files, and so can coming back to the window.
  const localSite = site ? site : null;
  useEffect(() => {
    if (!localSite) {
      setGit(null);
      return;
    }
    let current = true;
    const look = () => void getGit(localSite).then((g) => current && setGit(g), () => {});
    look();
    addEventListener('focus', look);
    return () => {
      current = false;
      removeEventListener('focus', look);
    };
  }, [localSite]);
  // Asking where the site publishes to can need a password or a key. When that does not work it
  // stops, so that nobody is asked again and again.
  const linked = !!localSite && !!git?.repos.some((r) => r.remote && r.upstream);
  /** Whether changes are looked at first, and how that goes. */
  const review = useReview(localSite, !!git?.git && (!!localSite?.config.git.review || ((view === 'changes' || view === 'reviews') && !file)), git?.repos.map((r) => r.branch).join(' '));
  /** Also when it is asked for and cannot be done: the screen then says why. */
  const showReviews = !!review.state?.on || (!!git?.git && !!localSite?.config.git.review);
  const reviews = useReviews(localSite, !!review.state?.on, view === 'reviews' && !file, (review.state?.parts ?? []).map((p) => `${p.path} ${p.pull?.number} ${p.pull?.state}`).join());
  /** Sites on this computer where someone said no to reviews. */
  const [direct, setDirect] = useState(() => stored<string[]>('publish-directly', []));
  const sayNo = (from: Site) => {
    const next = [...new Set([...direct, from.repo])];
    setDirect(next);
    store('publish-directly', next);
  };
  const latestSite = useRef(localSite);
  latestSite.current = localSite;
  useEffect(() => {
    if (!linked || !looks) {
      return;
    }
    let current = true;
    let last = 0;
    const ask = () => {
      const from = latestSite.current;
      if (!from || document.hidden || Date.now() - last < LOOK_EVERY - 1000) {
        return;
      }
      last = Date.now();
      getGit(from, true).then((g) => {
        if (current) {
          setGit(g);
          last = g.offline ? Infinity : last;
        }
      }, () => (last = Infinity));
    };
    ask();
    const timer = setInterval(ask, LOOK_EVERY);
    addEventListener('focus', ask);
    return () => {
      current = false;
      clearInterval(timer);
      removeEventListener('focus', ask);
    };
  }, [linked, looks, place]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'p') {
        // Also when it can't open now: nobody means to print this window.
        e.preventDefault();
        const typed = e.shiftKey ? ONLY_COMMANDS : '';
        setFinding((on) => on ?? (document.querySelector('dialog[open]') ? null : typed));
      } else if ((isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setReplacing((on) => on ?? (document.querySelector('dialog[open]') ? null : ''));
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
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
    setDataEdit(null);
    setDataDraft(null);
    setSnippetDraft(null);
    setSettings(null);
    setChoosingSaves(false);
    setChoice(EVERYTHING);
    setKept(repo ? stored(tabsKey(user, repo, branch), NO_TABS) : NO_TABS);
    setBeside(null);
    setTranslating(null);
    setPullError(null);
    setPulled('');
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

  // The pages in the folder, and new ones that are not saved yet.
  const pages = useMemo(() => {
    const known = new Set(site?.pages.map((p) => p.path));
    // Also a page with edits whose file is gone: the edits can still be saved, or thrown away.
    const fresh = Object.entries(drafts).filter(([p, d]) => (d.sha === null || isDirty(d)) && !known.has(p));
    return [
      ...fresh.map(([path, d]): PageFile => ({ path, sha: '', head: frontMatterHead(baseOf(d)) })),
      ...(site?.pages ?? []),
    ];
  }, [site, drafts]);

  // A page that was opened before is read again when its file is another one now, unless it has edits.
  useEffect(() => {
    const now = new Map(site?.pages.map((p) => [p.path, p.sha]));
    setDrafts((all) => {
      const old = Object.entries(all).filter(([p, d]) => d.sha !== null && !isDirty(d) && now.has(p) && now.get(p) !== d.sha);
      return old.length > 0 ? Object.fromEntries(Object.entries(all).filter((e) => !old.some(([p]) => p === e[0]))) : all;
    });
  }, [site]);

  const open = pages.find((p) => p.path === file);
  const opened = open?.path;
  useEffect(() => {
    if (opened && repo) {
      const key = recentKey(user, repo);
      store(key, [opened, ...stored<string[]>(key, []).filter((p) => p !== opened)].slice(0, RECENT));
    }
  }, [opened, repo, user]);

  const changeTabs = useCallback((change: (tabs: Tabs) => Tabs) => setKept((now) => {
    const next = change(now);
    if (next !== now && repo) {
      store(tabsKey(user, repo, branch), next);
    }
    return next;
  }), [user, repo, branch]);
  // The page that is shown always has a tab, also after going back or forward to it.
  const tabs = opened ? add(kept, opened) : kept;
  useEffect(() => {
    if (opened) {
      changeTabs((now) => add(now, opened));
    }
  }, [opened, changeTabs]);
  const exists = (path: string) => pages.some((p) => p.path === path);
  const openTabs = only(tabs, exists);
  useEffect(() => {
    // Pages that were deleted. Only when the site is read again: a page that gets another name
    // is not in it for a moment.
    if (checked === place) {
      changeTabs((now) => only(now, exists));
    }
  }, [site, checked, place]); // eslint-disable-line react-hooks/exhaustive-deps

  const onSaved: Saved = (files, shas = {}, by) => {
    changes.current++;
    setSite((s) => s && afterSave(s, files, shas));
    // An open page without edits is read again; one with edits is combined when it is saved.
    // Not the one that saved itself: an undo while it was busy makes it look as if it has no edits.
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([p, d]) => p === by || isDirty(d) || !files.some((f) => f.path === p))));
  };

  /** Settings decide what is a page and what an image is, so the whole site is read again. */
  const onSettings = async () => {
    changes.current++;
    const next = await getSite(site!, site);
    if (site!.config.git.review && next.config.git.review === undefined) {
      // Turned off: that is an answer too, so the publish screen does not ask.
      sayNo(site!);
    }
    setSite((s) => (s?.owner === next.owner && s.repo === next.repo && s.branch === next.branch ? next : s));
  };

  /** Take over what a script did to a page, as an unsaved edit. */
  const applyToPage = async (path: string, fields: FrontMatterData) => {
    // A script can have written the page a moment ago, so it is read again.
    const loaded = drafts[path] && isDirty(drafts[path]) ? null : await openPage(site!, path);
    setDraft(path, (d) => {
      const next = d ?? loaded!;
      // Scripts often give all fields back. Only the ones that are different are a change.
      const { data } = parseFile(baseOf(next));
      const kept = Object.fromEntries(Object.entries(next.changes).filter(([k]) => !(k in fields)));
      return { ...next, changes: { ...kept, ...Object.fromEntries(Object.entries(fields).filter(([k, v]) => !sameValue(data[k], v))) }, revision: next.revision + 1 };
    });
  };

  /** Several pages were saved at once. */
  const onPagesSaved = (done: SavedPages) => {
    onSaved(done.files, done.shas);
    done.pages.forEach(({ path, text, merged }) => setDraft(path, (d) => d && freshDraft(done.shas[path], text, d.revision + (merged ? 1 : 0))));
    setPublished(`Saved ${count(done.pages.length, 'page')}.`);
  };

  const leaveSite = async () => {
    if (auto) {
      await saveWaiting();
    }
    if (!working.current || confirm(site ? 'Leave this site? Changes you did not save will be lost.' : 'Leave this site? Changes that are not saved will be lost.')) {
      leaving.current = true;
      go({});
      leaving.current = true;
    }
  };

  /** Whether the click that is handled now asks to stay where it was made. */
  const asksTab = useRef(false);
  const openFile = (path: string) => {
    if (asksTab.current) {
      asksTab.current = false;
      return openTab(path, !!file);
    }
    go({ repo, branch, file: path });
  };
  /** Next to the tab that is shown. From a list it stays behind, so that one can go on choosing. */
  const openTab = (path: string, show: boolean) => {
    changeTabs((now) => add(opened ? add(now, opened) : now, path, opened));
    if (show) {
      go({ repo, branch, file: path });
    }
  };
  const closeTab = (path: string) => {
    const next = nextTo(openTabs, path);
    changeTabs((now) => only(now, (p) => p !== path));
    if (path === file) {
      if (next) {
        go({ repo, branch, file: next });
      } else {
        backToList();
      }
    }
  };
  // The usual shortcut for settings, for those of the app.
  const toAppSettings = useRef(() => {});
  toAppSettings.current = () => site && go({ repo, branch, view: 'settings', panel: 'app' });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isSettingsKey(e) && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        toAppSettings.current();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  // From the menu of the app.
  useEffect(() => site ? offerSettings(() => toAppSettings.current()) : undefined, [site]);
  // The small menus of a page close with Escape, and give the focus back to their button.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const menu = e.key === 'Escape' && !e.defaultPrevented ? document.querySelector<HTMLDetailsElement>('details.menu[open]') : null;
      if (menu) {
        e.preventDefault();
        menu.open = false;
        menu.querySelector('summary')?.focus();
      }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);
  const keys = useRef<{ step: (by: 1 | -1) => boolean; close: () => boolean }>({ step: () => false, close: () => false });
  keys.current = {
    step: (by) => {
      const next = !document.querySelector('dialog[open]') ? step(openTabs, opened, by) : undefined;
      if (next && next !== file) {
        go({ repo, branch, file: next });
      }
      return !!next;
    },
    close: () => {
      if (!opened || document.querySelector('dialog[open]')) {
        return false;
      }
      closeTab(opened);
      return true;
    },
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey && keys.current.step(e.shiftKey ? -1 : 1)) {
        e.preventDefault();
      }
    };
    addEventListener('keydown', onKey, true);
    // The app’s window asks this first when it gets the shortcut to close.
    window.frontMatterTabs = { close: () => keys.current.close() };
    window.frontMatterSave = saveWaiting;
    return () => {
      removeEventListener('keydown', onKey, true);
      delete window.frontMatterTabs;
      delete window.frontMatterSave;
    };
  }, []);

  if (!repo) {
    return <SitePicker onPick={(r) => go({ repo: `${r.owner}/${r.name}` })} />;
  }

  const changed = !site?.canPush ? [] : [
    ...Object.keys(drafts).filter((p) => isDirty(drafts[p])).map((path) => ({ path, draft: drafts[path] })),
  ];
  const counts: Record<string, number | undefined> = site
    ? { content: pages.length, media: site.media.length, snippets: site.config.snippets.length, data: site.config.dataFiles.length, reviews: reviews.list?.items.filter((r) => r.forMe).length }
    : {};
  /** Files came in from elsewhere: read the folder again. Pages with edits keep them. */
  const received = (from: Site) => {
    changes.current++;
    return getSite(from, from).then((next) => setSite((s) => (s?.repo === next.repo && s.owner === next.owner ? next : s)), (e: Error) => setStale(e.message));
  };
  const getLatest = async (from: Site) => {
    const mine = visit.current;
    setPulling(true);
    setPullError(null);
    setPublished('');
    setPulled('');
    try {
      const { files, state } = await pullGit(from);
      if (visit.current === mine) {
        setGit(state);
        if (files > 0) {
          await received(from);
        }
        setPulled(files > 0 ? `Got the latest: ${files} ${files === 1 ? 'file' : 'files'} updated.` : 'You have the latest.');
      }
    } catch (e) {
      if (visit.current === mine) {
        setPullError(e as ApiError);
      }
    } finally {
      setPulling(false);
    }
  };
  /** What was typed a moment ago goes along. */
  const showChanges = async () => {
    setPublished('');
    await saveWaiting();
    go({ repo, branch, view: 'changes' });
  };
  /** To the screen to publish, with only this page chosen, and the new images in it. */
  const publishPage = async (from: Site, path: string) => {
    await saveWaiting();
    const [state, { text }] = await Promise.all([getGit(from), getPage(from, path)]);
    setGit(state);
    const others = changesOf(state).filter((c) => c.path !== path && !(isMedia(c.path) && text.includes(basename(c.path))));
    setChoice({ left: new Set(others.map((c) => c.path)), message: '' });
    setPublished('');
    go({ repo, branch, view: 'changes' });
  };
  const combine = () => {
    setPullError(null);
    setPublished('');
    void saveWaiting().then(() => go({ repo, branch, view: 'combine' }));
  };
  /** What was typed a moment ago belongs to the branch it was typed on. */
  const toBranches = () => {
    setAround(false);
    void saveWaiting().then(() => setBranching(true));
  };
  const newPage = () => {
    setAround(false);
    setCreating(true);
  };
  /** `made`: files that a script of the site made for it. */
  const create = async (path: string, text: string, made: string[] = [], after?: Script) => {
    setCreating(false);
    let sha: string | null = null;
    if (after) {
      // The script works on the file, so there has to be one.
      const files = [{ path, baseSha: null, content: text }];
      try {
        const { shas } = await saveFiles(site!, files);
        sha = shas[path];
        onSaved(files, shas);
      } catch (e) {
        setPullError(e as ApiError);
      }
    }
    setDraft(path, () => freshDraft(sha, text));
    openFile(path);
    if (after && sha) {
      setRun({ script: { ...after, bulk: false }, targets: [{ path, data: parseFile(text).data }], quiet: true });
    }
    if (made.length > 0) {
      void received(site!);
    }
  };
  /** A page has another name, or is in another folder. */
  const moved = async (moves: Move[], changed: string[] = []) => {
    const key = recentKey(user, repo);
    const at = (path: string) => moves.reduce((p, { from, to }) => afterMove(p, from, to), path);
    store(key, stored<string[]>(key, []).map(at));
    // They have no edits, so they are simply opened again under the new name.
    setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([p]) => at(p) === p)));
    changeTabs((now) => rename(now, at));
    if (file && at(file) !== file) {
      go({ repo, branch, file: at(file) });
    }
    await received(site!);
    setPublished(`It is now ${moves.at(-1)!.to}.${changed.length > 0 ? ` The links in ${pageCount(changed.length)} follow.` : ''}`);
  };
  /** Back to the branch the site is made from: every file can be another one there. */
  const toBase = async (from: Site) => {
    await saveWaiting();
    if (working.current) {
      throw new Error('Save your changes first, or undo them.');
    }
    setGit(await leaveReview(from));
    setAttempt((n) => n + 1);
  };
  /** From now on everyone sends changes for review. The setting goes along with the first one. */
  const wantReviews = async (from: Site) => {
    if (unsavedSettings) {
      throw new Error('Save the settings you were changing first.');
    }
    const info = await getSettings(from);
    await saveSettings(from, info, setAt(info.text, ['frontMatter.git.review'], true));
    setSettings(null);
    await onSettings();
  };
  /** What the screen to publish needs. */
  const sending = (from: Site) => ({
    site: from,
    unsaved: changed.length,
    choice,
    onChoice: setChoice,
    onDone: (state: GitState, steps: SyncStep[], said?: string) => {
      setGit(state);
      setChoice(EVERYTHING);
      setPublished(said ?? told(steps, state));
      if (steps.some((s) => s.received > 0)) {
        // Pages from others are on disk now.
        void received(from);
      }
    },
    onCombine: () => combine(),
    onUndone: (state: GitState) => {
      setGit(state);
      void received(from);
    },
  });
  const commands = (from: Site): Command[] => {
    const recent = stored<string[]>(recentKey(user, repo), []);
    const summaries = pages.map((p) => summarise(p, from)).sort((a, b) => (recent.indexOf(a.path) + 1 || 99) - (recent.indexOf(b.path) + 1 || 99));
    const current = file ? drafts[file] : undefined;
    const data = current && dataOf(current);
    const page = (path: string, label: string): Command => ({ id: `page ${path}`, label, kind: 'Page', hint: path, first: recent.includes(path), run: (tab) => (tab ? openTab(path, true) : openFile(path)) });
    return [
      ...summaries.filter((p) => recent.includes(p.path) && p.path !== file).map((p) => page(p.path, p.title)),
      ...(from.canPush ? [{ id: 'new', label: 'New page', kind: 'Action', first: true, run: newPage }] : []),
      ...(from.canPush ? [{ id: 'replace', label: 'Find and replace in all pages', kind: 'Action', first: true, run: () => setReplacing('') }] : []),
      ...(git?.git ? [{ id: 'publish', label: review.state?.on ? 'Send for review' : 'Publish', kind: 'Action', hint: 'Look at your changes and send them', first: true, run: () => void showChanges() }] : []),
      ...(git?.repos.some((r) => r.remote) ? [{ id: 'latest', label: 'Get latest', kind: 'Action', hint: 'Bring in what others published', first: true, run: () => void getLatest(from) }] : []),
      ...(git?.git ? [{ id: 'branch', label: 'Switch branch', kind: 'Action', hint: 'Or make a new one', first: true, run: toBranches }] : []),
      ...(data && workspace.available ? scriptsFor(from.config.scripts, contentTypeFor(data, file!, from.config)).map((s, i): Command => ({ id: `script ${i}`, label: s.title, kind: 'Script', hint: 'For this page', run: () => setRun({ script: s, targets: [{ path: file!, data }] }) })) : []),
      ...(waysOut(from).map((w): Command => ({ id: `folder ${w.label}`, label: w.label, kind: 'Action', hint: from.local.folder, run: () => void w.run().catch((e: Error) => setStale(e.message)) }))),
      ...SCREENS.filter(([id]) => (id !== 'site' || workspace.available) && (id !== 'reviews' || showReviews)).map(([id, label]): Command => ({ id: `view ${id}`, label, kind: 'Screen', first: true, run: () => toView(id) })),
      ...PANELS.map((p): Command => ({ id: `panel ${p.id}`, label: p.label, kind: 'Settings', hint: p.hint, run: () => go({ repo, branch, view: 'settings', panel: p.id }) })),
      ...(THEMES.filter((t) => t !== theme).map((t): Command => ({ id: `theme ${t}`, label: `Colors: ${THEME_NAMES[t][0].toLowerCase()}`, kind: 'Settings', hint: t === 'system' ? 'Light or dark mode, as the computer is' : `${THEME_NAMES[t][0]} mode`, run: () => void prefer({ theme: t }).catch((e: Error) => setStale(e.message)) }))),
      ...summaries.filter((p) => !recent.includes(p.path)).map((p) => page(p.path, p.title)),
      ...(onRail ? [{ id: 'sidebar', label: rail ? 'Open the sidebar' : 'Show only the icons of the sidebar', kind: 'Action', run: onRail }] : []),
      { id: 'feedback', label: 'Give feedback', kind: 'Action', hint: 'Report a problem or an idea', run: () => openFeedback() },
      { id: 'leave', label: 'Open another site', kind: 'Action', run: leaveSite },
    ];
  };
  /** The other pages: what is open first, then what was opened before. */
  const toChoose = (from: Site, choose: (path: string) => void): Command[] => {
    const known = [...openTabs.paths, ...stored<string[]>(recentKey(user, repo), [])];
    const place = (path: string) => known.indexOf(path) + 1 || Infinity;
    return pages.filter((p) => p.path !== file).map((p) => summarise(p, from)).sort((a, b) => (place(a.path) === place(b.path) ? 0 : place(a.path) - place(b.path)))
      .map((p) => ({ id: p.path, label: p.title, kind: openTabs.paths.includes(p.path) ? 'Open' : 'Page', hint: p.path, first: true, run: () => choose(p.path) }));
  };
  const titleOf = (from: Site, path: string): string => {
    const data = drafts[path] && dataOf(drafts[path]);
    return String((data && (data[from.config.seo.titleField] || data.title)) || summarise(pages.find((p) => p.path === path)!, from).title);
  };
  const behind = git?.repos.reduce((n, r) => n + r.behind, 0) ?? 0;
  const ahead = git?.repos.reduce((n, r) => n + (r.remote ? r.ahead : 0), 0) ?? 0;
  const mainRepo = git?.repos.find((r) => r.path === '');
  const toPublish = git ? changesOf(git).length : 0;
  /** Pages save themselves, so only one that is not open can have something to save by hand. */
  const auto = !!site && autosave === 'on';
  const byHand = changed.filter((c) => (auto ? !openTabs.paths.includes(c.path) : !(changed.length === 1 && c.path === file))).length;
  /** Whether there is a place where others can see the site. */
  const onlineSite = !site || !!git?.repos.some((r) => r.remote);
  /** Pages the site does not show yet as they are here. */
  const offline = new Set([...(git ? changesOf(git).map((c) => c.path) : []), ...changed.map((c) => c.path)]);

  const mediaTools: MediaTools = { canRun: workspace.available, onRun: setRun, unsaved: unsavedPages, onReload: () => received(site!) };
  return (
    <AiProvider>
    <NonceContext value={nonce}>
    <MediaToolsContext value={mediaTools}>
    <Extensions site={checked === place ? site : null} nonce={nonce} extended={extended}>
    <div className={`app ${site ? 'with-sidebar' : ''} ${rail ? 'rail' : ''} ${around ? 'around' : ''}`} onClickCapture={(e) => {
      asksTab.current = isMac() ? e.metaKey : e.ctrlKey;
      // Only for what this click opens itself.
      setTimeout(() => (asksTab.current = false));
    }}>
      {site && (
        <Sidebar
          site={site}
          rail={rail}
          onRail={onRail}
          name={site.local.name ?? repo}
          view={file ? 'content' : view === 'changes' || view === 'combine' || (view === 'settings' && route.panel === 'app') ? '' : view}
          counts={counts}
          running={workspace.available ? workspace.state : undefined}
          checking={checked !== place && !stale}
          reviews={showReviews || view === 'reviews'}
          onView={toView}
          onNew={newPage}
          onFind={() => (setAround(false), setFinding(''))}
          onLeave={leaveSite}
          onPreferences={() => go({ repo, branch, view: 'settings', panel: 'app' })}
        >
          {git && site.canPush && (
            <PublishCard
              rail={rail}
              said={pulled || (byHand === 0 && !(view === 'changes' && !file) ? published : '')}
              unsaved={byHand}
              onSave={() => (setPublished(''), setChoosingSaves(true))}
              saveLabel={`Save ${byHand} ${byHand === 1 ? 'change' : 'changes'}`}
              waiting={toPublish}
              behind={behind}
              ahead={ahead}
              to={onlineSite ? 'online' : git?.git ? 'here' : 'none'}
              busy={pulling}
              open={view === 'changes' && !file}
              onReview={() => void showChanges()}
              branch={mainRepo ? { name: mainRepo.branch || 'No branch', alone: mainRepo.remote && !mainRepo.upstream && !!mainRepo.branch, onOpen: toBranches } : undefined}
              review={review.state?.on ? { said: review.state.branch === review.state.base ? '' : review.state.pull ? answerOf(review.state.pull).text : 'Sent, not in the site yet' } : undefined}
              onLatest={git?.git && git.repos.some((r) => r.remote) ? () => void getLatest(site) : undefined}
            />
          )}
        </Sidebar>
      )}
      {around && <button className="sidebar-shade" aria-label="Close the menu" onClick={() => setAround(false)} />}
      <div className="stage">
      {site && (
        <header className="topbar">
          <button className="ghost" aria-label="Menu" aria-expanded={around} aria-controls="sidebar" onClick={() => setAround(!around)}><Menu size={19} /></button>
          <strong className="grow">{file ? '' : SCREENS.find(([id]) => id === view)?.[1]}</strong>
          {site.canPush && toPublish > 0 && !!git?.git && !(view === 'changes' && !file) && <button className="button accent" onClick={() => void showChanges()}>{!onlineSite ? 'Keep' : review.state?.on ? 'Send' : 'Publish'} {count(toPublish, 'change')}</button>}
          <button className="ghost" aria-label="Find anything" onClick={() => setFinding('')}><Search size={18} /></button>
        </header>
      )}
      <div className="header">
      {!site && (
        <button className="crumb" onClick={leaveSite} title="Choose another site"><img src="/icon.svg" alt="" width={24} height={24} /> <span>Your sites</span></button>
      )}
      {site && openTabs.paths.length > 0 && (
        <PageTabs
          tabs={openTabs.paths.map((path) => ({ path, title: titleOf(site, path), unsaved: unsavedPages.includes(path) && !auto, waiting: offline.has(path) }))}
          shown={opened}
          onShow={(path) => path !== file && go({ repo, branch, file: path })}
          onClose={closeTab}
          onCloseOthers={(path) => {
            changeTabs((now) => only(now, (p) => p === path));
            if (file && file !== path) {
              go({ repo, branch, file: path });
            }
          }}
          onBeside={opened ? setBeside : undefined}
          onMore={() => setChoosing('tab')}
        />
      )}
      </div>
      {recovery.failed && <p className="notice bad old" role="alert">Local recovery is unavailable. Save your changes before you close the app.</p>}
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
      {/* Not from the copy of last time: it can have been answered since. */}
      {site && checked === place && site.local.asksTrust.length > 0 && (
        <div className="notice old" role="note" aria-label="Trust this folder">
          <span>This site has code of its own: {site.local.asksTrust.join(', and ')}. Only allow that for a site you know.</span>
          <button className="button" onClick={() => void trustFolder(site).then(() => (unsaved ? check(place, refOf(repo, branch), site) : location.reload()))}>Trust this folder</button>
        </div>
      )}
      <ExtensionsNotice />
      {pullError && (
        <div className="notice bad old" role="alert">
          <span>{pullError.message}{pullError.conflicts.length > 0 && <> <span className="page-path">{pullError.conflicts.slice(0, 5).join(', ')}{pullError.conflicts.length > 5 && ` and ${pullError.conflicts.length - 5} more`}</span></>}</span>
          {pullError.clash && <button className="button primary" onClick={combine}>Combine the two versions</button>}
          <button className="button" onClick={() => setPullError(null)}>Close</button>
        </div>
      )}
      {site && stale && (
        <div className="notice bad old" role="alert">
          <span>This is the site as it was the last time. {stale}</span>
          <button className="button" onClick={() => void check(place, refOf(repo, branch), site)}>Try again</button>
        </div>
      )}
      {site && !error && openTabs.paths.map((path) => (
        <TabPage key={path} shown={path === opened}>
          {path === opened && open && (
            <Editor site={site} page={open} draft={drafts[path]} localSaved={!!drafts[path] && recovery.saved[path] === drafts[path]} setDraft={setDraft} onSaved={onSaved} nonce={nonce} workspace={workspace} onRun={setRun} onGone={() => (changeTabs((now) => only(now, (p) => p !== path)), backToList())} onReload={() => void check(place, refOf(repo, branch), site)}
              beside={beside && beside !== path && exists(beside) ? <Beside key={beside} site={site} path={beside} draft={drafts[beside]} setDraft={setDraft} onOpen={() => openTab(beside, true)} onClose={() => setBeside(null)} /> : undefined}
              onSnippet={site.canPush ? (text) => {
                if (!hasWork(snippetDraft) || confirm('You are making another snippet. Leave that one and lose it?')) {
                  setSnippetDraft(text ? fromText(text) : newSnippet());
                  go({ repo, branch, view: 'snippets' });
                }
              } : undefined}
              onChooseBeside={() => setChoosing('beside')}
              onCloseBeside={() => setBeside(null)}
              pages={pages}
              onMoved={moved}
              unsavedPages={unsavedPages}
              onOpen={openFile}
              onBeside={setBeside}
              onTranslate={(path, to) => setTranslating({ path, to })}
              onBack={backToList}
              back={cameFrom.view === 'changes' ? 'Changes' : 'Pages'}
              online={onlineSite && git ? !offline.has(path) : null}
              onSettings={() => (setSettings(null), onSettings())}
              settingsWait={unsavedSettings}
              neverOnline={!!git && changesOf(git).find((c) => c.path === path)?.state === 'new'}
              onFindAll={site.canPush ? setReplacing : undefined}
              onPublish={() => void publishPage(site, path).catch((e: ApiError) => setPullError(e))}
            />
          )}
        </TabPage>
      ))}
      <Boundary key={`${view} ${file ?? ''}`}>
      {error?.setup ? (
        <SetupView place={{ owner: repo.split('/')[0], repo: repo.split('/')[1], branch }} onDone={() => setAttempt((n) => n + 1)} onLeave={() => go({})} />
      ) : error ? (
        <div className="empty" role="alert">
          <h1>This site can’t be opened</h1>
          <p>{error.message}</p>
          <div className="row center">
            <button className="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            <button className="button" onClick={() => go({})}>Choose another site</button>
          </div>
        </div>
      ) : !site ? (
        <div className="empty" role="status"><p>Opening your site…</p><p className="hint">The first time takes a few seconds, because every page is read once.</p></div>
      ) : file && !open && checked !== place && !stale ? (
        <div className="empty" role="status"><p>Opening…</p></div>
      ) : file && !open ? (
        <div className="empty">
          <h1>This file isn’t here</h1>
          <p>“{file}” is not part of this site’s content.</p>
          <button className="button" onClick={() => go({ repo, branch, view: 'content' })}>All pages</button>
        </div>
      ) : open ? null : view === 'home' ? (
        <HomeView
          site={site}
          pages={pages}
          unsaved={auto ? [] : unsavedPages}
          offline={offline}
          recent={stored(recentKey(user, repo), [])}
          onOpen={openFile}
          onNew={newPage}
          onDrafts={() => go({ repo, branch, view: 'content', status: 'draft' })}
          onInsights={() => go({ repo, branch, view: 'insights' })}
        >
          <Guide
              key={site.repo}
              id={site.repo}
              wrote={stored<string[]>(recentKey(user, repo), []).length > 0}
              running={workspace.state === 'running'}
              git={git}
              onWrite={() => pages[0] && openFile(pages[0].path)}
              onSee={() => go({ repo, branch, view: 'site' })}
              onAi={() => go({ repo, branch, view: 'settings', panel: 'ai' })}
              onPublish={() => void showChanges()}
            />
        </HomeView>
      ) : view === 'media' ? (
        <MediaView site={site} query={route} onQuery={onQuery} onSaved={onSaved} canRun={workspace.available} onRun={setRun} unsaved={unsavedPages} onOpenPage={openFile} onReload={() => received(site)} />
      ) : view === 'calendar' ? (
        <CalendarView site={site} pages={pages} month={route.month} onMonth={(month) => go({ repo, branch, view: 'calendar', month })} onOpen={openFile} onPlan={site.canPush ? async (path, day) => {
          if (unsavedPages.includes(path)) {
            throw new Error('This page has changes that are not saved yet. Save it first.');
          }
          const { failed } = await changePages(site, [path], { day }, onSaved);
          if (failed.length > 0) {
            throw new Error(failed[0].why);
          }
        } : undefined} />
      ) : view === 'snippets' ? (
        <SnippetsView site={site} nonce={nonce} draft={snippetDraft} setDraft={setSnippetDraft}
          onSettings={() => (setSettings(null), onSettings())} onSaved={onSaved} toSettings={unsavedSettings ? () => go({ repo, branch, view: 'settings' }) : undefined} />
      ) : view === 'data' ? (
        <DataView site={site} onSaved={onSaved} kept={dataEdit} onEdit={setDataEdit} draft={dataDraft} setDraft={setDataDraft}
          // The settings screen reads them again: what it had is older now.
          onSettings={() => (setSettings(null), onSettings())} toSettings={unsavedSettings ? () => go({ repo, branch, view: 'settings' }) : undefined} />
      ) : view === 'taxonomy' ? (
        <TaxonomyView site={site} pages={pages} onTag={(tag) => go({ repo, branch, view: 'content', tag })} unsaved={unsavedPages} onSaved={onSaved} onReload={() => received(site)}
          onSettings={() => (setSettings(null), onSettings())} toSettings={unsavedSettings ? () => go({ repo, branch, view: 'settings' }) : undefined} />
      ) : view === 'insights' ? (
        <InsightsView site={site} pages={pages} year={route.year} onYear={(year) => go({ repo, branch, view: 'insights', year })} onOpen={openFile} />
      ) : view === 'check' ? (
        <SiteCheckView site={site} unsaved={unsavedPages} onOpen={openFile} />
      ) : view === 'files' ? (
        <FilesView site={site} nonce={nonce} path={route.path} onPath={(path) => go({ repo, branch, view: 'files', path })} isPage={exists} onOpenPage={openFile} />
      ) : view === 'settings' ? (
        <SettingsView site={site} open={settings} setOpen={setSettings} onSnippets={() => go({ repo, branch, view: 'snippets' })} panel={route.panel} onPanel={(panel) => go({ repo, branch, view: 'settings', panel })} onSaved={onSettings} nonce={nonce}
          app={<AppSettings looks={looks} onLooks={changeLooks} onStart={(id) => setSite((s) => s && ({ ...s, local: { ...s.local, first: s.repo === id } }))} />} />
      ) : (view === 'changes') ? (
        <ChangesView
          {...sending(site)} said={published} onOpen={openFile} onLost={setPullError} review={review}
          ask={site.config.git.review === undefined && !direct.includes(site.repo) ? { yes: () => wantReviews(site), no: () => sayNo(site) } : null}
          onLeave={() => toBase(site)}
          onSee={(w) => go({ repo, branch, view: 'reviews', review: reviewId(w.part, w.number) })}
          onSetUp={() => go({ repo, branch, view: 'settings', panel: 'app' })}
        />
      ) : view === 'reviews' && review.state && !review.state.on ? (
        <main className="list stack"><h1>Reviews</h1><p>{review.state.why ?? 'This site does not ask for reviews. You can turn that on under Site settings, Reviews.'}</p></main>
      ) : view === 'reviews' ? (
        <ReviewsView
          site={site} reviews={reviews} which={readReviewId(route.review)}
          onWhich={(w) => go({ repo, branch, view: 'reviews', review: w ? reviewId(w.part, w.number) : undefined })}
          onSetUp={() => go({ repo, branch, view: 'settings', panel: 'app' })}
          // What went in is not here yet, and it can be the review this folder is on.
          onMerged={() => (review.look(), void getGit(site, true).then(setGit, () => {}))}
        />
      ) : (view === 'combine') ? (
        <CombineView site={site} onBack={() => go({ repo, branch, view: 'changes' })} onDone={(state) => {
          setGit(state);
          void received(site);
          go({ repo, branch, view: 'changes' });
          setPublished('Combined. Look it over, and publish when you are ready.');
        }} />
      ) : view === 'site' && workspace.available ? (
        <SiteView site={site} pages={pages} workspace={workspace} onRun={setRun} />
      ) : (
        <ContentList
          site={site}
          pages={pages}
          query={route}
          onQuery={onQuery}
          unsaved={unsavedPages}
          offline={offline}
          online={onlineSite}
          onOpen={openFile}
          onTab={(path) => openTab(path, false)}
          onTranslate={(path, to) => setTranslating({ path, to })}
          onNew={newPage}
          canRun={workspace.available}
          onRun={setRun}
          onPins={(pins) => {
            changes.current++;
            setSite((s) => s && { ...s, pins });
          }}
          onMoved={moved}
          onSettings={() => (setSettings(null), onSettings())}
          settingsWait={unsavedSettings}
          onSaved={onSaved}
          onChanged={setPublished}
          onDeleted={(files) => {
            onSaved(files);
            files.forEach(({ path }) => setDraft(path, () => undefined));
          }}
        />
      )}
      </Boundary>
      {finding !== null && site && (
        <Palette
          commands={commands(site)}
          start={finding}
          searchFor={(q) => ({ id: 'search', label: `Search all pages for “${q}”`, kind: 'Search', hint: 'In titles, tags and text', run: () => go({ repo, branch, view: 'content', q }) })}
          onClose={() => setFinding(null)}
        />
      )}
      {replacing !== null && site && <ReplaceDialog site={site} start={replacing} unsaved={unsavedPages} onSaved={onSaved} onOpen={openFile} onClose={() => setReplacing(null)} />}
      {creating && site && <NewPage site={site} paths={pages.map((f) => f.path)} folder={route.folder ?? ''} language={route.lang?.startsWith('!') ? '' : route.lang ?? ''} workspace={workspace} onClose={() => setCreating(false)} onTemplates={() => received(site)} onCreate={(...made) => void create(...made)} />}
      {translating && site && (
        <Translate
          site={site} path={translating.path} to={translating.to} title={titleOf(site, translating.path)}
          read={async () => {
            const page = drafts[translating.path] ?? await openPage(site, translating.path);
            return draftText(page, site) ?? page.original;
          }}
          onCreate={(path, text) => {
            setTranslating(null);
            void create(path, text);
            // To read it over, or to translate it from.
            setBeside(translating.path);
          }}
          onClose={() => setTranslating(null)}
        />
      )}
      {choosing && site && (choosing === 'beside'
        ? <Palette name="Open beside" label="Which page do you want to read next to this one?" commands={toChoose(site, setBeside)} onClose={() => setChoosing(null)} />
        : <Palette name="Open a page" label="Which page do you want to open?" commands={toChoose(site, (path) => openTab(path, true))} onClose={() => setChoosing(null)} />)}
      {branching && site && (
        <BranchDialog
          site={site}
          git={git}
          unsaved={unsaved}
          onSwitched={(state) => {
            setGit(state);
            // Here, because the site is read again: that takes the window away before it can say that it closed.
            setBranching(false);
            // Every file can be another one now, also the settings: as if the site was just opened.
            setAttempt((n) => n + 1);
          }}
          onClose={() => setBranching(false)}
        />
      )}
      {choosingSaves && site && <SaveDialog site={site} changed={changed} onOpen={openFile} onSaved={onPagesSaved} onClose={() => setChoosingSaves(false)} />}
      {run && site && (
        <ScriptRun
          run={run}
          site={site}
          workspace={workspace}
          onApply={applyToPage}
          edited={Object.keys(drafts).filter((p) => isDirty(drafts[p]))}
          onSaved={onSaved}
          onDisk={async (paths) => {
            // A page without edits is opened again; one with edits is combined when it is saved.
            setDrafts((all) => Object.fromEntries(Object.entries(all).filter(([p, d]) => isDirty(d) || !paths.includes(p))));
            await received(site);
          }}
          onClose={() => setRun(null)}
        />
      )}
      </div>
    </div>
    </Extensions>
    </MediaToolsContext>
    </NonceContext>
    </AiProvider>
  );
}
