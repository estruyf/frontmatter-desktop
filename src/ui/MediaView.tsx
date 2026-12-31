import { Check, CheckSquare, Copy, Crop, ExternalLink, Eye, Folder, FolderOpen, FolderPlus, House, MoreHorizontal, Pencil, Play, Puzzle, Trash2, TriangleAlert, Upload as UploadIcon, X } from 'lucide-react';
import { type DragEvent, type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CONTENT_TYPE } from '../core/config';
import { byFolder, holdsMedia, imageValue, listFolder, MEDIA_ORDERS, mediaFields, type MediaOrder, mediaTop, newFolder, sortMedia, uploadPath } from '../core/media';
import type { Box, ImageSize } from '../core/imageRules';
import { pageOf } from '../core/list';
import { basename, dirname, isAudio, isImage, isInside, isPdf, isVideo, join, mediaNoun } from '../core/paths';
import type { FileChange, MediaMeta, Site } from '../core/types';
import { assetUrl, getUses, moveMedia, openPdf, renameMedia, saveAll, saveFiles, setMediaMeta, showInFolder } from './api';
import { filesIn } from './FolderMenu';
import type { PendingRun } from './App';
import type { ListQuery, OnQuery } from './ContentList';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';
import { canCrop, CropDialog } from './CropDialog';
import { CutStep } from './CutStep';
import { ACCEPT, ACCEPT_IMAGES, checkUpload, hasToBeCut, prepareImage, toBase64 } from './images';
import { canWork, MediaMenu, Viewer, type Work, WorkDialog, WORKS } from './MediaActions';
import { Pager } from './Pager';
import { foldersKey } from './remember';
import { SelectionBar, useSelection } from './Selection';
import { mediaIndex, type Saved, store, stored } from './site';
import { MediaInsert } from './SnippetsView';
import { MediaIcon, Thumb } from './Thumb';

interface Props {
  site: Site;
  onSaved: Saved;
  canRun: boolean;
  onRun: (run: PendingRun) => void;
  /** Pages with edits that are not saved. */
  unsaved: string[];
  onOpenPage?: (path: string) => void;
  /** Read the folder again, after files in it were changed. */
  onReload: () => Promise<void>;
  /** When it is there to choose a file for a page, instead of a screen of its own. */
  pick?: Picking;
}
export interface Picking {
  /** Also what is not an image. */
  all: boolean;
  size?: ImageSize;
  home?: string;
  taken?: (path: string) => boolean;
  mayLeave: RefObject<() => boolean>;
  onPick: (path: string, meta?: MediaMeta) => void;
}

/** Which pages and data files show each of these; null while that is looked up, or when it can't be. */
function useUses(site: Site, paths: string[]): Record<string, string[]> | null {
  const [uses, setUses] = useState<Record<string, string[]> | null>(null);
  const key = paths.join('\n');
  useEffect(() => {
    if (!key) {
      return;
    }
    let current = true;
    setUses(null);
    getUses(site, key.split('\n')).then((found) => current && setUses(found), () => {});
    return () => {
      current = false;
    };
  }, [site, key]);
  return uses;
}

export function MediaView({ site, query, onQuery, onSaved, canRun, onRun, unsaved, onOpenPage, onReload, pick }: Props & { query: ListQuery; onQuery: OnQuery }) {
  const { config } = site;
  const { q: search = '' } = query;
  const [open, setOpen] = useState<string | null>(null);
  /** Asks first when the image that is open has details that are not saved. */
  const own = useRef(() => true);
  const mayLeave = pick?.mayLeave ?? own;
  const show = (path: string | null, what: 'crop' | null = null) => mayLeave.current() && (setOpen(path), setStart((s) => (what || s.what ? { what, n: s.n + 1 } : s)));
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [naming, setNaming] = useState(false);
  /** The files to delete, once that is confirmed. */
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<{ path: string; button: HTMLElement } | null>(null);
  /** The menu was open when its button was pressed, which closes it. */
  const closes = useRef(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [viewing, setViewing] = useState<string | null>(null);
  const [working, setWorking] = useState<{ how: Work; paths: string[] } | null>(null);
  /** What the panel begins with. Counted, so that it can be asked for again. */
  const [start, setStart] = useState<{ what: 'crop' | null; n: number }>({ what: null, n: 0 });
  const [added, setAdded] = useState(() => stored<string[]>(foldersKey(site), []));
  const everything = mediaIndex(site);
  const onlyImages = !!pick && !pick.all;
  const index = useMemo(() => (onlyImages ? new Map([...everything].filter(([p]) => isImage(p))) : everything), [everything, onlyImages]);
  const detail = !!open && index.has(open);
  const home = pick?.home;
  const { top, empty } = useMemo(() => {
    const paths = [...index.keys()];
    return { top: mediaTop([...paths, ...added.map((f) => `${f}/`), ...(home ? [`${home}/`] : [])], config), empty: added.filter((f) => !paths.some((p) => isInside(f, p))) };
  }, [index, added, config, home]);
  const folder = query.folder || top;
  const words = search.toLowerCase().trim();
  const [order, setOrder] = useState<MediaOrder>(() => {
    const kept = stored('media-order', 'modified');
    return MEDIA_ORDERS.find(([id]) => id === kept)?.[0] ?? 'modified';
  });
  const { folders, shown } = useMemo(() => {
    const paths = [...index.keys()];
    const here = words ? { folders: [], files: paths.filter((p) => isInside(folder, p) && p.toLowerCase().includes(words)) } : listFolder(paths, folder, empty);
    const times = new Map(site.media.map((m) => [m.path, m.modified ?? 0]));
    return { folders: here.folders, shown: sortMedia(here.files, order, (p) => times.get(p) ?? 0) };
  }, [index, site.media, folder, words, empty, order]);
  const { items, ...pager } = pageOf(shown, 60, query.page);
  const selection = useSelection(shown);
  const picked = shown.filter((p) => selection.picked.has(p));
  const goneUses = useUses(site, deleting?.slice(0, 200) ?? []);
  const showing = goneUses ? [...new Set(Object.values(goneUses).flat())] : [];
  const fileScripts = canRun ? config.scripts.filter((s) => s.type === 'mediaFile') : [];
  // Above the public folder an image would not be on the site.
  const target = folder === home || holdsMedia(folder, config) ? folder : config.staticFolder;
  const inTop = (f: string) => f.slice(top ? top.length + 1 : 0);
  const crumbs = [top, ...inTop(folder).split('/').filter(Boolean).map((_, i, all) => join(top, ...all.slice(0, i + 1))!)];
  const openFolder = (f: string) => {
    if (!mayLeave.current()) {
      return;
    }
    setOpen(null);
    setStatus('');
    onQuery({ folder: f === top ? '' : f, q: '', page: '' }, true);
  };
  const keepFolders = (list: string[]) => {
    setAdded(list);
    store(foldersKey(site), list);
  };

  /** An image that has another shape than the field asks for. */
  const [cutting, setCutting] = useState<{ file: File; to: string } | null>(null);
  const upload = async (files: File[], target: string, part?: Box) => {
    if (pick?.size && !part && files.length === 1 && (await hasToBeCut(files[0], pick.size))) {
      setCutting({ file: files[0], to: target });
      return;
    }
    setCutting(null);
    setError('');
    setStatus('Uploading…');
    try {
      const changes: FileChange[] = [];
      let [before, after] = [0, 0];
      for (const given of files) {
        const file = await prepareImage(given, config, pick?.size, part);
        [before, after] = [before + given.size, after + file.size];
        checkUpload(file.name, file.size);
        const path = uploadPath(target, file.name, (p) => everything.has(p) || !!pick?.taken?.(p) || changes.some((c) => c.path === p));
        changes.push({ path, baseSha: null, base64: await toBase64(file) });
      }
      const names = changes.map((c) => basename(c.path));
      await saveAll(site, changes, onSaved);
      if (pick && changes.length === 1) {
        // To give it a name and a description before it is used.
        show(changes[0].path);
      }
      const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`);
      setStatus(`${names.length === 1 ? `Added ${names[0]}` : `Added ${names.length} files`}${after < before ? `, made smaller: from ${size(before)} to ${size(after)}` : ''}.`);
    } catch (e) {
      setStatus('');
      setError((e as Error).message);
    }
  };

  const [renaming, setRenaming] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ paths: string[]; to: string } | null>(null);
  /** The images of this screen that are dragged. Without them, what is dragged comes from outside. */
  const dragged = useRef<string[]>([]);
  const [over, setOver] = useState<string | null>(null);
  useEffect(() => {
    // Next to the list a browser would leave this page to show the file.
    const stop = (e: globalThis.DragEvent) => {
      if (!e.defaultPrevented && e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'none';
      }
    };
    addEventListener('dragover', stop);
    addEventListener('drop', stop);
    return () => {
      removeEventListener('dragover', stop);
      removeEventListener('drop', stop);
    };
  }, []);
  const canMove = site.canPush;
  /** What makes a place take what is dropped on it. `to` is the folder it ends up in. */
  const drop = (to: string, own = true) => {
    const fits = (e: DragEvent) => site.canPush && (to === home || holdsMedia(to, config)) && (dragged.current.length > 0 ? own && dragged.current.some((p) => dirname(p) !== to) : e.dataTransfer.types.includes('Files'));
    return {
      onDragOver: (e: DragEvent) => {
        if (fits(e)) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = dragged.current.length > 0 ? 'move' : 'copy';
          setOver(to);
        }
      },
      onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver((now) => (now === to ? null : now)),
      onDrop: (e: DragEvent) => {
        setOver(null);
        if (!fits(e)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const files = [...e.dataTransfer.files];
        if (dragged.current.length > 0) {
          setMoving({ paths: dragged.current.filter((p) => dirname(p) !== to), to });
        } else if (files.length > 0) {
          void upload(files, to);
        }
      },
    };
  };
  const everyFolder = useMemo(() => {
    const all = new Set<string>([config.staticFolder, ...added]);
    for (const path of index.keys()) {
      for (let f = dirname(path); f && isInside(top, f); f = dirname(f)) {
        all.add(f);
      }
    }
    return [...all].filter((f) => holdsMedia(f, config)).sort(byFolder);
  }, [index, added, config, top]);

  const folderScripts = config.scripts.filter((s) => s.type === 'mediaFolder');
  const Main = pick ? 'div' : 'main';
  return (
    <Main className={`list ${over === target ? 'dropping' : ''}`} {...drop(target, false)}>
      <div className="list-head">
        {!pick && <h1>Media</h1>}
        <input type="search" aria-label="Search media" placeholder={folder === top ? 'Search by name or folder' : `Search in ${basename(folder)}`} value={search} onChange={(e) => onQuery({ q: e.target.value, page: '' })} />
        {site.canPush && <button className="button" onClick={() => setNaming(true)}><FolderPlus size={16} /> New folder</button>}
        {site.canPush && (
          <label className="button primary">
            <UploadIcon size={16} /> Upload
            <input
              type="file"
              multiple
              accept={onlyImages ? ACCEPT_IMAGES : ACCEPT}
              className="visually-hidden"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length > 0) {
                  void upload(files, target);
                }
              }}
            />
          </label>
        )}
      </div>
      <div className="filters">
        <nav className="crumbs" aria-label="Folder">
          {crumbs.map((f, i) => (
            <button key={f} aria-current={f === folder ? 'location' : undefined} className={over === f && f !== target ? 'over' : undefined} {...(f === folder ? {} : drop(f))} title={i ? undefined : 'Go to the first folder'} onClick={() => openFolder(f)}>{i ? basename(f) : <><House size={16} aria-hidden /> {f || 'All folders'}</>}</button>
          ))}
        </nav>
        <span className="hint">{site.canPush && target !== folder && <>Uploads go to {target}.</>}{over === target && <strong> Drop to add to {target || 'the site'}.</strong>}</span>
        <span className="grow" />
        <span role="status" className="saved">{status}</span>
        {shown.length > 1 && (
          <select aria-label="Sort" value={order} onChange={(e) => {
            const next = e.target.value as MediaOrder;
            setOrder(next);
            store('media-order', next);
            onQuery({ page: '' });
          }}>{MEDIA_ORDERS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        )}
        {!pick && shown.length > 0 && (site.canPush || fileScripts.length > 0) && <button className="button" aria-pressed={selection.on} onClick={() => (selection.on ? selection.stop() : selection.start())}><CheckSquare size={16} /> Select</button>}
        {canRun && folderScripts.map((s) => (
          <button key={s.title} className="button" onClick={() => onRun({ script: s, targets: [{ path: target }] })}><Play size={14} /> {s.title}</button>
        ))}
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {folders.length > 0 && pager.page === 1 && (
        <ul className="folders" aria-label="Folders">
          {folders.map((f) => (
            <li key={f.path}>
              <button className={over === f.path ? 'over' : undefined} {...drop(f.path)} onClick={() => openFolder(f.path)}><Folder size={18} /> <span className="page-title">{f.name}</span> <span className="muted">{f.count || 'Empty'}</span></button>
            </li>
          ))}
        </ul>
      )}
      <div className={detail || pick ? 'media-body with-side' : 'media-body'}>
      <div className="grid large">
        {items.map((path) => (
          <div key={path} className="tile" onContextMenu={(e) => {
            const button = e.currentTarget.querySelector<HTMLElement>('.tile-actions');
            if (button) {
              e.preventDefault();
              setMenu({ path, button });
            }
          }}>
          <button
            title={path}
            draggable={canMove}
            onDragStart={(e) => {
              dragged.current = selection.picked.has(path) ? picked : [path];
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', dragged.current.join('\n'));
            }}
            onDragEnd={() => (dragged.current = [], setOver(null))}
            className={selection.picked.has(path) ? 'picked' : undefined} aria-pressed={selection.on ? selection.picked.has(path) : undefined} onClick={(e) => (selection.on ? selection.toggle(path, items, e.shiftKey) : show(path === open && !pick ? null : path))} onDoubleClick={() => pick && mayLeave.current() && pick.onPick(path, site.media.find((m) => m.path === path)?.meta)} aria-current={path === open || undefined}>
            {selection.on && <span className="pick" aria-hidden />}
            <Thumb path={path} url={assetUrl(site, path, index.get(path)!)} />
            <span>{basename(path)}</span>
            {words && <span className="page-path">{inTop(dirname(path)) || '/'}</span>}
          </button>
          {!selection.on && (
            <button
              className="tile-actions" aria-label="Actions" aria-description={basename(path)} title="Actions" aria-haspopup="true" aria-expanded={menu?.path === path}
              onPointerDown={() => (closes.current = menu?.path === path)}
              onClick={(e) => {
                setMenu(closes.current ? null : { path, button: e.currentTarget });
                closes.current = false;
              }}
            ><MoreHorizontal size={17} aria-hidden /></button>
          )}
          </div>
        ))}
      </div>
      {pick && !detail && items.length > 0 && <p className="hint choose-none">Nothing chosen yet.</p>}
      {detail && <ImagePanel pick={pick} key={`${open} ${start.n}`} start={start.what} onView={() => setViewing(open)} onWork={(how) => setWorking({ how, paths: [open!] })} mayLeave={mayLeave} site={site} path={open!} onSaved={onSaved} onClose={() => setOpen(null)} canRun={canRun} onRun={onRun} unsaved={unsaved} onOpenPage={onOpenPage} onReload={onReload} onRename={() => setRenaming(open)} onRenamed={(path, said) => (setOpen(path), setStart((s) => ({ ...s, what: null })), setStatus(said))} />}
      </div>
      <Pager of={pager} onPage={(page) => onQuery({ page: page > 1 ? String(page) : '' }, true)} />
      {shown.length === 0 && folders.length === 0 && (
        words ? <p className="hint">Nothing matches.</p> : (
          <div className="stack">
            <p className="hint">{index.size ? 'This folder is empty.' : 'This site has no images or other media yet.'}{empty.includes(folder) && ' It is made with the first file you upload here.'}</p>
            {empty.includes(folder) && <div><button className="button" onClick={() => (keepFolders(added.filter((f) => f !== folder)), openFolder(crumbs.at(-2) ?? top))}><Trash2 size={14} /> Remove folder</button></div>}
          </div>
        )
      )}
      <SelectionBar selection={selection} all={shown} what={['file', 'files']} scripts={fileScripts} onMove={canMove ? () => setMoving({ paths: picked, to: folder }) : undefined} onRun={(script) => onRun({ script, targets: picked.map((path) => ({ path })) })} onDelete={site.canPush ? () => setDeleting(picked) : undefined}
        more={site.canPush && picked.some((p) => canWork(p, 'convert')) ? WORKS.map(({ how, label, icon: Icon }) => ({ label, icon: <Icon size={15} aria-hidden />, run: () => setWorking({ how, paths: picked }) })) : []} />
      {menu && index.has(menu.path) && (
        <MediaMenu
          key={menu.path}
          site={site}
          path={menu.path}
          value={imageValue(menu.path, '', DEFAULT_CONTENT_TYPE, { ...config, staticRelative: false })}
          button={menu.button}
          scripts={fileScripts}
          onClose={closeMenu}
          onView={() => setViewing(menu.path)}
          onWork={(how) => setWorking({ how, paths: [menu.path] })}
          onStart={(what) => (what === 'crop' ? show(menu.path, what) : mayLeave.current() && setRenaming(menu.path))}
          onRun={(script) => onRun({ script, targets: [{ path: menu.path }] })}
          onDelete={() => setDeleting([menu.path])}
          onSaid={setStatus}
        />
      )}
      {viewing && index.has(viewing) && <Viewer site={site} paths={shown} path={viewing} onPath={setViewing} onClose={() => setViewing(null)} />}
      {working && (
        <WorkDialog
          site={site}
          how={working.how}
          paths={working.paths}
          unsaved={unsaved}
          onClose={() => setWorking(null)}
          onDone={async (said, path) => {
            selection.stop();
            await onReload();
            setError('');
            setStatus(said);
            if (path && open && working.paths.includes(open)) {
              setOpen(path);
            }
          }}
        />
      )}
      {renaming && (
        <RenameDialog
          key={renaming}
          site={site}
          path={renaming}
          unsaved={unsaved}
          onClose={() => setRenaming(null)}
          onRenamed={async (path, said) => {
            await onReload();
            if (pick || open === renaming) {
              setOpen(path);
            }
            setStatus(said);
          }}
        />
      )}
      {moving && (
        <MoveDialog
          key={moving.paths.join()}
          site={site}
          paths={moving.paths}
          to={moving.to}
          folders={everyFolder}
          unsaved={unsaved}
          onClose={() => setMoving(null)}
          onMoved={async (said) => {
            selection.stop();
            await onReload();
            setError('');
            setStatus(said);
          }}
        />
      )}
      {deleting && (
        <Confirm
          title={deleting.length === 1 ? `Delete ${basename(deleting[0])}?` : `Delete ${deleting.length} files?`}
          action="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const gone = deleting.map((path): FileChange => ({ path, baseSha: index.get(path)!, remove: true }));
            await saveAll(site, gone, onSaved);
            if (open && deleting.includes(open)) {
              setOpen(null);
            }
            selection.stop();
          }}
        >
          <ul className="changed">{deleting.slice(0, 8).map((p) => <li key={p}><code>{p}</code></li>)}{deleting.length > 8 && <li>and {deleting.length - 8} more</li>}</ul>
          {showing.length > 0 ? (
            <><p><strong>{showing.length === 1 ? '1 file still shows these' : `${showing.length} files still show these`}</strong>, and will have an empty spot:</p><ul className="changed">{showing.slice(0, 8).map((p) => <li key={p}><code>{p}</code></li>)}{showing.length > 8 && <li>and {showing.length - 8} more</li>}</ul></>
          ) : goneUses ? <p>No page or data file shows these. The design of your site was not checked.</p> : <p>Pages that show these will have an empty spot.</p>}
        </Confirm>
      )}
      {naming && (
        <FolderDialog
          parent={target}
          existing={[...index.keys(), ...added]}
          onClose={() => setNaming(false)}
          onCreate={(path) => {
            keepFolders([...added.filter((f) => empty.includes(f)), path]);
            openFolder(path);
          }}
        />
      )}
      {cutting && pick?.size && (
        <CutDialog onClose={() => setCutting(null)}>
          <CutStep file={cutting.file} size={pick.size} onBack={() => setCutting(null)} onUse={(part) => upload([cutting.file], cutting.to, part)} />
        </CutDialog>
      )}
    </Main>
  );
}

function CutDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return <dialog ref={ref} className="media crop" onClose={onClose} aria-label="Choose the part to keep">{children}</dialog>;
}

/** Another name for a file, also in the pages that show it. */
function RenameDialog({ site, path, unsaved, onRenamed, onClose }: { site: Site; path: string; unsaved: string[]; onRenamed: (path: string, said: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(basename(path).replace(/\.[^.]+$/, ''));
  const paths = useMemo(() => [path], [path]);
  const uses = useUses(site, paths)?.[path];
  const titleOf = (p: string) => {
    const page = site.pages.find((x) => x.path === p);
    return page ? summarise(page, site).title : p;
  };
  return (
    <Confirm
      title={`Rename ${basename(path)}`}
      action="Rename"
      onClose={onClose}
      onConfirm={async () => {
        if (!uses) {
          throw new Error('Still looking for the pages that show this. Try again in a moment.');
        }
        const busy = uses.filter((p) => unsaved.includes(p));
        if (busy.length > 0) {
          throw new Error(`Save your changes first in: ${busy.map(titleOf).join(', ')}.`);
        }
        const done = await renameMedia(site, path, name);
        const said = `It is now ${basename(done.path)}.${done.changed.length > 0 ? ` Updated in ${done.changed.length} ${done.changed.length === 1 ? 'file' : 'files'}.` : ''}`;
        await onRenamed(done.path, said);
        return said;
      }}
    >
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus spellCheck={false} /></label>
      <p className="hint">{!uses ? 'Looking for the pages that show this…' : `${uses.length > 0 ? `The ${uses.length === 1 ? 'file that shows' : `${uses.length} files that show`} it will point at the new name.` : 'No page or data file shows it.'} Other sites that link to it, and the design of your site, keep the old name.`}</p>
    </Confirm>
  );
}

/** Put images in another folder, with the pages that show them. */
function MoveDialog({ site, paths, to: first, folders, unsaved, onMoved, onClose }: { site: Site; paths: string[]; to: string; folders: string[]; unsaved: string[]; onMoved: (said: string) => Promise<void>; onClose: () => void }) {
  const [to, setTo] = useState(first);
  const uses = useUses(site, paths);
  const pages = uses ? [...new Set(Object.values(uses).flat())] : [];
  const what = paths.length === 1 ? basename(paths[0]) : `${paths.length} files`;
  return (
    <Confirm
      title={`Move ${what}`}
      action="Move"
      onClose={onClose}
      onConfirm={async () => {
        const list = paths.filter((p) => dirname(p) !== to);
        if (list.length === 0) {
          throw new Error('Choose another folder.');
        }
        if (!uses) {
          throw new Error('Still looking for the pages that show this. Try again in a moment.');
        }
        const busy = pages.filter((p) => unsaved.includes(p));
        if (busy.length > 0) {
          throw new Error(`Save your changes first in: ${busy.join(', ')}.`);
        }
        const changed = new Set<string>();
        let done = 0;
        try {
          for (const path of list) {
            (await moveMedia(site, path, to)).changed.forEach((p) => changed.add(p));
            done++;
          }
        } catch (e) {
          if (done === 0) {
            throw e;
          }
          // What was moved stays moved, and has to be shown that way.
          await onMoved(`Moved ${done} of ${list.length}. ${(e as Error).message}`);
          return;
        }
        await onMoved(`Moved ${what} to ${to}.${changed.size > 0 ? ` Updated in ${changed.size} ${changed.size === 1 ? 'file' : 'files'}.` : ''}`);
      }}
    >
      <label className="field">To<select value={to} onChange={(e) => setTo(e.target.value)}>{[...new Set([...folders, first])].map((f) => <option key={f} value={f}>{f || 'The folder of the site'}</option>)}</select></label>
      <p className="hint" role="status">{!uses ? 'Looking for the pages that show this…' : `${pages.length > 0 ? `${pages.length === 1 ? 'The file that shows' : `${pages.length} files that show`} ${paths.length === 1 ? 'it' : 'them'} will point at the new place.` : 'No page or data file shows this.'} Other sites that link to ${paths.length === 1 ? 'it' : 'them'}, and the design of your site, keep the old address.`}</p>
    </Confirm>
  );
}

function FolderDialog({ parent, existing, onCreate, onClose }: { parent: string; existing: string[]; onCreate: (path: string) => void; onClose: () => void }) {
  const [name, setName] = useState('');
  let path = '';
  let problem = '';
  if (name.trim()) {
    try {
      path = newFolder(parent, name, existing);
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  return (
    <Confirm
      title="New folder"
      action="Create"
      onClose={onClose}
      onConfirm={async () => {
        if (!path) {
          throw new Error(problem ? 'Choose another name.' : 'Give the folder a name.');
        }
        onCreate(path);
      }}
    >
      <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
      {problem ? <p className="hint bad" role="alert">{problem}</p> : <p className="page-path">{path || (parent ? `${parent}/` : '/')}</p>}
    </Confirm>
  );
}

/** One image or other file: what it shows, where it is used and what can be done with it. */
function ImagePanel({ site, path, onSaved, onClose, canRun, onRun, onOpenPage, onReload, onRename, onRenamed, mayLeave, start, onView, onWork, pick }: Props & { path: string; start: 'crop' | null; onView: () => void; onWork: (how: Work) => void; onClose: () => void; onRename: () => void; onRenamed: (path: string, said: string) => void; mayLeave: RefObject<() => boolean> }) {
  const [size, setSize] = useState('');
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [asSnippet, setAsSnippet] = useState(false);
  const [cropping, setCropping] = useState(start === 'crop');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const noun = mediaNoun(path);
  const sha = mediaIndex(site).get(path)!;
  const value = imageValue(path, '', DEFAULT_CONTENT_TYPE, { ...site.config, staticRelative: false });
  const meta = site.media.find((m) => m.path === path)?.meta;
  const fields = mediaFields(path, site.config);
  /** Only what was typed, so that a detail without a field here is not touched. */
  const [typed, setTyped] = useState<MediaMeta>({});
  const detail = (name: string) => typed[name] ?? meta?.[name] ?? '';
  const edited = Object.keys(typed).some((k) => detail(k).trim() !== (meta?.[k] ?? ''));
  const paths = useMemo(() => [path], [path]);
  const uses = useUses(site, paths)?.[path];
  const snippets = site.config.snippets.filter((s) => s.isMediaSnippet);
  const scripts = canRun ? site.config.scripts.filter((s) => s.type === 'mediaFile') : [];
  const page = (p: string) => site.pages.find((x) => x.path === p);
  const leave = () => !edited || confirm(`Leave this ${noun} without saving its details?`);
  mayLeave.current = leave;
  useEffect(() => () => {
    mayLeave.current = () => true;
  }, [mayLeave]);
  const close = () => leave() && onClose();
  const panel = useRef<HTMLElement>(null);
  /** With its details, also those that were just typed. */
  const use = async () => {
    setBusy(true);
    setError('');
    try {
      if (edited) {
        await setMediaMeta(site, path, { ...meta, ...typed });
        await onReload();
      }
      pick!.onPick(path, { ...meta, ...typed });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const over = [...document.querySelectorAll('dialog[open], :popover-open')].some((d) => !d.contains(panel.current));
      if (e.key === 'Escape' && !e.defaultPrevented && !over) {
        // Or the window it is in would close as well.
        e.preventDefault();
        closing.current();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <aside ref={panel} className="media-side sheet" aria-label={basename(path)}>
        <div className="media-shown">
          {isVideo(path) ? (
            <video src={assetUrl(site, path, sha)} controls />
          ) : isAudio(path) ? (
            <div className="media-sound"><MediaIcon path={path} /><audio src={assetUrl(site, path, sha)} controls /></div>
          ) : !isImage(path) ? (
            <div className="film"><MediaIcon path={path} size={36} /></div>
          ) : (
            <img src={assetUrl(site, path, sha)} alt="" onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
          )}
          <button className="button" aria-label="Close" title="Close" onClick={close}><X size={15} aria-hidden /></button>
        </div>
        <div>
          <h2>{basename(path)}</h2>
          <p className="hint">{size}</p>
        </div>
        {pick && <button type="button" className="button primary choose-use" disabled={busy} onClick={() => void use()}><Check size={15} aria-hidden /> Use this {noun}</button>}
        <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              setSaid('');
              setMediaMeta(site, path, { ...meta, ...typed }).then(onReload).then(() => setSaid('Saved.'), (x: Error) => setError(x.message)).finally(() => setBusy(false));
            }}
          >
            {fields.map(({ name, title, single }) => {
              const common = { value: detail(name), onChange: (e: { target: { value: string } }) => (setSaid(''), setTyped({ ...typed, [name]: e.target.value })) };
              const empty = !detail(name).trim();
              return (
                <label key={name} className="field">
                  {title}
                  {single ? <input {...common} /> : <textarea rows={2} {...common} />}
                  {name === 'alt' && <span className={empty ? 'hint to-fill' : 'hint'}>{empty && <TriangleAlert size={13} aria-hidden />}Read out to people who can’t see it.</span>}
                </label>
              );
            })}
            {edited && <p className="hint">Used when you add this {noun} to a page. Pages that have it already stay as they are.</p>}
            {(edited || said) && <div className="row">{edited && <button className={pick ? 'button' : 'button primary'} disabled={busy}>Save details</button>}<span role="status" className="saved">{said}</span></div>}
          </form>
        {error && <p className="notice bad" role="alert">{error}</p>}
        {uses && (
          <section className="stack tight" aria-label="Used in">
            <h3>Used in</h3>
            {uses.length === 0 ? <p className="hint">No page or data file shows this. The design of your site was not checked.</p> : (
              <ul className="changed">
                {uses.map((p) => <li key={p}>{page(p) && !onOpenPage ? summarise(page(p)!, site).title : page(p) ? <button className="link" onClick={() => leave() && onOpenPage!(p)}>{summarise(page(p)!, site).title}</button> : <code>{p}</code>}</li>)}
              </ul>
            )}
          </section>
        )}
        <div className="media-actions">
          {!isPdf(path) && <button className="ghost" onClick={onView}><Eye size={15} aria-hidden /> View</button>}
          {isPdf(path) && (<button className="ghost" onClick={() => void openPdf(site, path).catch((x: Error) => setError(x.message))}><ExternalLink size={15} aria-hidden /> Open</button>)}
          <button className="ghost" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}><Copy size={15} aria-hidden /> {copied ? 'Copied' : 'Copy path'}</button>
          {snippets.length > 0 && <button className="ghost" onClick={() => setAsSnippet(true)}><Puzzle size={15} aria-hidden /> Copy as snippet</button>}
          {site.canPush && canCrop(path) && <button className="ghost" onClick={() => setCropping(true)}><Crop size={15} aria-hidden /> Crop</button>}
          {site.canPush && WORKS.filter((w) => canWork(path, w.how)).map(({ how, label, icon: Icon }) => <button key={how} className="ghost" onClick={() => leave() && onWork(how)}><Icon size={15} aria-hidden /> {label.replace('…', '')}</button>)}
          <button className="ghost" onClick={() => leave() && onRename()}><Pencil size={15} aria-hidden /> Rename</button>
          <button className="ghost" onClick={() => void showInFolder(site, path).catch((x: Error) => setError(x.message))}><FolderOpen size={15} aria-hidden /> Show in {filesIn(site.local.platform)}</button>
          {scripts.map((s) => (
            <button key={s.title} className="ghost" onClick={() => leave() && onRun({ script: s, targets: [{ path }] })}><Play size={15} aria-hidden /> {s.title}</button>
          ))}
          {site.canPush && <button className="ghost danger" onClick={() => setDeleting(true)}><Trash2 size={15} aria-hidden /> Delete</button>}
        </div>
        <p className="page-path">{path}</p>
      </aside>
      {asSnippet && (
        <MediaInsert picked={{ path, value, url: assetUrl(site, path, sha), meta }} snippets={snippets} config={site.config} action="Copy" onUse={(text) => void navigator.clipboard.writeText(text)} onClose={() => setAsSnippet(false)} />
      )}
      {cropping && (
        <CropDialog site={site} path={path} onSaved={onSaved} onClose={(to) => {
          setCropping(false);
          if (to) {
            onRenamed(to, to === path ? 'Saved the new version.' : `Added ${basename(to)}.`);
          }
        }} />
      )}
      {deleting && (
        <Confirm
          title={`Delete ${basename(path)}?`}
          action="Delete"
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            const files: FileChange[] = [{ path, baseSha: sha, remove: true }];
            await saveFiles(site, files);
            onClose();
            onSaved(files);
          }}
        >
          <p>{uses?.length ? `${uses.length === 1 ? '1 file still shows' : `${uses.length} files still show`} this ${noun}, and will have an empty spot.` : uses ? `No page or data file shows this ${noun}. The design of your site was not checked.` : `Pages that show this ${noun} will have an empty spot.`} {'The file is removed from the folder. One you never published can’t be brought back.'}</p>
        </Confirm>
      )}
    </>
  );
}
