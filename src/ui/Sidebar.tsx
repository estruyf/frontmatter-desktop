// The way around the app: where to write, what to reuse, and the site itself. At the bottom it
// always says whether the site shows what is written here.

import { CalendarDays, ChartColumn, ChevronsUpDown, House, FileText, Image, ListTree, LogOut, MonitorPlay, Plus, RefreshCw, Search, SlidersHorizontal, Tags, TextQuote } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Site } from '../core/types';
import { FolderMenu } from './FolderMenu';
import { PALETTE_KEY } from './Palette';

export const SCREENS = [
  ['home', 'Home', House, ''],
  ['content', 'Pages', FileText, ''],
  ['calendar', 'Calendar', CalendarDays, ''],
  ['media', 'Media', Image, ''],
  ['taxonomy', 'Tags', Tags, 'Reuse'],
  ['snippets', 'Snippets', TextQuote, 'Reuse'],
  ['data', 'Site data', ListTree, 'Reuse'],
  ['site', 'Preview', MonitorPlay, 'Your site'],
  ['insights', 'Insights', ChartColumn, 'Your site'],
  ['settings', 'Site settings', SlidersHorizontal, 'Your site'],
] as const;
const GROUPS = ['', 'Reuse', 'Your site'] as const;
const RUNNING = { busy: 'Starting', running: 'Running', failed: 'Stopped' };

interface Props {
  site: Site;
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
  onSignOut?: () => void;
  signingOut: boolean;
  children: ReactNode;
}

export function Sidebar({ site, name, view, counts, running, checking, onView, onNew, onFind, onLeave, onPreferences, onSignOut, signingOut, children }: Props) {
  return (
    <aside className="sidebar" id="sidebar" aria-label="Sidebar">
      <div className="sidebar-top" />
      <div className="sidebar-site">
        <button className="crumb" onClick={onLeave} title={site.local ? 'Choose another site' : 'Choose another repository'}>
          <img src="/icon.svg" alt="" width={26} height={26} />
          <span className="grow"><strong>{name}</strong>{!/^(main|master|local)$/.test(site.branch) && <span className="hint" title={site.local ? 'The branch this folder is on' : 'Saves go to this branch'}>{site.branch}</span>}</span>
          <ChevronsUpDown size={15} aria-hidden />
        </button>
        {site.local && <FolderMenu site={site} />}
      </div>
      <div className="sidebar-do">
        {site.canPush && <button className="button primary" onClick={onNew}><Plus size={16} aria-hidden /> New page</button>}
        <button className="command-box" aria-label="Find anything" title={`Go to a page, a setting or an action (${PALETTE_KEY()})`} onClick={onFind}>
          <Search size={15} aria-hidden /> <span className="grow">Find anything</span> <kbd aria-hidden>{PALETTE_KEY()}</kbd>
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="Main">
        {GROUPS.map((group) => (
          <div key={group} role={group ? 'group' : undefined} aria-label={group || undefined}>
            {group && <p aria-hidden>{group}</p>}
            {SCREENS.filter(([id, , , of]) => of === group && (id !== 'site' || running)).map(([id, label, Icon]) => (
              <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => onView(id)}>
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
          {onPreferences && <button className="ghost hint" onClick={onPreferences}>App preferences</button>}
          {onSignOut && <button className="ghost hint" disabled={signingOut} onClick={onSignOut}><LogOut size={15} aria-hidden /> Sign out</button>}
        </div>
      </div>
    </aside>
  );
}

interface CardProps {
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
}
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Whether the site shows what is written here, in words, with the one thing to do about it. */
export function PublishCard({ said, unsaved, onSave, saveLabel, waiting, behind, ahead, to, busy, open, onReview, onLatest }: CardProps) {
  const mine = waiting > 0 || ahead > 0;
  const text = to === 'none' ? 'Only on this computer'
    : waiting > 0 ? (to === 'online' ? `${count(waiting, 'change')} not online yet` : `${count(waiting, 'change')} since the last version`)
    : ahead > 0 && to === 'online' ? 'Not everything is online yet'
    : to === 'online' ? 'Everything is online' : 'Every change is kept';
  return (
    <section className="publish-card" aria-label="Your site online">
      {said && <p className="saved" role="status">{said}</p>}
      {unsaved > 0 && <button className="button primary" onClick={onSave}>{saveLabel}</button>}
      <div className="row">
        <span className={`dot ${mine ? 'waiting' : 'online'}`} aria-hidden />
        <strong className="grow">{busy ? 'Getting the latest…' : text}</strong>
        {onLatest && <button className="ghost" aria-label="Get latest" title="Look for changes from others, and bring them in" disabled={busy} onClick={onLatest}><RefreshCw size={14} aria-hidden /></button>}
      </div>
      {behind > 0 && onLatest && <button className="button" disabled={busy} onClick={onLatest}>Bring in {count(behind, 'change')} from others</button>}
      {!open && to !== 'none' && mine && <button className="button accent" onClick={onReview}>{to === 'online' ? 'Review and publish' : 'Review and keep a version'}</button>}
    </section>
  );
}
