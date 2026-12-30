// The reviews that are open on GitHub: which ones wait for whoever looks, what is different in
// each, what people said, and answering. Nothing of a review comes in the folder of the site.

import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { previewPath } from '../core/create';
import { folderFor } from '../core/config';
import { contentTypeFor } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { basename, isImage, isMedia } from '../core/paths';
import type { Remark, ReviewDetail, ReviewItem, ReviewList } from '../core/review';
import type { FileComparison, Site } from '../core/types';
import { answerReview, getReviewDetail, getReviewFile, getReviews, mergeReview, reviewAssetUrl } from './api';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';
import { answerOf } from './review';
import { useReviewSite } from './reviewSite';
import { imageUrl } from './site';
import { SiteFrame } from './SiteFrame';
import { count, FileChanges, LISTED, type OtherVersions, StatePill } from './sync';
import { WritingPreview } from './WritingPreview';

/** While nobody looks at the list, it is only asked again now and then. */
const SELDOM = 5 * 60_000;
const SOON = 5000;

export interface Reviews {
  list: ReviewList | null;
  error: string;
  look: () => void;
}
/** `on`: this site has reviews. `open`: someone looks at them. */
export function useReviews(site: Site | null, on: boolean, open: boolean): Reviews {
  const [list, setList] = useState<ReviewList | null>(null);
  const [error, setError] = useState('');
  const last = useRef(0);
  const turn = useRef(0);
  // The site is read again after every save. The reviews are about the repository.
  const latest = useRef(site);
  latest.current = site;
  const place = site ? `${site.owner}/${site.repo}` : '';
  const look = useCallback(() => {
    if (!on || !latest.current) {
      return;
    }
    const mine = ++turn.current;
    last.current = Date.now();
    getReviews(latest.current).then((l) => turn.current === mine && (setList(l), setError('')), (e: Error) => turn.current === mine && setError(e.message));
  }, [on]);
  useEffect(() => {
    turn.current++;
    last.current = 0;
    setList(null);
    setError('');
  }, [place, on]);
  useEffect(() => {
    const now = () => Date.now() - last.current > (open ? SOON : SELDOM) && look();
    now();
    addEventListener('focus', now);
    return () => removeEventListener('focus', now);
  }, [look, open, place]);
  return { list, error, look };
}

const day = (at: string) => (at ? new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');
/** For who looks: what it waits for, or what was said. */
const pillOf = (r: ReviewItem) => (r.draft ? { text: 'Not finished', tone: '' } : answerOf(r));

function Row({ item, onOpen }: { item: ReviewItem; onOpen: () => void }) {
  const pill = pillOf(item);
  return (
    <li>
      <button type="button" onClick={onOpen}>
        <span><strong>{item.title}</strong><span className="hint">#{item.number} by {item.mine ? 'you' : item.author || 'someone'}{item.updated && `, ${day(item.updated)}`}</span></span>
        <span className="row wrap end">
          {item.checks === 'failing' && <span className="pill bad">A check went wrong</span>}
          {item.clash && <span className="pill bad">Clashes</span>}
          <span className={`pill ${pill.tone}`}>{pill.text}</span>
        </span>
      </button>
    </li>
  );
}

interface Props {
  site: Site;
  reviews: Reviews;
  /** The one that is open. */
  number: number | null;
  onNumber: (number: number | null) => void;
  /** Something went to the branch the site is made from. */
  onMerged: () => void;
  onSetUp: () => void;
}

export function ReviewsView({ number, ...props }: Props) {
  return number ? <OneReview key={number} number={number} {...props} /> : <AllReviews {...props} />;
}

function AllReviews({ reviews: { list, error, look }, onNumber, onSetUp }: Omit<Props, 'number'>) {
  const items = list?.items ?? [];
  const groups = [
    ['Waiting for you', items.filter((r) => r.forMe)],
    ['Yours', items.filter((r) => r.mine)],
    ['Others', items.filter((r) => !r.mine && !r.forMe)],
  ] as const;
  return (
    <main className="list reviews">
      <div className="stack tight">
        <h1>Reviews</h1>
        <p>Changes that someone wants to have looked at before they are online. You can read them here without changing anything in your own folder.</p>
      </div>
      {error && <div className="notice bad" role="alert">{error}<div className="row"><button type="button" className="button" onClick={look}>Try again</button></div></div>}
      {!list && !error && <p role="status">Asking GitHub for the reviews…</p>}
      {list && list.tool !== 'ok' && (
        <div className="notice" role="note">
          {list.tool === 'missing' ? 'To show the reviews here, the app needs GitHub’s own tool on this computer.' : 'To show the reviews here, GitHub’s own tool on this computer has to be signed in.'}
          <div className="row"><button type="button" className="button primary" onClick={onSetUp}>{list.tool === 'missing' ? 'Set it up' : 'Sign in'}</button><a className="button" href={list.link} target="_blank" rel="noreferrer">See them on GitHub <ExternalLink size={14} aria-hidden /></a></div>
        </div>
      )}
      {list?.problem && <p className="notice bad" role="alert">GitHub said: {list.problem}</p>}
      {list?.tool === 'ok' && !list.problem && items.length === 0 && <p className="hint">There are no open reviews.</p>}
      {groups.map(([name, of]) => of.length > 0 && (
        <section key={name} aria-label={name}>
          <h2>{name}</h2>
          <ul className="sheet review-rows">{of.map((r) => <Row key={r.number} item={r} onOpen={() => onNumber(r.number)} />)}</ul>
        </section>
      ))}
    </main>
  );
}

/** What people write on GitHub. Pictures from elsewhere are not loaded: that would tell where it is read. */
function Said({ text }: { text: string }) {
  return (
    <div className="said">
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
        a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        img: ({ src, alt }) => <a href={String(src ?? '')} target="_blank" rel="noreferrer">{alt || 'Picture'}</a>,
      }}>{text}</Markdown>
    </div>
  );
}
const Remarks = ({ of, label }: { of: Remark[]; label: string }) => (
  <ul className="remarks" aria-label={label}>
    {of.map((r, i) => (
      <li key={i}>
        <p className="row wrap"><strong>{r.by || 'Someone'}</strong>{r.answer && <span className={`pill ${r.answer === 'changes' ? 'warn' : 'info'}`}>{r.answer === 'changes' ? 'Asked for changes' : 'Approved'}</span>}<span className="hint">{day(r.at)}{r.path !== undefined && (r.line ? `, line ${r.line}` : ', about an earlier version')}</span></p>
        {r.text.trim() && <Said text={r.text} />}
      </li>
    ))}
  </ul>
);

const isPage = (path: string) => /\.(md|mdx|markdown)$/i.test(path);

function OneReview({ site, number, reviews, onNumber, onMerged, onSetUp }: Omit<Props, 'number'> & { number: number }) {
  const [found, setFound] = useState<ReviewDetail | null>(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [merging, setMerging] = useState(false);
  const [wanted, setWanted] = useState('');
  const [show, setShow] = useState<'changes' | 'text' | 'site'>('changes');
  const [starting, setStarting] = useState(false);
  const running = useReviewSite(site, number, show === 'site');
  const [page, setPage] = useState<{ path: string; file: FileComparison } | null>(null);
  const turn = useRef(0);
  const latest = useRef(site);
  latest.current = site;
  const signedOut = reviews.list && reviews.list.tool !== 'ok';

  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await getReviewDetail(latest.current, number);
      if (turn.current === mine) {
        setFound(next);
        setError('');
      }
    } catch (e) {
      if (turn.current === mine) {
        setError((e as Error).message);
      }
    }
  }, [number]);
  useEffect(() => {
    void load();
    return () => {
      turn.current++; // eslint-disable-line react-hooks/exhaustive-deps
    };
  }, [load]);

  const [from, to] = [found?.from ?? '', found?.head ?? ''];
  const other = useMemo<OtherVersions>(() => ({
    read: async (path) => {
      const file = await getReviewFile(latest.current, from, to, path);
      setPage({ path, file });
      return file;
    },
    picture: (path, which) => reviewAssetUrl(latest.current, which === 'before' ? from : to, path),
  }), [from, to]);

  const back = <button type="button" className="link review-back" onClick={() => onNumber(null)}><ArrowLeft size={14} aria-hidden /> All reviews</button>;
  if (!found) {
    return (
      <main className="list reviews">
        {back}
        {error ? <div className="notice bad" role="alert">{error}<div className="row">{signedOut && <button type="button" className="button" onClick={onSetUp}>Set it up</button>}<button type="button" className="button" onClick={() => void load()}>Try again</button></div></div> : <p role="status">Getting the review from GitHub…</p>}
      </main>
    );
  }
  const files = found.files.filter((f) => f.state !== 'folder');
  const shown = files.slice(0, LISTED);
  const current = shown.find((f) => f.path === wanted) ?? shown[0];
  const about = found.remarks.filter((r) => r.path !== undefined);
  const whole = found.remarks.filter((r) => r.path === undefined || !files.some((f) => f.path === r.path));
  const here = about.filter((r) => r.path === current?.path);
  /** The title of a page that is on the site already. A new one has it once it is read. */
  const titleOf = (path: string) => {
    const now = page?.path === path ? page.file.after ?? page.file.before : null;
    const title = now && isPage(path) ? parseFile(now).data.title : undefined;
    const known = site.pages.find((p) => p.path === path);
    return typeof title === 'string' && title ? title : known ? summarise(known, site).title : basename(path);
  };
  const nameOf = (path: string) => {
    const now = page?.path === path ? page.file.after ?? page.file.before : null;
    const { fields } = contentTypeFor(now ? parseFile(now).data : {}, path, site.config);
    return (field: string) => fields.find((f) => f.name === field)?.title || field;
  };
  const after = current && isPage(current.path) && page?.path === current.path ? page.file.after : null;
  const open = found.state === 'open';
  const reads = show === 'text' && !!after;
  /** Where the page is on the site; the start for a file that is no page. */
  const live = () => {
    if (!current || !after) {
      return '/';
    }
    const { data } = parseFile(after);
    return previewPath(current.path, data, contentTypeFor(data, current.path, site.config), folderFor(current.path, site.config), site.config);
  };
  const code = files.filter((f) => !isPage(f.path) && !isMedia(f.path) && !site.config.dataFiles.some((d) => d.file === f.path));
  const pill = pillOf(found);

  const act = async (what: string, run: () => Promise<string>) => {
    setBusy(what);
    setError('');
    setSaid('');
    try {
      setSaid(await run());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      // Also after a refusal: something can have been added.
      await load().catch(() => {});
      setBusy('');
      reviews.look();
    }
  };
  const answer = (kind: 'approved' | 'changes' | 'comment') => act(kind, async () => {
    await answerReview(site, { number, head: found.head, answer: kind, text });
    setText('');
    return kind === 'approved' ? 'You approved it.' : kind === 'changes' ? 'You asked for changes.' : 'Your comment is on GitHub.';
  });
  return (
    <main className="list changes reviews">
      <div className="stack tight">
        {back}
        <header className="row wrap"><h1>{found.title}</h1><span className={`pill ${pill.tone}`}>{pill.text}</span></header>
        <p className="hint">#{found.number} by {found.mine ? 'you' : found.author || 'someone'}{found.updated && `, last changed ${day(found.updated)}`}. It goes to “{found.into}”. <a href={found.url} target="_blank" rel="noreferrer">Open on GitHub</a></p>
        {said && <p className="saved" role="status">{said}</p>}
        {found.text.trim() && <div className="sheet review-text"><Said text={found.text} /></div>}
        {found.checks === 'failing' && <p className="notice bad" role="note">A check on GitHub went wrong, such as building the site.</p>}
        {found.checks === 'running' && <p className="hint">The checks on GitHub are still running.</p>}
        {found.unseen && <p className="notice bad" role="note">{found.unseen}</p>}
      </div>
      <div className="changes-body">
        <div className="changes-side">
          {files.length > 0 && (
            <div className="sheet">
              <ul aria-label="Changed files">
                {shown.map((f) => (
                  <li key={f.path}>
                    <button type="button" title={f.path} aria-current={f === current || undefined} onClick={() => (setWanted(f.path), show === 'text' && setShow('changes'))}>
                      <strong>{titleOf(f.path)}</strong>
                      <StatePill state={f.state} />
                      {about.some((r) => r.path === f.path) && <span className="hint wide-hint">{count(about.filter((r) => r.path === f.path).length, 'comment')}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {files.length > LISTED && <p className="hint">and {files.length - LISTED} more, which you can see on GitHub</p>}
          {open && (
            <form className="stack" aria-label="Your answer" onSubmit={(e) => e.preventDefault()}>
              <label className="field">{found.mine ? 'Say something about it' : 'What do you think?'}<textarea rows={3} value={text} disabled={!!busy} onChange={(e) => setText(e.target.value)} /></label>
              <div className="row wrap">
                {!found.mine && <button type="button" className={`button${found.answer === 'approved' ? '' : ' primary'}`} disabled={!!busy || found.draft} onClick={() => void answer('approved')}>{busy === 'approved' ? 'Sending…' : 'Approve'}</button>}
                {!found.mine && <button type="button" className="button" disabled={!!busy || !text.trim()} title={text.trim() ? undefined : 'Say what has to change first'} onClick={() => void answer('changes')}>{busy === 'changes' ? 'Sending…' : 'Ask for changes'}</button>}
                <button type="button" className="button" disabled={!!busy || !text.trim()} title={text.trim() ? undefined : 'Write something first'} onClick={() => void answer('comment')}>{busy === 'comment' ? 'Sending…' : 'Comment'}</button>
              </div>
              {error && <p className="notice bad" role="alert">{error}</p>}
              {found.mayMerge && (
                <>
                  <button type="button" className={`button${found.answer === 'approved' && !found.hold ? ' primary' : ''}`} disabled={!!busy || !!found.hold} onClick={() => setMerging(true)}>Merge into “{found.into}”…</button>
                  {found.hold && <p className="hint">{found.hold}</p>}
                </>
              )}
            </form>
          )}
          {!open && error && <p className="notice bad" role="alert">{error}</p>}
        </div>
        <div className="stack">
          {current && (
            <section key={current.path} className="sheet changes-file" aria-label={current.path}>
              <header className="row wrap">
                <div className="grow"><h2>{titleOf(current.path)}</h2><p className="page-path">{current.path}</p></div>
                {(after || site.runner) && (
                  <div className="segments" role="group" aria-label="Show">
                    <button type="button" aria-pressed={!reads && show !== 'site'} onClick={() => setShow('changes')}>What changed</button>
                    {after && <button type="button" aria-pressed={reads} onClick={() => setShow('text')}>How it reads</button>}
                    {site.runner && <button type="button" aria-pressed={show === 'site'} onClick={() => setShow('site')}>On the site</button>}
                  </div>
                )}
              </header>
              {/* It stays there, so that going back to it does not read it again. */}
              <div hidden={reads || show === 'site'} className="stack"><FileChanges site={site} path={current.path} readable={isPage(current.path) ? nameOf(current.path) : undefined} other={other} /></div>
              {show === 'site' && (found.outside ? <p className="notice" role="note">This review comes from a copy of the repository, which anyone can make. The app does not run code from there. You can still read what changed.</p> : (
                <div className="stack review-site">
                  {running.head && running.head !== found.head && <div className="notice" role="note">This is an earlier version. Something was added to the review since.<div className="row"><button type="button" className="button" onClick={() => setStarting(true)}>Run the new version…</button></div></div>}
                  <SiteFrame
                    workspace={{ ...running, open: async () => setStarting(true) }} path={live()}
                    intro={{ title: 'See the site with these changes', text: 'It runs on this computer, in a copy. Your own folder stays as it is, and nothing goes online.', action: 'Run it…' }}
                  />
                  {running.head && (
                    <div className="row wrap">
                      <button type="button" className="button" onClick={() => void running.stop()}>Stop</button>
                      <details><summary>What the site says while it runs</summary><pre className="log" tabIndex={0} aria-label="Log">{running.lines.map((l) => <span key={l.n}>{l.text}{'\n'}</span>)}</pre></details>
                    </div>
                  )}
                </div>
              ))}
              {reads && after && (
                <WritingPreview text={parseFile(after).body} mdx={/\.mdx$/i.test(current.path)} images={{ urlFor: (value) => {
                  // A picture that comes with the review is not in the folder.
                  const own = files.find((f) => isImage(f.path) && f.state !== 'deleted' && basename(f.path) === basename(String(value)));
                  return own ? other.picture(own.path, 'after') : imageUrl(site, value, current.path);
                } }} />
              )}
              {here.length > 0 && <Remarks of={here} label="Said about this file" />}
            </section>
          )}
          {whole.length > 0 && <section className="sheet review-text" aria-label="What people said"><h2>What people said</h2><Remarks of={whole} label="Comments" /></section>}
        </div>
      </div>
      {starting && (
        <Confirm title="Run the site with these changes?" action="Run it" onClose={() => setStarting(false)} onConfirm={() => running.start(found.head)}>
          <p>This starts the site from the review, by {found.mine ? 'you' : found.author || 'someone'}, on your computer. Only do that when you trust who made it: the code of a site can do everything you can do here.</p>
          {code.length > 0 && (
            <div className="notice" role="note">
              Not only pages and pictures are different. Look at {code.length === 1 ? 'this file' : 'these files'} first:
              <ul>{code.slice(0, 8).map((f) => <li key={f.path} className="page-path">{f.path}</li>)}{code.length > 8 && <li>and {code.length - 8} more</li>}</ul>
            </div>
          )}
          <p className="hint">It gets the same start settings and .env files as your own site.</p>
        </Confirm>
      )}
      {merging && (
        <Confirm title={`Merge “${found.title}”?`} action="Merge" onClose={() => setMerging(false)} onConfirm={async () => {
          const { merged } = await mergeReview(site, number, found.head);
          setSaid(merged ? `It is on “${found.into}” now. Your site shows it once it is built again.` : 'GitHub merges it when everything it waits for is done.');
          if (merged && running.head) {
            void running.stop();
          }
          await load();
          reviews.look();
          onMerged();
        }}>
          <p>{count(files.length, 'file')} from {found.mine ? 'you' : found.author || 'someone'} go to “{found.into}”. If your site is built from there, visitors see the changes after that.</p>
          {found.answer !== 'approved' && <p className="notice" role="note">{found.answer === 'changes' ? 'Someone asked for changes to this.' : 'Nobody approved this yet.'}</p>}
          {found.checks === 'failing' && <p className="notice bad" role="note">A check on GitHub went wrong, such as building the site.</p>}
          {found.checks === 'running' && <p className="notice" role="note">The checks on GitHub are still running.</p>}
        </Confirm>
      )}
    </main>
  );
}
