// A site's own additions to this app: scripts named under `extensibility.scripts`, which
// register cards, a panel and fields through `window.fmExternal`, as in the VS Code extension.
// They only load for a folder on this computer that the person said to trust.

import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import type { Site } from '../core/types';
import { InSight } from './PageTabs';

type Html = string | undefined | null;
export type CardPart = 'Image' | 'Footer' | 'Title' | 'Description' | 'Tags' | 'Date' | 'Status';
type CardHook = (filePath: string, data: Record<string, unknown>) => Promise<Html>;
export interface CustomFieldHook {
  name: string;
  html: (value: unknown, onChange: (value: unknown) => void) => Promise<Html>;
}
interface External extends Partial<Record<`getCard${CardPart}`, CardHook>> {
  getCustomFields?: CustomFieldHook[];
  getPanelView?: (data: Record<string, unknown>) => Promise<{ title?: string; content?: string } | undefined>;
}
declare global {
  interface Window {
    fmExternal?: External;
  }
}

/** Goes up each time a script of the site has loaded, so that what it added is asked for. */
const Loaded = createContext(0);
type Trouble = 'page' | 'changed' | 'failed' | null;
const Problem = createContext<Trouble>(null);
/** What was loaded in this page, by the address without the version of the file. A script runs
 *  once: another version of it needs a new page. */
const loading = new Map<string, { src: string; done: Promise<boolean> }>();
/** Most scripts get their building blocks from the internet, which can fail for a moment. */
const AGAIN_MS = [1000, 4000];

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const add = (src: string, nonce: string) =>
  new Promise<boolean>((done) => {
    const tag = document.createElement('script');
    tag.type = 'module';
    tag.src = src;
    tag.nonce = nonce;
    tag.onload = () => done(true);
    tag.onerror = () => (tag.remove(), done(false));
    document.head.append(tag);
  });
async function load(src: string, nonce: string): Promise<boolean> {
  let ok = await add(src, nonce);
  for (let i = 0; !ok && i < AGAIN_MS.length; i++) {
    await wait(AGAIN_MS[i]);
    ok = await add(`${src}${src.includes('?') ? '&' : '?'}again=${i + 1}`, nonce);
  }
  return ok;
}

/** `extended`: the site whose scripts this page may load. */
export function Extensions({ site, nonce, extended, children }: { site: Site | null; nonce: string; extended?: string; children: ReactNode }) {
  const [loaded, setLoaded] = useState(0);
  const [problem, setProblem] = useState<Trouble>(null);
  const scripts = site?.local?.extensions;
  const allowed = site?.repo === extended;
  useEffect(() => {
    setProblem(null);
    if (!scripts?.length) {
      return;
    }
    if (!allowed) {
      return setProblem('page');
    }
    let current = true;
    for (const src of scripts) {
      const id = src.replace(/&v=[^&]*$/, '');
      const known = loading.get(id) ?? { src, done: load(src, nonce) };
      loading.set(id, known);
      if (known.src !== src) {
        setProblem('changed');
      }
      void known.done.then((ok) => current && (ok ? setLoaded((n) => n + 1) : setProblem('failed')));
    }
    return () => {
      current = false;
    };
  }, [scripts, nonce, allowed]);
  return <Problem.Provider value={problem}><Loaded.Provider value={scripts?.length ? loaded : 0}>{children}</Loaded.Provider></Problem.Provider>;
}

/** Says it when the site's own cards and fields are not there, or not the newest. */
export function ExtensionsNotice() {
  const problem = useContext(Problem);
  return problem && (
    <div className="notice old" role="note" aria-label="This site’s own cards and fields">
      <span>{{
        page: 'This site has its own cards and fields. They show after loading this window again.',
        changed: 'The site’s own cards and fields have changed. The new ones show after loading this window again.',
        failed: 'This site’s own cards and fields could not be loaded. They may need the internet.',
      }[problem]}</span>
      <button className="button" onClick={() => location.reload()}>{problem === 'failed' ? 'Try again' : 'Load again'}</button>
    </div>
  );
}

const external = (loaded: number) => (loaded > 0 ? window.fmExternal : undefined);

/** Wait for what a hook answers; an error in the site's code is the site's, not the app's. */
function useHtml(ask: (() => Promise<Html> | undefined) | undefined, deps: unknown[]): string | null {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    let asked: Promise<Html> | undefined;
    try {
      asked = ask?.();
    } catch (e) {
      console.warn('A script of this site failed.', e);
    }
    if (!asked) {
      setHtml(null);
      return;
    }
    Promise.resolve(asked).then((h) => current && setHtml(typeof h === 'string' && h ? h : null), (e) => (console.warn('A script of this site failed.', e), current && setHtml(null)));
    return () => {
      current = false;
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return html;
}

const Raw = ({ html, className }: { html: string; className?: string }) => <span className={`external ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />;

/** A part of a card in the content list. Shows `children` unless the site draws it itself. */
export function CardSlot({ part, path, page, data, children }: { part: CardPart; path: string; /** Another one when the page changed, so that the script is asked again. */ page: object; data: () => Record<string, unknown>; children?: ReactNode }) {
  const loaded = useContext(Loaded);
  const hook = external(loaded)?.[`getCard${part}`];
  const html = useHtml(hook && (() => hook(path, data())), [hook, path, page]);
  return html ? <Raw html={html} className={`external-${part.toLowerCase()}`} /> : <>{children}</>;
}
export const useHasCards = () => {
  const ext = external(useContext(Loaded));
  return !!ext && (['Image', 'Footer', 'Title', 'Description', 'Tags', 'Date', 'Status'] as const).some((p) => ext[`getCard${p}`]);
};

/** The site's own section next to the fields of a page. */
export function PanelView({ data }: { data: Record<string, unknown> }) {
  const loaded = useContext(Loaded);
  const hook = external(loaded)?.getPanelView;
  const [view, setView] = useState<{ title: string; content: string } | null>(null);
  const key = JSON.stringify(data);
  useEffect(() => {
    let current = true;
    if (!hook) {
      setView(null);
      return;
    }
    // Not on every key press: the site's code may ask a server.
    const timer = setTimeout(() => {
      Promise.resolve()
        .then(() => hook(data))
        .then((v) => current && setView(v?.title && v.content ? { title: v.title, content: v.content } : null), (e) => console.warn('A script of this site failed.', e));
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [hook, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return view && (
    <details className="panel-view" open>
      <summary>{view.title}</summary>
      <Raw html={view.content} />
    </details>
  );
}

/** A field the site draws itself: `customField` with the name it registered as `customType`. */
export function CustomField({ type, value, onChange, fallback }: { type: string | undefined; value: unknown; onChange: (value: unknown) => void; fallback: ReactNode }) {
  const loaded = useContext(Loaded);
  const field = external(loaded)?.getCustomFields?.find((f) => f.name === type);
  // Scripts often keep one `onChange` for all pages: the last they were given. So the page that
  // comes in sight asks again, or its changes would go to another tab.
  const inSight = useContext(InSight);
  const asked = useRef<string | null>(null);
  const html = useHtml(field && (inSight ? () => field.html(value, onChange) : () => Promise.resolve(asked.current)), [field, JSON.stringify(value), inSight]);
  asked.current = html;
  return html ? <Raw html={html} className="external-field" /> : <>{fallback}</>;
}
