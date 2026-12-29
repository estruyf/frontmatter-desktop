import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { folderFor } from '../core/config';
import { type Count, insightsOf, type InsightsPage, monthOf, most, yearIn } from '../core/insights';
import type { PageFile, Site } from '../core/types';
import { summarise } from './ContentList';

interface Props {
  site: Site;
  pages: PageFile[];
  /** The year that is open, from the address. */
  year?: string;
  onYear: (year?: string) => void;
  onOpen: (path: string) => void;
}

const month = (n: number, style: 'short' | 'long') => new Date(2000, n, 1).toLocaleString(undefined, { month: style });
const posts = (n: number) => (n === 1 ? '1 post' : `${n} posts`);

/** How often you write, and what about. */
export function InsightsView({ site, pages, year: wanted, onYear, onOpen }: Props) {
  const all = useMemo(
    () => insightsOf(pages.map((p) => ({ ...summarise(p, site), translation: !!folderFor(p.path, site.config)?.translation })), site.config),
    [pages, site],
  );
  // The last year someone wrote in, unless another one is asked for.
  const year = wanted === 'all' ? undefined : (all.years.find((y) => String(y.year) === wanted) ?? all.years.at(-1))?.year;
  const [first, last] = [all.years[0]?.year, all.years.at(-1)?.year];
  const step = (by: number) => {
    const next = (year ?? 0) + by;
    if (year !== undefined && next >= first! && next <= last!) {
      onYear(String(next));
    }
  };
  // The arrow keys walk through the years.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector('dialog[open]') || (e.target as HTMLElement).closest?.('input, textarea, select')) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  return (
    <main className="list insights">
      <div className="list-head"><h1>Insights</h1></div>
      {all.posts.length === 0 ? (
        <p className="hint">There are no published pages with a date yet. Once there are, you see here how often you write, and what about.</p>
      ) : (
        <div className="settings-body">
          <nav className="settings-nav" aria-label="Years">
            <div>
              <button aria-current={year === undefined ? 'page' : undefined} onClick={() => onYear('all')}><span className="grow">All years</span> <span className="muted">{all.posts.length}</span></button>
              {[...all.years].reverse().map((y) => (
                <button key={y.year} aria-current={y.year === year ? 'page' : undefined} onClick={() => onYear(String(y.year))}><span className="grow">{y.year}</span> <span className="muted">{y.count}</span></button>
              ))}
            </div>
          </nav>
          <div className="stack">
            {year === undefined ? (
              <>
                <p className="in-short">You published {posts(all.posts.length)} since {first}{all.years.length > 1 && <>, about {all.perYear} a year</>}. The last one was {all.daysSinceLast === 0 ? 'today' : all.daysSinceLast === 1 ? 'yesterday' : `${all.daysSinceLast} days ago`}.</p>
                <dl className="figures">
                  <Figure label="Published" value={all.posts.length} hint={`Since ${first}`} />
                  <Figure label="Per year on average" value={all.perYear} />
                  <Figure label="Since the last post" value={all.daysSinceLast === 1 ? '1 day' : `${all.daysSinceLast} days`} hint={all.posts[0].title} />
                  <Figure label="Drafts" value={all.drafts} hint={all.scheduled > 0 ? `${all.scheduled} scheduled` : undefined} />
                </dl>
                <Panel title="Posts per year" hint="Choose a year to see what you published in it.">
                  <Bars bars={all.years.map((y) => ({ label: String(y.year), value: y.count, onClick: () => onYear(String(y.year)) }))} />
                </Panel>
                <Panel title="Tags you use most"><Ranking counts={most(all.posts.flatMap((p) => p.tags), 15)} /></Panel>
              </>
            ) : (
              <Year year={year} all={all.posts} first={year === first} last={year === last} onStep={step} onOpen={onOpen} />
            )}
            {all.undated > 0 && <p className="hint">{all.undated === 1 ? '1 published page has no date and is not counted.' : `${all.undated} published pages have no date and are not counted.`}</p>}
          </div>
        </div>
      )}
    </main>
  );
}

function Year({ year, all, first, last, onStep, onOpen }: { year: number; all: InsightsPage[]; first: boolean; last: boolean; onStep: (by: number) => void; onOpen: (path: string) => void }) {
  const data = useMemo(() => yearIn(all, year), [all, year]);
  const more = data.before === null ? null : data.posts.length - data.before;
  const categories = most(data.posts.flatMap((p) => p.categories), 10);
  return (
    <>
      <div className="row year">
        <button className="ghost" aria-label="Previous year" disabled={first} onClick={() => onStep(-1)}><ChevronLeft size={18} /></button>
        <h2>{year}</h2>
        <button className="ghost" aria-label="Next year" disabled={last} onClick={() => onStep(1)}><ChevronRight size={18} /></button>
      </div>
      <p className="in-short">You published {posts(data.posts.length)} in {year}{more === null ? '' : more === 0 ? `, as many as in ${year - 1}` : `, ${Math.abs(more)} ${more > 0 ? 'more' : 'fewer'} than in ${year - 1}`}.{data.busiest !== null && data.posts.length > 1 && ` ${month(data.busiest, 'long')} was your busiest month.`}</p>
      <dl className="figures">
        <Figure label="Published" value={data.posts.length} hint={more === null ? 'The first year' : more === 0 ? `As many as in ${year - 1}` : `${Math.abs(more)} ${more > 0 ? 'more' : 'fewer'} than in ${year - 1}`} />
        <Figure label="Busiest month" value={data.busiest === null ? '–' : month(data.busiest, 'long')} hint={data.busiest === null ? undefined : posts(data.months[data.busiest])} />
        <Figure label="Months with a post" value={`${data.active} of 12`} />
      </dl>
      <Panel title="Posts per month"><Bars bars={data.months.map((value, n) => ({ label: month(n, 'short'), value }))} /></Panel>
      <div className="halves">
        <Panel title="Tags"><Ranking counts={most(data.posts.flatMap((p) => p.tags), 15)} /></Panel>
        {categories.length > 0 && <Panel title="Categories"><Ranking counts={categories} /></Panel>}
      </div>
      <Panel title={`Published in ${year}`}>
        {data.posts.length === 0 && <p className="hint">Nothing was published in {year}.</p>}
        {data.months.map((count, n) => ({ count, n })).reverse().filter((m) => m.count > 0).map(({ count, n }) => (
          <section key={n} className="in-month">
            <h4>{month(n, 'long')} <span className="muted">{count}</span></h4>
            <ul>
              {data.posts.filter((p) => monthOf(p) === n).map((p) => (
                <li key={p.path}><button onClick={() => onOpen(p.path)}><span className="muted">{Number(p.day.slice(8))} {month(n, 'short')}</span><span><span className="name">{p.title}</span>{p.tags.length > 0 && <span className="hint">{p.tags.join(', ')}</span>}</span></button></li>
              ))}
            </ul>
          </section>
        ))}
      </Panel>
    </>
  );
}

const Figure = ({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) => (
  <div className="sheet"><dt>{label}</dt><dd>{value}</dd>{hint && <dd className="hint" title={hint}>{hint}</dd>}</div>
);

const Panel = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="sheet panel" aria-label={title}><h3>{title}</h3>{hint && <p className="hint">{hint}</p>}{children}</section>
);

/** One bar each with its number on top, so there is no axis to read. */
function Bars({ bars }: { bars: Array<{ label: string; value: number; onClick?: () => void }> }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <ul className={`bars ${bars.length > 14 ? 'many' : ''}`}>
      {bars.map((b) => {
        const inside = <><span className="value">{b.value}</span><span className="column" style={{ height: `${(b.value / max) * 150}px` }} /><span className="name">{b.label}</span></>;
        const text = `${b.label}: ${posts(b.value)}`;
        return <li key={b.label} title={text}>{b.onClick ? <button aria-label={text} onClick={b.onClick}>{inside}</button> : inside}</li>;
      })}
    </ul>
  );
}

function Ranking({ counts }: { counts: Count[] }) {
  if (counts.length === 0) {
    return <p className="hint">None yet.</p>;
  }
  return (
    <ul className="ranking">
      {counts.map((c) => <li key={c.name}><span className="name" title={c.name}>{c.name}</span><span className="track"><span style={{ width: `${(c.count / counts[0].count) * 100}%` }} /></span><span className="value">{c.count}</span></li>)}
    </ul>
  );
}
