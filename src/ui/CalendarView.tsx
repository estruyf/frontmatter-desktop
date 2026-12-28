import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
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
}

const SHOWN = 3;
/** The day a week starts on where the person lives; Monday when the browser doesn't know. */
function firstDay(): number {
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 1;
}
const said = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...options });

/** What was published when, and what is coming. */
export function CalendarView({ site, pages: files, month: wanted, onMonth, onOpen }: Props) {
  const today = toInput(new Date(), true, site.config.timezone);
  const month = isMonth(wanted) ? wanted : today.slice(0, 7);
  const [open, setOpen] = useState('');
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
  return (
    <main className="list calendar">
      <div className="list-head">
        <h1>{said(`${month}-01`, { month: 'long', year: 'numeric' })}</h1>
        <button className="button" disabled={month === today.slice(0, 7)} onClick={() => go()}>Today</button>
        <button className="button" aria-label="Previous month" onClick={() => go(monthAfter(month, -1))}><ChevronLeft size={16} /></button>
        <button className="button" aria-label="Next month" onClick={() => go(monthAfter(month, 1))}><ChevronRight size={16} /></button>
      </div>
      <p className="hint legend">
        {own.length === 0 ? 'No pages have a date in this month.' : <><span className="published">Published</span><span className="scheduled">Scheduled</span><span className="draft">Draft</span></>}
      </p>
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
              </li>
            );
          })}
        </ol>
      </div>
      {scheduled && <p className="hint">A page with a date in the future goes online when your site is built after that moment. If your site is not built by itself every day, build it then.</p>}
      {undated.length > 0 && (
        <section className="stack tight" aria-label="Drafts without a date">
          <h2>Drafts without a date</h2>
          <ul className="undated">{undated.slice(0, 30).map(entry)}{undated.length > 30 && <li className="hint">and {undated.length - 30} more</li>}</ul>
        </section>
      )}
    </main>
  );
}
