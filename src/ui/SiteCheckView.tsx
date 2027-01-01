// The check of a page, for every page at once.

import { AlertTriangle, CircleCheck, CircleX, Info } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseFile } from '../core/frontmatter';
import type { Site } from '../core/types';
import { checkLinks, getTexts } from './api';
import { checkPage, type Finding, type FindingKind } from './check';
import { summarise } from './ContentList';

interface Props {
  site: Site;
  /** Pages with changes that are not saved: those are looked at as they are in the folder. */
  unsaved: string[];
  onOpen: (path: string) => void;
}
interface Result {
  path: string;
  title: string;
  draft: boolean;
  findings: Finding[];
  external: string[];
  linked: string[];
}

const ICONS = { bad: CircleX, warn: AlertTriangle, info: Info };
const NAMES = { bad: 'Problem', warn: 'Worth a look', info: 'Good to know' };
const KINDS: Array<[FindingKind, string]> = [['link', 'Links'], ['image', 'Images that are not there'], ['alt', 'Images without a description'], ['field', 'Fields'], ['text', 'Text'], ['alone', 'No page links to it']];
/** That nothing links to a page is no mistake, and true for most: it is only there to look for. */
const fits = (f: Finding, kind: FindingKind | '') => (kind ? f.kind === kind : f.kind !== 'alone');
/** At once on the screen, or a large site takes long to draw. */
const PART = 50;
/** As many addresses go in one question. */
const ASK = 100;

/** Breathe between the pages, so that the window keeps answering. */
const pause = () => new Promise((done) => setTimeout(done));

export function SiteCheckView({ site, unsaved, onOpen }: Props) {
  const [results, setResults] = useState<Result[] | null>(null);
  const [done, setDone] = useState(0);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [kind, setKind] = useState<FindingKind | ''>('');
  const [drafts, setDrafts] = useState(false);
  const [most, setMost] = useState(PART);
  const [gone, setGone] = useState<string[]>([]);
  const [asked, setAsked] = useState<{ done: number; all: number; unsure: number } | null>(null);
  const now = useRef(site);
  now.current = site;

  // Also after a save, or when something in the folder changed.
  useEffect(() => {
    let current = true;
    setError('');
    setDone(0);
    void (async () => {
      try {
        const texts = await getTexts(site);
        const out: Result[] = [];
        let since = Date.now();
        for (const page of site.pages) {
          const text = texts[page.path];
          if (text !== undefined) {
            const { data, body } = parseFile(text);
            const { title, draft: state } = summarise(page, site);
            const draft = !!state;
            try {
              const { findings, external, linked } = checkPage(site, page.path, data, body);
              out.push({ path: page.path, title, draft, findings: findings.filter((f) => f.kind && f.level !== 'info'), external: external.map((e) => e.url), linked: linked.filter((p) => p !== page.path) });
            } catch {
              out.push({ path: page.path, title, draft, findings: [{ level: 'info', text: 'This page could not be checked.', kind: 'text' }], external: [], linked: [] });
            }
          }
          if (Date.now() - since > 40) {
            setDone(out.length);
            await pause();
            since = Date.now();
          }
          if (!current) {
            return;
          }
        }
        const linked = new Set(out.flatMap((r) => r.linked));
        setResults(out.map((r) => (linked.has(r.path) ? r : { ...r, findings: [...r.findings, { level: 'info', kind: 'alone', text: 'No other page links to this one.' }] })));
      } catch (e) {
        if (current) {
          setError((e as Error).message);
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [site, again]);

  const all = useMemo(() => {
    const no = new Set(gone);
    return (results ?? []).filter((r) => drafts || !r.draft).map((r) => ({ ...r, findings: [...r.external.filter((u) => no.has(u)).map((u): Finding => ({ level: 'bad', kind: 'link', text: `This link no longer works: ${u}` })), ...r.findings] }));
  }, [results, gone, drafts]);
  const count = (k: FindingKind | '') => all.reduce((n, r) => n + r.findings.filter((f) => fits(f, k)).length, 0);
  const shown = all.map((r) => ({ ...r, findings: r.findings.filter((f) => fits(f, kind)) })).filter((r) => r.findings.length > 0)
    .sort((a, b) => b.findings.filter((f) => f.level === 'bad').length - a.findings.filter((f) => f.level === 'bad').length || a.title.localeCompare(b.title));
  const urls = [...new Set(all.flatMap((r) => r.external))];
  const hidden = (results ?? []).filter((r) => r.draft).length;
  const busy = !!asked && asked.done < asked.all;
  const ask = async () => {
    setError('');
    setGone([]);
    let unsure = 0;
    try {
      for (let i = 0; i < urls.length; i += ASK) {
        setAsked({ done: i, all: urls.length, unsure });
        const found = await checkLinks(urls.slice(i, i + ASK));
        unsure += Object.values(found).filter((s) => s === 'unsure').length;
        setGone((g) => [...g, ...Object.entries(found).filter(([, s]) => s === 'gone').map(([u]) => u)]);
        if (now.current.repo !== site.repo) {
          return;
        }
      }
      setAsked({ done: urls.length, all: urls.length, unsure });
    } catch (e) {
      setAsked(null);
      setError((e as Error).message);
    }
  };

  return (
    <main className="list site-check">
      <div className="list-head">
        <h1>Site check</h1>
        <span className="hint" role="status">{!results ? `Looking at your pages…${done > 0 ? ` ${done} of ${site.pages.length}` : ''}` : `${all.length} ${all.length === 1 ? 'page' : 'pages'} checked`}</span>
        <button className="button" disabled={!results} onClick={() => (setResults(null), setAgain((n) => n + 1))}>Check again</button>
      </div>
      {error && <p className="notice bad" role="alert">{error}</p>}
      {unsaved.length > 0 && <p className="hint">Changes that are not saved yet are not part of this.</p>}
      {results && (
        <>
          <div className="filters">
            <div className="tabs" role="group" aria-label="What to show">
              {([['', 'All'], ...KINDS] as Array<[FindingKind | '', string]>).filter(([k]) => !k || k === kind || count(k) > 0).map(([k, label]) => <button key={k} aria-pressed={kind === k} onClick={() => (setKind(k), setMost(PART))}>{label} <span className="muted">{count(k)}</span></button>)}
            </div>
            <span className="grow" />
            {hidden > 0 && <label className="switch"><input type="checkbox" role="switch" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} /><span>Also drafts</span></label>}
          </div>
          {urls.length > 0 && (
            <div className="row wrap">
              <span className="hint" role="status">
                {busy ? `Asking the other sites… ${asked.done} of ${asked.all}` : asked ? `${asked.all - asked.unsure} of ${asked.all} links to other sites checked, ${gone.length} no longer ${gone.length === 1 ? 'works' : 'work'}.${asked.unsure > 0 ? ` ${asked.unsure} gave no clear answer.` : ''}` : `${urls.length} ${urls.length === 1 ? 'link' : 'links'} to other sites. Checking them sends a request to each site.`}
              </span>
              <button className="button" disabled={busy} onClick={() => void ask()}>{asked && !busy ? 'Ask again' : 'Check those too'}</button>
            </div>
          )}
          {kind === 'alone' && <p className="hint">Only links in the text and the fields of your pages count, not the menus and lists of your site. Open a page and look under Check for pages that could link to it.</p>}
          {shown.length === 0 && <p className="row"><CircleCheck size={17} className="saved" aria-hidden /> {kind ? 'Nothing of this kind was found.' : 'Nothing to improve was found.'}</p>}
          <ul className="site-findings" aria-label="Pages to look at">
            {shown.slice(0, most).map((r) => (
              <li key={r.path} className="sheet">
                <div className="row"><button className="link grow" title={r.path} onClick={() => onOpen(r.path)}><strong>{r.title}</strong></button>{r.draft && <span className="hint">Draft</span>}<span className="page-path">{r.path}</span></div>
                <ul className="check">
                  {r.findings.map((f, i) => {
                    const Icon = ICONS[f.level];
                    return <li key={i} className={f.level}><div><Icon size={16} role="img" aria-label={NAMES[f.level]} /><span>{f.text}</span></div></li>;
                  })}
                </ul>
              </li>
            ))}
          </ul>
          {shown.length > most && <button className="button" onClick={() => setMost((n) => n + PART)}>Show more ({shown.length - most})</button>}
        </>
      )}
    </main>
  );
}
