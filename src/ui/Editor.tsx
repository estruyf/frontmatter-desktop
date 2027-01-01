import { EditorView } from '@codemirror/view';
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, CopyPlus, ExternalLink, FileCode2, FolderInput, FolderOpen, History, Languages, MoreHorizontal, MoveHorizontal, Pencil, Play, Sparkles, Trash2, Undo2 } from 'lucide-react';
import { folderFor } from '../core/config';
import type { ImageSize } from '../core/imageRules';
import { createSlug, previewPath } from '../core/create';
import { decodeEmoji } from '../core/emoji';
import { contentTypeFor } from '../core/fields';
import { parseFile, sameValue, updateFile } from '../core/frontmatter';
import { type Clicked, locate } from '../core/locate';
import { fileMarkdown, imageMarkdown, bundleOf, imageValue, mediaFolder, resolveImage, uploadPath } from '../core/media';
import { translationsOf } from '../core/move';
import { basename, isImage, isUploadable } from '../core/paths';
import { rebase } from '../core/rebase';
import { scriptsFor } from '../core/scripts';
import { type FoundSnippet, forPage } from '../core/snippetFind';
import { ChatPanel, useAi } from './ai';
import { closesOnLeave } from './closing';
import { Divider, PanelToggle, paneStyle, PREVIEW, sideOf, useLayout, type View, ViewSwitch, VIEWS } from './panes';
import { PanelView } from './extensibility';
import { FieldSiteContext } from './MoreFields';
import type { Field, FileChange, FrontMatterData, PageFile, Script, Site, Snippet } from '../core/types';
import { ApiError, assetUrl, saveFiles, showInFolder, undoChange } from './api';
import type { PendingRun } from './App';
import { follow, useAutosave } from './autosave';
import { checkPage } from './check';
import { CheckPanel } from './CheckPanel';
import { fitOf, usualValues } from '../core/fits';
import { AddToType, TypeHints } from './TypeHints';
import { addChoice } from '../core/choices';
import { changeSettings } from './changeSettings';
import { TemplateDialog } from './TemplateDialog';
import { CombineDialog, planFor } from './CombineView';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';
import { Fields } from './Fields';
import { LinkIdeas } from './LinkIdeas';
import { LinkedFrom } from './LinkedFrom';
import { filesIn } from './FolderMenu';
import { HistoryDialog } from './HistoryDialog';
import { checkUpload, type Images, ImagesContext, type Picked, prepareImage, toBase64 } from './images';
import { show } from './found';
import { type InsertText, MarkdownEditor } from './MarkdownEditor';
import { MediaDialog } from './MediaDialog';
import { type Move, MovePage } from './PageActions';
import { HEAD, replaceText, restore, TEXT, usePageHistory } from './pageHistory';
import { usePreferences } from './preferences';
import { type Proof, showIssue } from './proof';
import { TextReview, useTextReview } from './TextReview';
import { afterSave, combine, dataOf, filesFor, NAME_TAKEN } from './publish';
import { asChanges, baseOf, brokenIn, type Draft, freshDraft as fresh, imageUrl, isDirty, openPage, type SetDraft, type Saved, store, stored, draftText, wholeText, withText, withHead } from './site';
import { RawEditor } from './RawEditor';
import { SiteFrame } from './SiteFrame';
import { MediaInsert, SnippetDialog, type UseSnippet } from './SnippetsView';
import type { Workspace } from './workspace';
import { WritingPreview } from './WritingPreview';

function measureEditorHead(head: HTMLDivElement) {
  const observer = new ResizeObserver(() => {
    // A tab that is not shown has no size, and has to look right as soon as it is.
    if (!head.checkVisibility()) {
      return;
    }
    head.parentElement?.style.setProperty('--editor-head-height', `${head.getBoundingClientRect().height}px`);
  });
  observer.observe(head);
  return () => observer.disconnect();
}

interface Clash {
  theirs: { sha: string; text: string };
  fields: Array<string | null>;
}

interface Props {
  site: Site;
  page: PageFile;
  draft: Draft | undefined;
  localSaved: boolean;
  setDraft: SetDraft;
  onSaved: Saved;
  nonce: string;
  workspace: Workspace;
  onRun: (run: PendingRun) => void;
  /** The page was deleted or a new one thrown away. */
  onGone: () => void;
  /** Files in the folder were changed from outside the editor. */
  onReload?: () => void;
  /** A second page to read, in the place of the panel. */
  beside?: ReactNode;
  /** Make a snippet, of this text when there is some. */
  onSnippet?: (text: string) => void;
  onChooseBeside: () => void;
  onCloseBeside: () => void;
  /** Every page of the site, to rename this one or to move it. */
  pages: PageFile[];
  onMoved: (moves: Move[], changed?: string[]) => Promise<void>;
  /** Every page with changes that are not saved. */
  unsavedPages: string[];
  /** The same page in another language: to open, to read next to it, or to make. */
  onOpen: (path: string) => void;
  onBeside: (path: string) => void;
  onTranslate: (path: string, to: string) => void;
  onBack: () => void;
  back: string;
  /** Whether the site shows this page as it is here. Null when it is not known, or there is no site online. */
  online: boolean | null;
  /** There is no version of it online yet to go back to. */
  neverOnline: boolean;
  onPublish: () => void;
  /** The settings of the site changed. */
  onSettings: (path: string, text: string) => Promise<void>;
  /** There are changes in them that are not saved. */
  settingsWait: boolean;
  /** Find something in all pages. */
  onFindAll?: (find: string) => void;
}

export function Editor({ site, page, draft, localSaved, setDraft, onSaved, nonce, workspace, onRun, onGone, onReload, beside, onSnippet, onChooseBeside, onCloseBeside, pages, onMoved, unsavedPages, onOpen, onBeside, onTranslate, onBack, back, online, neverOnline, onPublish, onSettings, settingsWait, onFindAll }: Props) {
  const { config } = site;
  const { path } = page;
  const [error, setError] = useState<ApiError | null>(null);
  const [saving, setSaving] = useState<'' | 'Saving…'>('');
  const [saved, setSaved] = useState('');
  const [clash, setClash] = useState<Clash | null>(null);
  /** The two versions are looked at side by side. */
  const [combining, setCombining] = useState(false);
  const [choosing, setChoosing] = useState<{ done: (picked: Picked) => void; all: boolean; size?: ImageSize } | null>(null);
  // Several images dropped at once are asked about one after the other.
  const [adding, setAdding] = useState<Array<{ picked: Picked; insert: InsertText; preferred?: Snippet; selection?: string }>>([]);
  const [snippet, setSnippet] = useState<{ selection: string; insert: InsertText; /** One that is in the text already. */ change?: FoundSnippet } | null>(null);
  const [looking, setLooking] = useState(false);
  const [moving, setMoving] = useState<'rename' | 'move' | null>(null);
  const [undoing, setUndoing] = useState(false);
  /** Fields only this page has are added to its page type. */
  const [widening, setWidening] = useState(false);
  const [templating, setTemplating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [side, setTab] = useState<'fields' | 'check' | 'chat'>('fields');
  const ai = useAi();
  /** Pieces of the text that the next message in the chat is about. */
  const [quotes, setQuotes] = useState<string[]>([]);
  const panes = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useLayout();
  /** Go to a part of the panel, which opens for it. */
  const setSide = (next: typeof side) => {
    setTab(next);
    setLayout({ closed: false });
  };
  // A site that can't run here has no view for it; the choice is kept for one that can.
  const views = VIEWS.filter((v) => v.id !== 'site' || workspace.available);
  const view = views.some((v) => v.id === layout.view) ? layout.view : 'standard';
  const now = useRef(view);
  now.current = view;
  const setView = (next: View) => {
    setLayout({ view: next, before: view === 'focus' ? layout.before : view });
    if (next !== 'focus') {
      onCloseBeside();
    }
    if (next === 'preview' || next === 'site') {
      store(PREVIEW, next);
    }
  };
  const leaveFocus = useRef(() => {});
  leaveFocus.current = () => setLayout({ view: layout.before === 'focus' ? 'standard' : layout.before, before: layout.before });
  const hasBeside = !!beside;
  useEffect(() => {
    // The focus view has no room for it.
    if (hasBeside && now.current === 'focus') {
      leaveFocus.current();
    }
  }, [hasBeside]);
  useEffect(() => {
    if (view !== 'focus') {
      return;
    }
    // Before the text gets the key: there, Escape first closes the "/" menu when it is open.
    const exit = (e: KeyboardEvent) => e.key === 'Escape' && panes.current?.checkVisibility() && !(e.target as Element | null)?.closest?.('.ai-inline') && !document.querySelector('dialog[open], .cm-tooltip-autocomplete') && leaveFocus.current();
    document.addEventListener('keydown', exit, true);
    return () => document.removeEventListener('keydown', exit, true);
  }, [view]);
  const reserved = useRef(new Set<string>());

  const loaded = !!draft;
  useEffect(() => {
    if (loaded) {
      return;
    }
    let current = true;
    openPage(site, path).then(
      (p) => current && setDraft(path, (d) => d ?? p),
      (e) => current && setError(e as ApiError),
    );
    return () => {
      current = false;
    };
  }, [loaded, site, path, setDraft]);

  const draftNow = useRef(draft);
  draftNow.current = draft;
  const bodyNow = useRef('');
  bodyNow.current = draft?.body ?? '';
  const titleNow = useRef('');
  /** The page as it is now, for a script that starts from a field. */
  const runNow = useRef<(script: Script, field: string) => void>(() => {});
  const openNow = useRef(onOpen);
  openNow.current = onOpen;
  const addNow = useRef<(field: Field, value: string) => Promise<void>>(async () => {});
  const canRun = workspace.available;
  const fieldSite = useMemo(() => ({ site, path, body: () => bodyNow.current, title: () => titleNow.current, onAction: canRun ? (script: Script, field: string) => runNow.current(script, field) : undefined, onOpen: (to: string) => openNow.current(to), onAddChoice: site.canPush ? (field: Field, value: string) => addNow.current(field, value) : undefined }), [site, path, canRun]);
  const saveNow = useRef<() => Promise<void>>(async () => {});
  /** Fields that keep something of their own while they are filled in start again after an undo. */
  const [turn, setTurn] = useState(0);
  const dates = useMemo(() => [...new Set(config.contentTypes.flatMap((t) => t.fields).filter((f) => f.isModifiedDate).map((f) => f.name))], [config]);
  const past = usePageHistory(site, draft, dates, (to, names) => {
    setSaved('');
    setError(null);
    const dom = panes.current?.querySelector<HTMLElement>('.writing .cm-editor');
    const text = dom && EditorView.findFromDOM(dom);
    const back = (d: Draft) => restore(d, to, dates.filter((n) => !names.includes(n)), (p) => site.media.some((m) => m.path === p), names.includes(HEAD) ? site : undefined);
    if (text) {
      replaceText(text, to.body);
    }
    setDraft(path, (d) => d && back(d));
    const fields = names.filter((n) => n !== TEXT && n !== HEAD);
    if (fields.length === 0) {
      return;
    }
    const all = config.contentTypes.flatMap((t) => t.fields);
    if (fields.some((n) => all.some((f) => f.name === n && /^(json|customField|block|fields)$/.test(f.type)))) {
      setTurn((n) => n + 1);
    }
    // It can be somewhere else than where someone looks.
    if (fields.some((n) => !panes.current?.querySelector(`.page-heading [data-field="${CSS.escape(n)}"]`))) {
      setSide('fields');
    }
    requestAnimationFrame(() => requestAnimationFrame(() => fields.forEach((n, i) => {
      const el = panes.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(n)}"]`);
      if (i === 0) {
        el?.scrollIntoView({ block: 'nearest' });
      }
      el?.animate([{ backgroundColor: 'var(--accent-soft)' }, { backgroundColor: 'transparent' }], 1200);
    })));
  });
  const history = useRef(past);
  history.current = past;
  useEffect(() => {
    /** Whether an undo there is about the page. A box for something else, such as the chat, has its own. */
    const about = (e: Event) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!panes.current?.checkVisibility() || panes.current.inert || document.querySelector('dialog[open]')) {
        return false;
      }
      if (!el?.closest('input:not([type="checkbox"], [type="radio"]), textarea, [contenteditable="true"]')) {
        return true;
      }
      // What is typed there is not in the page yet.
      const waits = el.closest('textarea.code') || (el.closest('.tags') && (el as HTMLInputElement).value);
      return panes.current.contains(el) && !waits && !!el.closest('.cm-content, [data-field]') && !el.closest('.ai-inline');
    };
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const redo = (key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !/Mac/.test(navigator.platform));
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (key === 'z' || redo) && about(e)) {
        e.preventDefault();
        e.stopPropagation();
        history.current[redo ? 'redo' : 'undo']();
      }
    };
    // From the menu of the app or of the browser.
    const onInput = (e: InputEvent) => {
      if (/^history(Undo|Redo)$/.test(e.inputType) && about(e)) {
        e.preventDefault();
        e.stopPropagation();
        history.current[e.inputType === 'historyRedo' ? 'redo' : 'undo']();
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('beforeinput', onInput, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('beforeinput', onInput, true);
    };
  }, []);
  /** What was saved last, to know that a save worked. */
  const written = useRef<Draft | null>(null);
  /** A save by the person, and not by itself: the place to go back to. */
  const saveHere = useRef(async () => {});
  saveHere.current = async () => {
    const at = draftNow.current;
    if (!at) {
      return;
    }
    if (isDirty(at)) {
      await saveNow.current();
      if (written.current !== at) {
        return;
      }
    }
    history.current.setMark(at);
  };
  const [proof, setProof] = useState<Proof | null>(null);
  const textView = () => {
    const dom = panes.current?.querySelector<HTMLElement>('.writing .cm-editor');
    return dom ? EditorView.findFromDOM(dom) : null;
  };
  const textReview = useTextReview(site, () => titleNow.current, textView);
  const auto = usePreferences().autosave === 'on' && site.canPush;
  /** The page is on its way out, so nothing of it is to be saved any more. */
  const gone = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Of the tabs, only the one that is shown.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's' && panes.current?.checkVisibility()) {
        e.preventDefault();
        void saveHere.current();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  useAutosave(path, draft, auto && !!draft && isDirty(draft) && !brokenIn(draft) && !saving && !clash && !error && !gone.current, () => (gone.current ? Promise.resolve() : saveNow.current()));

  // While it saves nothing can be typed, which also takes the cursor away. It goes back after.
  const cursor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!saving && cursor.current) {
      if (document.activeElement === document.body && cursor.current.isConnected) {
        cursor.current.focus({ preventScroll: true });
      }
      cursor.current = null;
    }
  }, [saving]);

  const parsed = useMemo(() => (draft ? parseFile(baseOf(draft)) : null), [draft?.original, draft?.raw]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The last values that could be read. */
  const readable = useRef<FrontMatterData>({});
  const data = useMemo(() => {
    // Halfway a line in the raw front matter there are none, and then the title would come and go.
    if (draft?.raw !== undefined && parsed?.problem && Object.keys(parsed.data).length === 0) {
      return readable.current;
    }
    const next: FrontMatterData = { ...parsed?.data, ...draft?.changes };
    Object.keys(next).forEach((k) => next[k] === undefined && delete next[k]);
    readable.current = next;
    return next;
  }, [parsed, draft?.raw, draft?.changes]);

  // A little behind the typing, which goes first.
  const looked = useDeferredValue(draft);
  const check = useMemo(() => {
    try {
      return looked && config.health.enabled ? checkPage(site, path, dataOf(looked), looked.body, looked.uploads.map((u) => u.path)) : null;
    } catch {
      return null;
    }
  }, [site, path, config, looked]);

  if (!draft || !parsed) {
    return (
      <div className="empty" role={error ? 'alert' : 'status'}>
        <p>{error ? error.message : 'Opening…'}</p>
      </div>
    );
  }

  const type = contentTypeFor(data, path, config);
  const broken = brokenIn(draft);
  const dirty = isDirty(draft);
  const locked = !site.canPush || !!saving;
  const title = String(data[config.seo.titleField] || data.title || basename(path));
  const update = (change: (d: Draft) => Draft) => {
    setSaved('');
    if (auto) {
      // It tries again after the next change.
      setError(null);
    }
    setDraft(path, (d) => d && change(d));
  };
  const setField = (name: string, value: unknown) =>
    update((d) => {
      const { [name]: _, ...changes } = d.changes;
      const before = parsed.data[name];
      // Emptying something that was never filled in is not a change.
      const same = sameValue(value, before) || ((value === undefined || value === '') && (before === undefined || before === null));
      return { ...d, changes: same ? changes : { ...changes, [name]: value } };
    });

  titleNow.current = title;
  const slugTitle = decodeEmoji(String(data[config.seo.titleField] ?? '')).trim();
  const generateSlug = (name: string) => {
    const slug = createSlug(slugTitle, data, path, config, type.slugTemplate);
    if (!slug) {
      setError(new ApiError('No slug could be generated. Change the title or enter a slug manually.', 0));
      return;
    }
    setError(null);
    setField(name, `${config.naming.slugPrefix}${slug}${config.naming.slugSuffix}`);
    for (const field of type.fields) {
      if (field.name !== name && field.default === '{{slug}}') setField(field.name, slug);
    }
  };

  const shas = new Map(site.media.map((m) => [m.path, m.sha]));
  const pending = new Map(draft.uploads.map((u) => [u.path, u.url]));
  const exists = (p: string) => shas.has(p) || pending.has(p);
  const urlOf = (p: string) => pending.get(p) ?? assetUrl(site, p, shas.get(p)!);
  const imageFolder = mediaFolder([...shas.keys()], path, type, config);

  const pickedFrom = (p: string, url: string): Picked => ({ path: p, url, value: imageValue(p, path, type, config), meta: site.media.find((m) => m.path === p)?.meta });
  const mediaSnippets = config.snippets.filter((s) => s.isMediaSnippet);

  const addUpload = async (given: File, folder = imageFolder): Promise<Picked> => {
    const known = given.name && isUploadable(given.name) ? given.name : `image.${given.type.split('/')[1]?.replace('jpeg', 'jpg')}`;
    const file = await prepareImage(known === given.name ? given : new File([given], known, { type: given.type }), config);
    const { name } = file;
    checkUpload(name, file.size);
    const base64 = await toBase64(file);
    // Two images dropped together are both still unknown to the site, hence `reserved`.
    const target = uploadPath(folder, name, (p) => exists(p) || reserved.current.has(p));
    reserved.current.add(target);
    const upload = { path: target, base64, url: URL.createObjectURL(file) };
    update((d) => ({ ...d, uploads: [...d.uploads, upload] }));
    return pickedFrom(target, upload.url);
  };

  const images: Images = {
    urlFor: (value) => {
      if (/^(https:)?\/\//i.test(value)) {
        return value;
      }
      const found = resolveImage(value, path, config, exists);
      return found && urlOf(found);
    },
    choose: (done, all = false, size) => setChoosing({ done, all, size }),
    add: (file, folder) => addUpload(file, folder),
  };

  /** Put a snippet in the text, so that its form can be opened again. */
  const using = (insert: InsertText, wrapped = config.wrapSnippets): UseSnippet => (given, made) => {
    const next = made ? forPage(made.snippet, made.values, given, path, { ...config, wrapSnippets: wrapped }) : { text: given, wrapped: undefined };
    insert(next.text, next.wrapped);
  };
  const scripts = scriptsFor(config.scripts, type);
  addNow.current = async (field, value) => {
    if ((await changeSettings(site, settingsWait, onSettings, (sources) => addChoice(sources, type.name, field, value))) === 0) {
      throw new Error('The choices of this field are not where they were. Add it under Site settings.');
    }
  };
  runNow.current = (script, field) => onRun({ script, field, targets: [{ path, data }] });
  const livePath = previewPath(path, data, type, folderFor(path, config), config);
  const fit = fitOf(data, path, config);

  /** Write the page to the folder. It is short, and one can go on typing: that is kept. */
  const save = async () => {
    cursor.current = panes.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    setSaving('Saving…');
    setError(null);
    setSaved('');
    let next = draft;
    let merged = false;
    try {
      for (;;) {
        const { text, files } = filesFor(site, path, next);
        try {
          await write(files, text, merged);
          return;
        } catch (e) {
          const api = e as ApiError;
          if (api.status === 409 && next.sha === null) {
            throw new Error(NAME_TAKEN);
          }
          if (api.status !== 409 || !api.conflicts.includes(path) || merged) {
            throw e;
          }
          // The file is another one now. Edits to different things can simply be combined.
          const { draft: combined, theirs, clashes } = await combine(site, path, next);
          if (clashes.length > 0) {
            // Both changed the text, which often is another paragraph of it.
            const mine = draftText(next, site);
            const plan = mine === null ? null : planFor(site, path, { before: next.original, mine, theirs: theirs.text });
            if (!plan || plan.clashes.length > 0) {
              setClash({ theirs, fields: clashes });
              return;
            }
            next = { ...withText(fresh(theirs.sha, theirs.text, next.revision), plan.build({})), uploads: next.uploads };
          } else {
            next = combined;
          }
          merged = true;
        }
      }
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setSaving('');
    }
  };

  saveNow.current = async () => {
    if (dirty && !locked && !clash) {
      await follow(save());
    }
  };
  const write = async (files: FileChange[], text: string, merged: boolean) => {
    const result = await saveFiles(site, files);
    onSaved(files, result.shas, path);
    written.current = draft;
    const mine = merged ? filesFor(site, path, draft).text : null;
    const now = draftNow.current;
    setDraft(path, (d) => (d ? afterSave(draft, d, result.shas[path], text, mine) : fresh(result.shas[path], text)));
    setSaved(now && (now.body !== draft.body || now.changes !== draft.changes || now.raw !== draft.raw || now.uploads !== draft.uploads) ? '' : result.warning || (merged ? 'Saved, together with changes someone else made in the meantime.' : 'Saved.'));
  };

  const settle = (choice: boolean) => {
    if (!clash) {
      return;
    }
    const { theirs } = clash;
    update((d) => {
      if (!choice) {
        return fresh(theirs.sha, theirs.text, d.revision + 1);
      }
      const mine = asChanges(d);
      return { ...mine, sha: theirs.sha, original: theirs.text, body: mine.raw === undefined ? rebase(d.original, theirs.text, mine.changes, d.body).body : d.body, revision: d.revision + 1 };
    });
    setClash(null);
  };

  /** Take over what the AI tool wrote, together with what was typed since it was asked. */
  const takeProposal = (text: string, asked: string | null): boolean => {
    let next = text;
    const mine = draftText(draft, site);
    if (asked !== null && mine !== null && mine !== asked) {
      const [then, now] = [parseFile(asked), parseFile(mine)];
      const names = new Set([...Object.keys(then.data), ...Object.keys(now.data)]);
      const typed = Object.fromEntries([...names].filter((n) => !sameValue(then.data[n], now.data[n])).map((n) => [n, now.data[n]]));
      const both = rebase(asked, text, typed, now.body);
      if (both.clashes.length === 0) {
        next = updateFile(text, typed, both.body, config);
      } else if (!confirm('You changed the same part of this page after you asked. Use this, and lose those newer changes?')) {
        return false;
      }
    }
    setDraft(path, (d) => d && withText(d, next));
    return true;
  };

  const askAbout = (text: string) => {
    if (view !== 'standard') {
      setView('standard');
    }
    onCloseBeside();
    setSide('chat');
    setQuotes((all) => (all.includes(text) ? all : [...all, text]));
  };

  /** Show a place in the text, with the cursor in it. */
  const jump = ({ from, to }: { from: number; to: number }, cursor?: number) => {
    requestAnimationFrame(() => {
      const dom = panes.current?.querySelector<HTMLElement>('.writing .cm-editor');
      const text = dom && EditorView.findFromDOM(dom);
      if (text) {
        const end = text.state.doc.length;
        text.dispatch({ selection: cursor === undefined ? { anchor: Math.min(from, end), head: Math.min(to, end) } : { anchor: Math.min(cursor, end) }, effects: [EditorView.scrollIntoView(Math.min(cursor ?? from, end), cursor === undefined ? { y: 'center' } : { y: 'nearest', yMargin: 140 }), show.of({ from: Math.min(from, end), to: Math.min(to, end) })] });
        text.focus();
      }
    });
  };
  /** Show a field, wherever it is. */
  const toField = (name: string) => {
    const inHeading = name === titleField?.name;
    if (!inHeading) {
      if (layout.raw) {
        setLayout({ raw: false });
      }
      setSide('fields');
    }
    setTimeout(() => {
      const el = panes.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(name)}"]`);
      const folded = el?.closest('details');
      if (folded) {
        folded.open = true;
      }
      el?.scrollIntoView({ block: 'center' });
      el?.animate([{ backgroundColor: 'var(--accent-soft)' }, { backgroundColor: 'transparent' }], 1200);
      el?.querySelector<HTMLElement>('input, textarea, select, button')?.focus({ preventScroll: true });
    }, 60);
  };
  /** Go to what was clicked in a preview. Says whether it is on this page at all. */
  const pick = (clicked: Clicked, line = 1): boolean => {
    // What reads the text itself knows the line. The words are looked for from there on.
    const start = line > 1 ? draft.body.split('\n', line - 1).join('\n').length + 1 : 0;
    const known = Object.fromEntries(type.fields.flatMap((f) => (line === 1 && f.name in data ? [[f.name, data[f.name]]] : [])));
    const place = locate(clicked, draft.body.slice(start), view === 'site' ? known : {}, titleField?.name ?? config.seo.titleField);
    if (!place) {
      if (view !== 'site') {
        jump({ from: start, to: start }, start);
      }
      return view !== 'site';
    }
    if ('field' in place) {
      if (place.field !== titleField?.name) {
        // The fields are where the preview is now.
        setView('standard');
      }
      toField(place.field);
    } else {
      jump({ from: place.at.from + start, to: place.at.to + start }, place.cursor + start);
    }
    return true;
  };
  const problems = check?.findings.filter((f) => f.level !== 'info').length ?? 0;
  const pictures = type.fields.filter((f) => f.type === 'image');
  const picture = pictures.find((f) => f.isPreviewImage) ?? pictures.find((f) => f.name === 'preview') ?? pictures[0];
  const pictureValue = picture && data[picture.name];
  const share = {
    title,
    description: String(data[config.seo.descriptionField] ?? ''),
    path: livePath,
    image: typeof pictureValue === 'string' ? images.urlFor(pictureValue) : imageUrl(site, pictureValue, path),
  };

  /** JSON front matter is in the text itself. */
  const raw = layout.raw && parsed.kind !== 'json';
  // The two views with a preview have that in the panel, whatever its tab was.
  const two = !!beside && view !== 'focus';
  const panel = two ? 'beside' : view === 'preview' || view === 'site' ? view : side;
  const titleField = type.fields.find((f) => f.name === config.seo.titleField) ?? type.fields.find((f) => f.name === 'title');
  /** What is filled in once, or by itself, is out of the way until someone asks for it. */
  const seldom = type.fields.filter((f) => f !== titleField && !f.required && (f.type === 'slug' || (f.type === 'string' && f.name === 'slug') || f.isModifiedDate));
  const usual = type.fields.filter((f) => f !== titleField && !seldom.includes(f));
  const fieldsOf = (fields: typeof type.fields) => (
    <Fields key={`${draft.revision} ${turn}`} fields={fields} among={type.fields} data={data} config={config} disabled={!site.canPush || !parsed.editable} onChange={(changes) => Object.entries(changes).forEach(([n, v]) => setField(n, v))} onGenerateSlug={slugTitle ? generateSlug : undefined} />
  );
  const named = (names: string[] = []) => (names.includes(HEAD) ? 'the front matter' : names.length > 2 ? `${names.length} changes` : names.map((n) => (n === TEXT ? 'the text' : type.fields.find((f) => f.name === n)?.title || n)).join(' and '));
  const summary = pages.find((p) => p.path === path && p.sha);
  const others = translationsOf(path, config).map((o) => ({ ...o, there: pages.some((p) => p.path === o.path) }));
  const isNew = draft.sha === null;
  const discard = () => {
    if (!confirm(isNew ? 'Throw away this new page?' : 'Discard your changes to this file?')) {
      return;
    }
    if (isNew) {
      gone.current = true;
      onGone();
    }
    setDraft(path, (d) => (isNew ? undefined : d && fresh(d.sha, d.original, d.revision + 1)));
  };
  const here = site.local.platform === 'macos' ? 'this Mac' : 'this computer';
  const status = saving || (auto ? (dirty ? (error || clash || broken ? 'Not saved' : 'Saving…') : `Saved on ${here}`) : saved || (dirty ? (localSaved ? 'Saved on this device' : 'Unsaved changes') : ''));
  const steps = { Undo: { what: named(past.undoes), run: past.undoes && past.undo }, Redo: { what: named(past.redoes), run: past.redoes && past.redo } };
  /** Only next to the text by itself: the other views are there for what is in the panel. */
  const canClose = view === 'standard' && !two;
  const width = two ? 'previewSide' : sideOf(view);
  return (
    <FieldSiteContext value={fieldSite}>
    <ImagesContext value={images}>
      <div className={`editor view-${view}${layout.wide ? ' text-wide' : ''}${two ? ' with-beside' : ''}${canClose && layout.closed ? ' panel-closed' : ''}`}>
        <div className="editor-head" ref={measureEditorHead}>
          <h1 className="visually-hidden">{title}</h1>
          <div className="grow row where">
            <button className="link" onClick={onBack}>{back}</button>
            <span aria-hidden className="muted">/</span>
            <span role="status" className={saved && !auto ? 'saved' : 'muted'}>{auto && !dirty && !saving && <Check size={15} aria-hidden />}{saved && auto && !/^Saved\.?$/.test(saved) ? saved : status}</span>
          </div>
          {others.length > 0 && <LanguageMenu now={folderFor(path, config)!.locale!} others={others} canTranslate={site.canPush} {...{ onOpen, onBeside }} onTranslate={(to) => onTranslate(path, to)} />}
          <ViewSwitch view={view} views={views} two={two} onView={setView} />
          <details className="menu page-more" onClick={(e) => (e.target as HTMLElement).closest('button, a') && (e.currentTarget.open = false)} {...closesOnLeave}>
            <summary className="ghost" aria-label="More for this page" title="More for this page"><MoreHorizontal size={18} /></summary>
            <div>
              <p className="page-path">{path}</p>
              {draft.sha !== null && <button disabled={!!saving} onClick={() => setLooking(true)}><History size={16} aria-hidden /> Earlier versions</button>}
              <button onClick={onChooseBeside}><BookOpen size={16} aria-hidden /> Read another page beside it</button>
              {(view === 'standard' || view === 'focus') && <button aria-pressed={layout.wide} disabled={view === 'focus'} onClick={() => setLayout({ wide: !layout.wide })}><MoveHorizontal size={16} aria-hidden /> {layout.wide ? 'Use a column in the middle' : 'Use the full width'}</button>}
              {site.canPush && config.templatesFolder && !parsed.problem && <button onClick={() => setTemplating(true)}><CopyPlus size={16} aria-hidden /> Make a template of it…</button>}
              {scripts.length > 0 && workspace.available && <hr />}
              {workspace.available && scripts.map((s) => <button key={s.title} disabled={locked} onClick={() => onRun({ script: s, targets: [{ path, data }] })}><Play size={16} aria-hidden /> {s.title}</button>)}
              {summary && (
                <>
                  <hr />
                  <button disabled={dirty} onClick={() => setMoving('rename')}><Pencil size={16} aria-hidden /> Rename…</button>
                  <button disabled={dirty} onClick={() => setMoving('move')}><FolderInput size={16} aria-hidden /> Move to another folder…</button>
                  <button onClick={() => void showInFolder(site, path).catch((e: ApiError) => setError(e))}><FolderOpen size={16} aria-hidden /> Show in {filesIn(site.local.platform)}</button>
                </>
              )}
              {config.websiteHost && draft.sha !== null && <a href={config.websiteHost.replace(/\/$/, '') + livePath} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden /> Open on the website</a>}
              <hr />
              {(isNew || (dirty && !auto)) && !saving && <button onClick={discard}><Undo2 size={16} aria-hidden /> {isNew ? 'Throw away this page…' : 'Go back to your last save…'}</button>}
              {auto && past.mark && <button disabled={past.isAtMark()} onClick={past.toMark}><Undo2 size={16} aria-hidden /> {past.mark.saved ? 'Go back to your last save' : 'Go back to how you opened it'} ({past.mark.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})</button>}
              {online === false && !neverOnline && draft.sha !== null && !dirty && <button onClick={() => setUndoing(true)}><Undo2 size={16} aria-hidden /> Go back to the published version…</button>}
              {draft.sha !== null && site.canPush && <button className="danger" disabled={!!saving} onClick={() => setDeleting(true)}><Trash2 size={16} aria-hidden /> Delete page…</button>}
            </div>
          </details>
          {!auto && <button className="button primary" disabled={!dirty || locked || !!clash} onClick={() => void saveHere.current()}>Save</button>}
          {online === false && (auto || !dirty) && <button className={auto ? 'button primary' : 'button'} disabled={!!clash || !!broken} onClick={onPublish}>Publish this page</button>}
          {online && !dirty && <span className="state online is-online"><Check size={15} aria-hidden /> Online</span>}
          {canClose && <PanelToggle closed={layout.closed} onToggle={() => setLayout({ closed: !layout.closed })} />}
        </div>

        {!site.canPush && <p className="notice">You can read this site but not change it.</p>}
        {error && <p className="notice bad" role="alert">{error.message}</p>}
        {clash && (
          <div className="notice bad" role="alert">
            <p><strong>Someone else also changed {clash.fields.map((f) => (f === null ? 'the text' : `“${type.fields.find((x) => x.name === f)?.title || f}”`)).join(' and ')}.</strong> Which version do you want to keep?</p>
            <div className="row">
              {draftText(draft, site) !== null && <button className="button primary" onClick={() => setCombining(true)}>Combine the two…</button>}
              <button className="button" onClick={() => settle(true)}>Keep mine</button>
              <button className="button" onClick={() => settle(false)}>Use theirs and drop my changes</button>
            </div>
          </div>
        )}

        {clash && combining && draftText(draft, site) !== null && (
          <CombineDialog site={site} path={path} sides={{ before: draft.original, mine: draftText(draft, site)!, theirs: clash.theirs.text }} onClose={() => setCombining(false)} onUse={(text) => {
            update((d) => ({ ...withText(fresh(clash.theirs.sha, clash.theirs.text, d.revision), text), uploads: d.uploads }));
            setClash(null);
          }} />
        )}
        <div ref={panes} className="panes" style={paneStyle(layout[width])}>
          <section className="sheet" aria-label="Text">
            <MarkdownEditor key={draft.revision} site={site} path={path} steps={steps} above={titleField && <div className="page-heading">{fieldsOf([titleField])}</div>} focus={view === 'focus'} onFocus={() => (view === 'focus' ? leaveFocus.current() : setView('focus'))} typing={layout.typewriter} onTyping={(typewriter) => setLayout({ typewriter })} formatted={!layout.markdown} onFormatted={(formatted) => setLayout({ markdown: !formatted })} value={draft.body} readOnly={!site.canPush} nonce={nonce} onChange={(body) => update((d) => ({ ...d, body }))} onMedia={(picked, insert) => {
              if (mediaSnippets.length > 0) {
                setAdding((list) => [...list, { picked, insert }]);
              } else {
                const alt = picked.meta?.alt || picked.meta?.caption;
                insert(isImage(picked.path) ? imageMarkdown(picked.value, alt) : fileMarkdown(picked.value, picked.meta?.title || alt || basename(picked.path)));
              }
            }} onMakeSnippet={onSnippet} onSnippet={config.snippets.length > 0 || onSnippet ? (selection, insert) => setSnippet({ selection, insert }) : undefined} onChangeSnippet={(found, replace) => setSnippet({ selection: '', change: found, insert: (text, wrapped) => {
              if (!replace(wrapped ?? text)) {
                setError(new ApiError('The text changed in the meantime, so the snippet is left as it is.', 0));
              }
            } })} onAsk={ai.ready ? askAbout : undefined} title={share.title} onProof={setProof} onFindAll={onFindAll} onError={(m) => setError({ message: m, status: 0 } as ApiError)} />
          </section>

          <Divider key={width} panes={panes} side={layout[width]} onChange={(side) => setLayout({ [width]: side })} />
          <aside className="fields" aria-label={panel === 'beside' ? 'Second page' : panel === 'site' ? 'Site' : panel === 'preview' ? 'Preview' : 'Details'}>
            {(panel === 'preview' || panel === 'site') && workspace.available && (
              <div className="tabs" role="group" aria-label="Preview">
                <button aria-pressed={panel === 'preview'} onClick={() => setView('preview')}>How it reads</button>
                <button aria-pressed={panel === 'site'} onClick={() => setView('site')}>Your site</button>
              </div>
            )}
            {panel === side && (
              <div className="side-head">
                <div className="tabs" role="group" aria-label="Side">
                  <button aria-pressed={side === 'fields'} onClick={() => setSide('fields')}>Details</button>
                  {config.health.enabled && <button aria-pressed={side === 'check'} onClick={() => setSide('check')} title={problems > 0 ? `${problems} ${problems === 1 ? 'thing' : 'things'} to look at` : undefined}>Check {problems > 0 && <span className="muted">{problems}</span>}</button>}
                  {ai.ready && <button aria-pressed={side === 'chat'} onClick={() => setSide('chat')}><Sparkles size={15} aria-hidden /> Assistant</button>}
                </div>
                {/* At the same place as Markdown is for the text, which it is to the fields. */}
                {side === 'fields' && parsed.kind !== 'json' && <button className="ghost markdown-toggle" aria-label="Raw" aria-pressed={raw} title={raw ? 'Go back to the fields' : 'Show the front matter as it is written in the file, and change it by hand'} onClick={() => setLayout({ raw: !raw })}><FileCode2 size={16} aria-hidden /> <span>Raw</span></button>}
              </div>
            )}
            {panel === 'beside' && beside}
            {/* Kept while looking at the fields, so that the conversation is not lost. */}
            {ai.ready && <div className="side-body" hidden={panel !== 'chat'}><ChatPanel key={path} site={site} path={path} text={() => draftText(draft, site)} quotes={quotes} onQuotes={setQuotes} onApply={takeProposal} onChanged={() => onReload?.()} /></div>}
            {panel === 'check' && <div className="side-body"><CheckPanel site={site} check={check} share={share} proof={proof} onIssue={(issue) => {
              const text = textView();
              if (text) {
                showIssue(text, issue);
              }
            }} review={ai.ready && !locked && <TextReview review={textReview} />} onJump={jump} onField={toField} onFix={locked || !parsed.editable ? undefined : setField}>
              <TypeHints site={site} fit={fit} disabled={locked || !parsed.editable} usual={usualValues(fit, title, data, path, config)} onField={toField} onFill={(values) => Object.entries(values).forEach(([n, v]) => setField(n, v))} onType={(name) => setField('fmContentType', name)} onAdd={site.canPush ? () => setWidening(true) : undefined} />
              <LinkIdeas site={site} path={path} body={draft.body} linked={check?.linked ?? []} onJump={jump} onOpen={onOpen} onLink={locked ? undefined : ({ from, to, words }, address) => {
                const text = textView();
                // The list can be a moment behind what is typed.
                if (text?.state.sliceDoc(from, to) === words) {
                  text.dispatch({ changes: { from, to, insert: `[${words}](${address})` }, userEvent: 'input' });
                }
              }} />
              {page.sha && <LinkedFrom site={site} path={path} onOpen={onOpen} />}
            </CheckPanel></div>}
            {panel === 'site' && <SiteFrame workspace={workspace} path={livePath} unsaved={dirty} onPick={pick} />}
            {panel === 'preview' && <WritingPreview text={draft.body} mdx={/\.mdx$/i.test(path)} images={images} beside={panes} onPick={pick} />}
            {/* Kept as well, so that it is still where it was scrolled to. */}
            <div className="side-body" hidden={panel !== 'fields'}>
            {raw && <RawEditor key={draft.revision} text={wholeText(draft, site)} broken={broken} readOnly={!site.canPush} nonce={nonce} onChange={(typed) => update((d) => withHead(d, typed, site))} />}
            {!raw && parsed.problem && <p className="notice">{broken ? `The fields are back once line ${broken.line} of the file is right: ${broken.text}.` : parsed.problem}{site.canPush && (parsed.kind === 'yaml' || parsed.kind === 'toml' || broken) && <> <button className="link" onClick={() => setLayout({ raw: true })}>Change it under Raw</button></>}</p>}
            {!raw && (parsed.editable || Object.keys(parsed.data).length > 0) && (
              <>
                {fieldsOf(usual)}
                {seldom.length > 0 && (
                  <details className="seldom" open={stored('more-details', false)} onToggle={(e) => store('more-details', e.currentTarget.open)}>
                    <summary>Web address and other details</summary>
                    <div className="stack">{fieldsOf(seldom)}</div>
                  </details>
                )}
              </>
            )}
            <PanelView data={{ ...data, filePath: `${site.local.folder}/${path}` }} />
            {!raw && fit.extra.length > 0 && <p className="hint">Also in this file, and left as is: {fit.extra.join(', ')}.{site.canPush && <> <button className="link" onClick={() => setWidening(true)}>Add {fit.extra.length === 1 ? 'it' : 'them'} to the page type…</button></>}</p>}
            </div>
          </aside>
        </div>

        {templating && <TemplateDialog site={site} path={path} type={type} data={data} body={draft.body} onSaved={(name) => (setSaved(`“${name}” is a template now.`), onReload?.())} onClose={() => setTemplating(false)} />}
        {widening && <AddToType site={site} fit={fit} data={data} onSettings={onSettings} waiting={settingsWait} onClose={() => setWidening(false)} />}
        {snippet && (
          <SnippetDialog snippets={snippet.change ? [snippet.change.snippet] : config.snippets} filled={snippet.change?.values} config={config} selection={snippet.selection} action={snippet.change ? 'Change' : 'Insert'} onUse={using(snippet.insert, snippet.change?.wrapped || undefined)} onClose={() => setSnippet(null)} onNew={snippet.change ? undefined : onSnippet && (() => onSnippet(snippet.selection.trim()))} onMedia={(preferred) => {
            const { insert, selection } = snippet;
            images.choose((picked) => setAdding((list) => [...list, { picked, insert, preferred, selection }]), true);
          }} />
        )}
        {adding.length > 0 && (
          <MediaInsert key={adding[0].picked.path} {...adding[0]} snippets={mediaSnippets} config={config} action="Insert" onUse={using(adding[0].insert)} onClose={() => setAdding((list) => list.slice(1))} />
        )}
        {looking && (
          <HistoryDialog site={site} path={path} now={draftText(draft, site) ?? draft.original} unsaved={dirty} onUse={(text) => setDraft(path, (d) => d && withText(d, text))} onClose={() => setLooking(false)} />
        )}
        {deleting && (
          <Confirm
            title={`Delete “${title}”?`}
            action="Delete"
            onClose={() => setDeleting(false)}
            onConfirm={async () => {
              const files: FileChange[] = [{ path, baseSha: draft.sha, remove: true }];
              await saveFiles(site, files);
              gone.current = true;
              onGone();
              onSaved(files);
              setDraft(path, () => undefined);
            }}
          >
            <p>This removes <code>{path}</code>. The file is deleted from the folder on this computer.</p>
          </Confirm>
        )}
        {moving && summary && <MovePage site={site} page={summarise(summary, site)} how={moving} pages={pages.map((p) => summarise(p, site))} unsaved={unsavedPages} onClose={() => setMoving(null)} onMoved={onMoved} />}
        {undoing && (
          <Confirm
            title={`Undo all changes to “${title}”?`}
            action="Undo changes"
            onClose={() => setUndoing(false)}
            onConfirm={async () => {
              await undoChange(site, path);
              setDraft(path, () => undefined);
              onReload?.();
            }}
          >
            <p>The page goes back to how it is on your site. What you changed since is gone.</p>
          </Confirm>
        )}
        {choosing && (
          <MediaDialog
            site={site}
            all={choosing.all}
            size={choosing.size}
            home={bundleOf(path, type)}
            taken={(p) => pending.has(p)}
            onSaved={onSaved}
            onClose={() => setChoosing(null)}
            onPick={(p, meta) => {
              choosing.done({ ...pickedFrom(p, urlOf(p)), meta });
              setChoosing(null);
            }}
          />
        )}
      </div>
    </ImagesContext>
    </FieldSiteContext>
  );
}

interface LanguageProps {
  now: string;
  others: Array<{ code: string; locale: string; path: string; there: boolean }>;
  canTranslate: boolean;
  onOpen: (path: string) => void;
  onBeside: (path: string) => void;
  onTranslate: (to: string) => void;
}

function LanguageMenu({ now, others, canTranslate, onOpen, onBeside, onTranslate }: LanguageProps) {
  const [there, missing] = [others.filter((o) => o.there), canTranslate ? others.filter((o) => !o.there) : []];
  return (
    <details className="menu page-language" onClick={(e) => (e.target as HTMLElement).closest('button') && (e.currentTarget.open = false)} {...closesOnLeave}>
      <summary className="ghost" aria-label={`Language: ${now}`} title="This page in other languages"><Languages size={16} aria-hidden /> <span>{now}</span> <ChevronDown size={14} aria-hidden /></summary>
      <div>
        {there.map((o) => <button key={o.code} onClick={() => onOpen(o.path)}><Languages size={16} aria-hidden /> Open in {o.locale}</button>)}
        {there.map((o) => <button key={o.code} onClick={() => onBeside(o.path)}><BookOpen size={16} aria-hidden /> Read the {o.locale} one beside it</button>)}
        {there.length > 0 && missing.length > 0 && <hr />}
        {missing.map((o) => <button key={o.code} onClick={() => onTranslate(o.path)}><Languages size={16} aria-hidden /> Translate to {o.locale}…</button>)}
      </div>
    </details>
  );
}
