// What can be done with one page of the list, without opening it.

import { ExternalLink } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { afterMove, movedAlong, movedTo, nameFromTitle, placesFor, translationsOf, unitOf } from '../core/move';
import { isInside } from '../core/paths';
import type { Script, Site, SiteConfig } from '../core/types';
import { getPage, movePage, pinPage, showInFolder } from './api';
import type { PendingRun } from './App';
import { Confirm } from './Confirm';
import type { Summary } from './ContentList';
import { filesIn } from './FolderMenu';

const typeOf = (page: Summary | undefined, config: SiteConfig) => config.contentTypes.find((t) => t.name === page?.type);
/** Where a page is on the site, if its file were at `path`. */
const addressOf = (page: Summary, config: SiteConfig, path = page.path) => {
  const type = typeOf(page, config);
  return type ? previewPath(path, page.data, type, folderFor(path, config), config) : '';
};

interface MenuProps {
  site: Site;
  page: Summary;
  pages: Summary[];
  unsaved: string[];
  /** The button it was opened with. */
  button: HTMLElement;
  scripts: Script[];
  onClose: () => void;
  onOpen: (path: string) => void;
  onTab: (path: string) => void;
  onTranslate: (path: string, to: string) => void;
  onRun: (run: PendingRun) => void;
  onPins: (pins: string[]) => void;
  onMove: (page: Summary, how: 'rename' | 'title' | 'move') => void;
  onDelete?: (page: Summary) => void;
}

export function PageMenu({ site, page, pages, unsaved, button, scripts, onClose, onOpen, onTab, onTranslate, onRun, onPins, onMove, onDelete }: MenuProps) {
  const { config } = site;
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const type = typeOf(page, config);
  const unit = unitOf(page.path, type, config);
  const paths = pages.map((p) => p.path);
  const pinned = !!site.pins?.includes(page.path);
  const pending = unsaved.some((p) => p === unit.path || isInside(unit.path, p));
  const canMove = !!site.local && site.canPush && page.published;
  const better = canMove && type ? nameFromTitle(unit, page, folderFor(page.path, config), type, config, paths) : null;
  const own = scripts.filter((s) => !s.contentTypes?.length || s.contentTypes.includes(page.type));
  const translations = translationsOf(page.path, config);

  // In the top layer of the window, so that neither the card nor the list cuts it off.
  useLayoutEffect(() => {
    const box = ref.current!;
    if (!box.matches(':popover-open')) {
      box.showPopover();
    }
    const at = button.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box;
    const below = at.bottom + 4 + h <= innerHeight - 8;
    // Never over its own button: a second click there would be for what lies on top of it.
    const beside = !below && at.top - h - 4 < 8;
    const left = !beside ? at.right - w : at.right + 4 + w <= innerWidth - 8 ? at.right + 4 : at.left - w - 4;
    box.style.top = `${below ? at.bottom + 4 : beside ? Math.max(8, Math.min(at.top, innerHeight - h - 8)) : at.top - h - 4}px`;
    box.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  }, [button, error]);
  useEffect(() => {
    const box = ref.current!;
    box.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const toggled = (e: Event) => (e as ToggleEvent).newState === 'closed' && onClose();
    // The page moves away from under the menu, so the menu goes.
    const scrolled = (e: Event) => !box.contains(e.target as Node) && onClose();
    box.addEventListener('toggle', toggled);
    addEventListener('scroll', scrolled, true);
    addEventListener('resize', onClose);
    return () => {
      box.removeEventListener('toggle', toggled);
      removeEventListener('scroll', scrolled, true);
      removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const then = (action: () => void) => () => {
    ref.current?.hidePopover();
    onClose();
    action();
  };
  /** Something that can fail: the menu stays to say why. */
  const attempt = (work: () => Promise<() => void>) => () => {
    setError('');
    work().then((done) => then(done)(), (e: Error) => setError(e.message));
  };

  return (
    <div
      ref={ref}
      popover="auto"
      className="page-menu"
      role="group"
      aria-label={`Actions for ${page.title}`}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step) {
          e.preventDefault();
          const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), a')];
          all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length]?.focus();
        }
      }}
    >
      <button onClick={then(() => onOpen(page.path))}>Open</button>
      <button onClick={then(() => onTab(page.path))}>Open in new tab</button>
      {site.pins && page.published && <button onClick={attempt(async () => {
        const { pins } = await pinPage(site, page.path, !pinned);
        return () => onPins(pins);
      })}>{pinned ? 'Unpin' : 'Pin'}</button>}
      {config.websiteHost && page.published && <a href={config.websiteHost.replace(/\/$/, '') + addressOf(page, config)} target="_blank" rel="noreferrer" onClick={then(() => {})}>Open on the website <ExternalLink size={13} aria-hidden /></a>}
      {site.local && page.published && <button onClick={attempt(async () => (await showInFolder(site, page.path), () => {}))}>Show in {filesIn(site.local.platform)}</button>}
      {canMove && (
        <>
          <hr />
          <button disabled={pending} onClick={then(() => onMove(page, 'rename'))}>Rename…</button>
          {better && <button disabled={pending} onClick={then(() => onMove(page, 'title'))}>Rename to match the title…</button>}
          <button disabled={pending} onClick={then(() => onMove(page, 'move'))}>Move to another folder…</button>
          {pending && <p className="hint">Save your changes to rename or move it.</p>}
        </>
      )}
      {translations.length > 0 && <hr />}
      {translations.map((t) => paths.includes(t.path) ? (
        <button key={t.path} onClick={then(() => onOpen(t.path))}>Open in {t.locale}</button>
      ) : site.canPush && <button key={t.path} onClick={then(() => onTranslate(page.path, t.path))}>Translate to {t.locale}…</button>)}
      {own.length > 0 && <hr />}
      {own.map((s, i) => <button key={`${s.title} ${i}`} onClick={then(() => onRun({ script: s, targets: [{ path: page.path, data: page.data }] }))}>{s.title}</button>)}
      {onDelete && (
        <>
          <hr />
          <button className="danger" onClick={then(() => onDelete(page))}>Delete…</button>
        </>
      )}
      {error && <p className="notice bad" role="alert">{error}</p>}
    </div>
  );
}

/** What was renamed or moved. The page it was about is the last one. */
export interface Move {
  from: string;
  to: string;
}

interface MoveProps {
  site: Site;
  page: Summary;
  /** `title`: rename it, starting from the name its title gives. */
  how: 'rename' | 'title' | 'move';
  pages: Summary[];
  unsaved: string[];
  onClose: () => void;
  onMoved: (moves: Move[]) => Promise<void>;
}

export function MovePage({ site, page, how, pages, unsaved, onClose, onMoved }: MoveProps) {
  const { config } = site;
  const type = typeOf(page, config);
  const unit = unitOf(page.path, type, config);
  const paths = pages.map((p) => p.path);
  const better = type ? nameFromTitle(unit, page, folderFor(page.path, config), type, config, paths) : null;
  const [name, setName] = useState(how === 'title' && better ? better : unit.name);
  const [dir, setDir] = useState(unit.dir);
  /** The same page in the other languages goes along, or it would not be its translation any more. */
  const [together, setTogether] = useState(true);
  const [text, setText] = useState('');
  useEffect(() => {
    if (how === 'move') {
      void getPage(site, page.path).then((found) => setText(found.text), () => {});
    }
  }, [how, site, page.path]);

  let to = '';
  let problem = '';
  try {
    to = movedTo(unit, dir, name);
  } catch (e) {
    problem = (e as Error).message;
  }
  const changed = !!to && to !== unit.path;
  const along = changed ? movedAlong(page.path, unit, to, paths, config, (p) => typeOf(pages.find((x) => x.path === p), config)) : [];
  const places = how === 'move' ? placesFor(paths, config, (p) => typeOf(pages.find((x) => x.path === p), config)).filter((p) => !unit.bundle || (p !== unit.path && !isInside(unit.path, p))) : [];
  const others = unit.bundle ? paths.filter((p) => p !== page.path && isInside(unit.path, p)).length : 0;
  const [before, after] = changed ? [addressOf(page, config), addressOf(page, config, afterMove(page.path, unit.path, to))] : ['', ''];
  // A path such as ../images/bread.jpg is seen from the folder the page is in.
  const relative = changed && (unit.bundle ? /(^|[\s("'=])\.\.\//m : /(^|[\s("'=])\.\.?\//m).test(text);

  return (
    <Confirm
      title={how === 'move' ? `Move “${page.title}”` : `Rename “${page.title}”`}
      action={how === 'move' ? 'Move' : 'Rename'}
      onClose={onClose}
      onConfirm={async () => {
        if (problem || !changed) {
          throw new Error(problem || (how === 'move' ? 'Choose another folder.' : 'Give it another name.'));
        }
        const all = together ? along : [];
        const waiting = all.find((a) => unsaved.some((p) => p === a.from || isInside(a.from, p)));
        if (waiting) {
          throw new Error(`The page in ${waiting.locale} has changes that are not saved yet. Save those first.`);
        }
        const done: Move[] = [];
        try {
          // This page last: when another can't go, it is still here to say so.
          for (const { from, to: target } of [...all, { from: unit.path, to }]) {
            await movePage(site, from, target);
            done.push({ from, to: target });
          }
        } catch (e) {
          if (done.length > 0) {
            await onMoved(done);
          }
          throw e;
        }
        await onMoved(done);
      }}
    >
      {how === 'move' ? (
        <label className="field">Folder<select value={dir} onChange={(e) => setDir(e.target.value)} autoFocus>{places.map((p) => <option key={p} value={p}>{p || 'The folder of the site'}{p === unit.dir ? ' (now)' : ''}</option>)}</select></label>
      ) : (
        <>
          <label className="field">{unit.bundle ? 'Folder name' : 'File name'}<input value={name} onChange={(e) => setName(e.target.value)} autoFocus spellCheck={false} /></label>
          {better && name !== better && <p><button type="button" className="link" onClick={() => setName(better)}>Use the title: {better}</button></p>}
        </>
      )}
      {changed && <p className="hint">It becomes <code>{to}</code>{unit.bundle ? ', with everything in its folder' : ''}{others > 0 ? `, also ${others} other ${others === 1 ? 'page' : 'pages'}` : ''}.</p>}
      {along.length > 0 && <label className="row"><input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} /><span>{how === 'move' ? 'Move' : 'Rename'} it in {new Intl.ListFormat('en').format(along.map((a) => a.locale))} too</span></label>}
      {along.length > 0 && !together && <p className="notice">Without that, they are no translations of each other any more.</p>}
      {changed && before !== after && <p className="notice">Its address on your site changes from <code>{before}</code> to <code>{after}</code>. Links to the old address stop working.</p>}
      {relative && <p className="notice">This page points to images or files with a path that starts from its own folder. Those are not changed, so check them after moving.</p>}
    </Confirm>
  );
}
