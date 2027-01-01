// The way around the app: where to write, what to reuse, and the site itself. At the bottom it
// always says whether the site shows what is written here.

import { CalendarDays, ChartColumn, ChevronsUpDown, Cloud, CloudUpload, Download, GitBranch, HardDrive, House, FileText, FolderTree, GitPullRequest, Image, ListChecks, ListTree, MessageSquareText, MonitorPlay, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Save, Search, Settings, SlidersHorizontal, Tags, TextQuote } from 'lucide-react';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import type { Site } from '../core/types';
import { openFeedback } from './Feedback';
import { FolderMenu } from './FolderMenu';
import { isMac, PALETTE_KEY } from './Palette';
import { store, stored } from './site';

export const SCREENS = [
  ['home', 'Home', House, ''],
  ['content', 'Pages', FileText, ''],
  ['calendar', 'Calendar', CalendarDays, ''],
  ['media', 'Media', Image, ''],
  ['taxonomy', 'Tags', Tags, 'Reuse'],
  ['snippets', 'Snippets', TextQuote, 'Reuse'],
  ['data', 'Site data', ListTree, 'Reuse'],
  ['reviews', 'Reviews', GitPullRequest, 'Your site'],
  ['site', 'Preview', MonitorPlay, 'Your site'],
  ['check', 'Site check', ListChecks, 'Your site'],
  ['insights', 'Insights', ChartColumn, 'Your site'],
  ['files', 'Files', FolderTree, 'Your site'],
  ['settings', 'Site settings', SlidersHorizontal, 'Your site'],
] as const;
const GROUPS = ['', 'Reuse', 'Your site'] as const;
const RUNNING = { busy: 'Starting', running: 'Running', failed: 'Stopped' };

/** In a smaller window it is out of sight already, and opens in full. */
const ROOM = '(min-width: 901px)';
const watchRoom = (changed: () => void) => {
  const query = matchMedia(ROOM);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
const KEY = 'sidebar-closed';
export const SIDEBAR_KEY = () => (isMac() ? '⌥⌘S' : 'Ctrl+Alt+S');

/** Whether only the icons of the sidebar show. The person's own choice, kept on this computer. */
export function useRail() {
  const [closed, setClosed] = useState(() => stored(KEY, false));
  const room = useSyncExternalStore(watchRoom, () => matchMedia(ROOM).matches);
  const toggle = () => {
    store(KEY, !closed);
    setClosed(!closed);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // By its place: together with Alt, the letter is another one.
      if (e.code === 'KeyS' && e.altKey && !e.shiftKey && (isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.getModifierState('AltGraph')) && room && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        toggle();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });
  return { rail: closed && room, toggle: room ? toggle : undefined };
}

interface Props {
  site: Site;
  /** Only the icons. */
  rail: boolean;
  /** Absent in a small window. */
  onRail?: () => void;
  name: string;
  /** The screen that is open. */
  view: string;
  counts: Record<string, number | undefined>;
  /** Of the site on this computer. Absent when it can't run here. */
  running?: 'off' | 'busy' | 'running' | 'failed';
  checking: boolean;
  onView: (view: string) => void;
  onNew: () => void;
  onFind: () => void;
  onLeave: () => void;
  onPreferences?: () => void;
  /** Changes to this site are reviewed first. */
  reviews: boolean;
  children: ReactNode;
}

export function Sidebar({ site, rail, onRail, name, view, counts, running, checking, onView, onNew, onFind, onLeave, onPreferences, reviews, children }: Props) {
  return (
    <aside className="sidebar" id="sidebar" aria-label="Sidebar">
      <div className="sidebar-top" />
      <div className="sidebar-site">
        <button className="crumb" onClick={onLeave} title="Choose another site">
          <img src="/icon.svg" alt={rail ? name : ''} width={26} height={26} />
          <span className="grow"><strong>{name}</strong></span>
          <ChevronsUpDown size={15} aria-hidden />
        </button>
        <FolderMenu site={site} />
      </div>
      <div className="sidebar-do">
        {site.canPush && <button className="button primary" title={rail ? 'New page' : undefined} onClick={onNew}><Plus size={16} aria-hidden /> <span>New page</span></button>}
        <button className="command-box" aria-label="Find anything" title={`Go to a page, a setting or an action (${PALETTE_KEY()})`} onClick={onFind}>
          <Search size={15} aria-hidden /> <span className="grow">Find anything</span> <kbd aria-hidden>{PALETTE_KEY()}</kbd>
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="Main">
        {GROUPS.map((group) => (
          <div key={group} role={group ? 'group' : undefined} aria-label={group || undefined}>
            {group && <p aria-hidden>{group}</p>}
            {SCREENS.filter(([id, , , of]) => of === group && (id !== 'site' || running) && (id !== 'reviews' || reviews)).map(([id, label, Icon]) => (
              <button key={id} title={rail ? label : undefined} aria-current={view === id ? 'page' : undefined} onClick={() => onView(id)}>
                <Icon size={17} aria-hidden /> <span className="grow">{label}</span>
                {!!counts[id] && <span className="muted">{counts[id].toLocaleString()}</span>}
                {id === 'site' && running && running !== 'off' && <span className={`dot ${running}`} role="img" aria-label={RUNNING[running]} title={RUNNING[running]} />}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-end">
        {checking && <p className="hint checking" role="status">Checking for changes…</p>}
        {children}
        <div className="row">
          {onPreferences && <button className="ghost hint" title={rail ? 'App preferences' : undefined} onClick={onPreferences}>{rail && <Settings size={17} aria-hidden />} <span>App preferences</span></button>}
          <button className="ghost hint feedback" aria-label="Give feedback" title="Give feedback" onClick={() => openFeedback()}><MessageSquareText size={17} aria-hidden /></button>
          {onRail && <button className="ghost hint rail-toggle" aria-label="Sidebar" aria-expanded={!rail} title={`${rail ? 'Open the sidebar' : 'Show only the icons'} (${SIDEBAR_KEY()})`} onClick={onRail}>{rail ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>}
        </div>
      </div>
    </aside>
  );
}

interface CardProps {
  /** Only icons, with the same to do. */
  rail: boolean;
  /** What was just done, such as publishing. */
  said: string;
  /** Pages with edits that are not saved, when that is done by hand. */
  unsaved: number;
  onSave: () => void;
  saveLabel: string;
  /** Files that are not online yet. */
  waiting: number;
  /** Changes from others that are not here yet. */
  behind: number;
  /** Versions that are kept here, and not sent. */
  ahead: number;
  /** `none`: there is no place to publish to. */
  to: 'online' | 'here' | 'none';
  busy: boolean;
  /** The screen to publish is open already. */
  open: boolean;
  onReview: () => void;
  onLatest?: () => void;
  /** The branch the folder is on, and to the others. `alone`: it was never published. */
  branch?: { name: string; alone: boolean; onOpen: () => void };
  /** Changes are reviewed first. `said`: how the review goes that the folder is on. */
  review?: { said: string };
}
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Whether the site shows what is written here, in words, with the one thing to do about it. */
export function PublishCard({ rail, said, unsaved, onSave, saveLabel, waiting, behind, ahead, to, busy, open, onReview, onLatest, branch, review }: CardProps) {
  const alone = !!branch?.alone && to === 'online';
  const mine = waiting > 0 || ahead > 0 || alone;
  const action = to !== 'online' ? 'Review and keep a version' : !review ? 'Review and publish' : mine ? 'Review and send' : 'See the review';
  const text = to === 'none' ? 'Only on this computer'
    : waiting > 0 ? (to === 'online' ? `${count(waiting, 'change')} not online yet` : `${count(waiting, 'change')} since the last version`)
    : alone ? 'This branch is not online yet'
    : ahead > 0 && to === 'online' ? 'Not everything is online yet'
    : review?.said ? review.said
    : to === 'online' ? 'Everything is online' : 'Every change is kept';
  if (rail) {
    const Icon = to === 'none' ? HardDrive : mine ? CloudUpload : Cloud;
    const canReview = !open && to !== 'none' && (mine || !!review?.said);
    return (
      <section className="publish-icons" aria-label="Your site online">
        {said && <p className="visually-hidden" role="status">{said}</p>}
        {branch && <button className="ghost" aria-label={`Branch: ${branch.name}`} title={`On the branch “${branch.name}”. Click to switch`} onClick={branch.onOpen}><GitBranch size={17} /></button>}
        {unsaved > 0 && <button className="ghost" aria-label={saveLabel} title={saveLabel} onClick={onSave}><Save size={17} /></button>}
        {behind > 0 && onLatest && <button className="ghost" title={`Bring in ${count(behind, 'change')} from others`} aria-label={`Bring in ${count(behind, 'change')} from others`} disabled={busy} onClick={onLatest}><Download size={17} /><span className="badge" aria-hidden>{behind > 99 ? '99+' : behind}</span></button>}
        {canReview
          ? <button className="ghost" aria-label={`${text}. ${action}`} title={`${text}. Click to look at ${waiting > 1 ? 'them' : 'it'}`} onClick={onReview}><Icon size={18} />{waiting > 0 && <span className="badge" aria-hidden>{waiting > 99 ? '99+' : waiting}</span>}</button>
          : <span className="ghost" role="img" aria-label={text} title={text}><Icon size={18} /></span>}
      </section>
    );
  }
  return (
    <section className="publish-card" aria-label="Your site online">
      {said && <p className="saved" role="status">{said}</p>}
      {unsaved > 0 && <button className="button primary" onClick={onSave}>{saveLabel}</button>}
      <div className="row">
        <span className={`dot ${mine || review?.said ? 'waiting' : 'online'}`} aria-hidden />
        <strong className="grow">{busy ? 'Getting the latest…' : text}</strong>
        {onLatest && <button className="ghost" aria-label="Get latest" title="Look for changes from others, and bring them in" disabled={busy} onClick={onLatest}><RefreshCw size={14} aria-hidden /></button>}
      </div>
      {behind > 0 && onLatest && <button className="button" disabled={busy} onClick={onLatest}>Bring in {count(behind, 'change')} from others</button>}
      {!open && to !== 'none' && (mine || review?.said) && <button className={`button${mine ? ' accent' : ''}`} onClick={onReview}>{action}</button>}
      {branch && <button className="branch" aria-label={`Branch: ${branch.name}`} title="Switch to another branch, or make one" onClick={branch.onOpen}><GitBranch size={14} aria-hidden /> <span className="grow">{branch.name}</span> <ChevronsUpDown size={13} aria-hidden /></button>}
    </section>
  );
}
