import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { isMonth, monthAfter, weeksOf } from '../core/calendar';
import { toInput } from '../core/dates';
import { statusName, statusOf } from '../core/list';
import type { PageFile, Site } from '../core/types';
import { type Summary, summarise } from './ContentList';

interface Props {
  site: Site;
  pages: PageFile[];
  /** The month that is open, as `yyyy-MM`, from the address. */
  month?: string;
  onMonth: (month?: string) => void;
  onOpen: (path: string) => void;
  /** Give a page a day. Not there when that can't be done here. */
  onPlan?: (path: string, day: string) => Promise<void>;
}

const SHOWN = 3;
/** The day a week starts on where the person lives; Monday when the browser doesn't know. */
function firstDay(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 1;
}
const said = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...options });

/** What was published when, and what is coming. */
export function CalendarView({ site, pages: files, month: wanted, onMonth, onOpen, onPlan }: Props) {
  const today = toInput(new Date(), true, site.config.timezone);
  const month = isMonth(wanted) ? wanted : today.slice(0, 7);
  const [open, setOpen] = useState('');
  /** The draft that gets a day. */
  const [planning, setPlanning] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [told, setTold] = useState('');
  useEffect(() => {
    if (!planning) {
      return;
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPlanning(null);
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [planning]);
  const { byDay, undated } = useMemo(() => {
    const byDay = new Map<string, Summary[]>();
    const undated: Summary[] = [];
    for (const p of files.map((f) => summarise(f, site))) {
      if (p.day) {
        byDay.set(p.day, [...(byDay.get(p.day) ?? []), p]);
      } else if (p.draft || !p.published) {
        undated.push(p);
      }
    }
    return { byDay, undated };
  }, [files, site]);
  const weeks = useMemo(() => weeksOf(month, firstDay()), [month]);
  const own = [...byDay].filter(([day]) => day.startsWith(month)).flatMap(([, list]) => list);
  const state = (p: Summary) => statusOf(p, site.config) || 'draft';
  const scheduled = own.some((p) => state(p) === 'scheduled');
  const go = (to?: string) => (setOpen(''), onMonth(to));
  const entry = (p: Summary) => (
    <li key={p.path}><button className={state(p).replace(/[^a-z]/gi, '-')} title={`${p.title} (${p.published ? statusName(state(p)) : 'Not saved yet'})`} onClick={() => onOpen(p.path)}>{p.title}</button></li>
  );
  const plan = (day: string) => {
    if (!planning || !onPlan || busy) {
      return;
    }
    setBusy(true);
    setError('');
    onPlan(planning.path, day)
      .then(() => (setTold(`“${planning.title}” is planned for ${said(day, { weekday: 'long', day: 'numeric', month: 'long' })}.${planning.draft ? ' It is still a draft, so your site does not show it yet.' : ''}`), setPlanning(null)), (e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <main className={`list calendar ${planning ? 'planning' : ''}`}>
      <div className="list-head">
        <h1>{said(`${month}-01`, { month: 'long', year: 'numeric' })}</h1>
        <button className="button" disabled={month === today.slice(0, 7)} onClick={() => go()}>Today</button>
        <button className="button" aria-label="Previous month" onClick={() => go(monthAfter(month, -1))}><ChevronLeft size={16} /></button>
        <button className="button" aria-label="Next month" onClick={() => go(monthAfter(month, 1))}><ChevronRight size={16} /></button>
      </div>
      <p className="hint legend">
        {own.length === 0 ? 'No pages have a date in this month.' : <><span className="published">Published</span><span className="scheduled">Scheduled</span><span className="draft">Draft</span></>}
      </p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {planning ? <p className="notice" role="status">Choose a day for “{planning.title}”. <button className="link" onClick={() => setPlanning(null)}>Cancel</button></p> : told && <p className="hint" role="status">{told}</p>}
      <div className={undated.length > 0 ? 'calendar-body' : 'calendar-body alone'}>
      <div className="month">
        <div className="weekdays" aria-hidden>{weeks[0].map((d) => <span key={d}>{said(d, { weekday: 'short' })}</span>)}</div>
        <ol>
          {weeks.flat().map((day) => {
            const list = byDay.get(day) ?? [];
            const shown = open === day || list.length <= SHOWN + 1 ? list : list.slice(0, SHOWN);
            return (
              <li key={day} className={`${day.startsWith(month) ? '' : 'other'} ${day === today ? 'today' : ''} ${list.length === 0 ? 'free' : ''}`}>
                <time dateTime={day}><span className="day">{Number(day.slice(8))}</span><span className="full">{said(day, { weekday: 'long', day: 'numeric', month: 'long' })}</span></time>
                {list.length > 0 && <ul>{shown.map(entry)}{shown.length < list.length && <li><button className="more" onClick={() => setOpen(day)}>{list.length - shown.length} more</button></li>}</ul>}
                {planning && <button className="plan" disabled={busy} aria-label={`Plan on ${said(day, { weekday: 'long', day: 'numeric', month: 'long' })}`} onClick={() => plan(day)}>Plan here</button>}
              </li>
            );
          })}
        </ol>
      </div>
      {undated.length > 0 && (
        <section className="undated" aria-label="Drafts without a date">
          <h2>Not planned yet</h2>
          <p className="hint">{onPlan ? 'These have no date. Choose one, then choose a day.' : 'These have no date.'}</p>
          <ul>
            {undated.slice(0, 30).map((p) => (
              <li key={p.path} className={planning?.path === p.path ? 'chosen' : undefined}>
                <strong>{p.title}</strong>
                <span className="row">
                  {onPlan && p.published && <button className="link" aria-label={`Plan ${p.title}`} aria-pressed={planning?.path === p.path} onClick={() => (setTold(''), setError(''), setPlanning(planning?.path === p.path ? null : p))}>Choose a day</button>}
                  <button className="link" aria-label={p.title} onClick={() => onOpen(p.path)}>Open</button>
                </span>
              </li>
            ))}
            {undated.length > 30 && <li className="hint">and {undated.length - 30} more</li>}
          </ul>
        </section>
      )}
      </div>
      {scheduled && <p className="hint">A page with a date in the future goes online when your site is built after that moment. If your site is not built by itself every day, build it then.</p>}
    </main>
  );
}
