// The reviews that are open on GitHub: which ones wait for whoever looks, what is different in
// each, what people said, and answering. Nothing of a review comes in the folder of the site.

import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { previewPath } from '../core/create';
import { folderFor } from '../core/config';
import { contentTypeFor } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { basename, isImage, isMedia } from '../core/paths';
import { type ContentUse, type Remark, type ReviewDetail, reviewId, type ReviewItem, type ReviewList } from '../core/review';
import type { FileComparison, Site } from '../core/types';
import { answerReview, commentReview, getReviewDetail, getReviewFile, getReviews, mergeReview, reviewAssetUrl, pointToContent, type Which } from './api';
import { Confirm } from './Confirm';
import { summarise } from './ContentList';
import type { Talk } from './LineTalk';
import { answerOf } from './review';
import { useReviewSite } from './reviewSite';
import { imageUrl } from './site';
import { SiteFrame } from './SiteFrame';
import { count, FileChanges, LISTED, type OtherVersions, StatePill } from './sync';
import { WritingPreview } from './WritingPreview';
import { Said } from './Said';

/** While nobody looks at the list, it is only asked again now and then. */
const SELDOM = 5 * 60_000;
const SOON = 5000;

export interface Reviews {
  list: ReviewList | null;
  error: string;
  look: () => void;
}
/** `on`: this site has reviews. `open`: someone looks at them. `own`: the review of the folder
 *  itself. When that is another one, the list from before does not have it. */
export function useReviews(site: Site | null, on: boolean, open: boolean, own: string): Reviews {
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
    last.current = 0;
  }, [own]);
  useEffect(() => {
    const now = () => Date.now() - last.current > (open ? SOON : SELDOM) && look();
    now();
    addEventListener('focus', now);
    return () => removeEventListener('focus', now);
  }, [look, open, place, own]);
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
        <span><strong>{item.title}</strong><span className="hint">#{item.number}{item.part && ` in “${item.part}”`} by {item.mine ? 'you' : item.author || 'someone'}{item.updated && `, ${day(item.updated)}`}</span></span>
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
  which: Which | null;
  onWhich: (which: Which | null) => void;
  /** Something went to the branch the site is made from. */
  onMerged: () => void;
  onSetUp: () => void;
}

export function ReviewsView({ which, ...props }: Props) {
  return which ? <OneReview key={reviewId(which.part, which.number)} which={which} {...props} /> : <AllReviews {...props} />;
}

/** What came of pointing the site to new content. */
const saidOf = (use: ContentUse) => (use.how === 'done' || use.how === 'same' ? 'The site uses the new content now. It shows it once it is built again.'
  : use.how === 'review' ? 'The site does not take changes directly, so using the new content is a review of its own.' : `The site does not use the new content yet. ${use.problem ?? ''}`);

/** Content that went in on GitHub itself: the site still has the version from before. */
function NewContent({ site, of, onDone }: { site: Site; of: string[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [use, setUse] = useState<ContentUse | null>(null);
  const [error, setError] = useState('');
  if (use && use.how !== 'failed') {
    return <p className="notice" role="status">{saidOf(use)} {use.url && <a href={use.url} target="_blank" rel="noreferrer">Open it on GitHub</a>}</p>;
  }
  const point = () => {
    setBusy(true);
    setError('');
    pointToContent(site).then((u) => (setUse(u), onDone()), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return of.length === 0 ? null : (
    <div className="notice" role="note">
      There is new content in {of.map((p) => `“${p}”`).join(' and ')} that the site does not use yet.
      <div className="row"><button type="button" className="button" disabled={busy || !site.canPush} onClick={point}>{busy ? 'One moment…' : 'Use the new content'}</button></div>
      {(use || error) && <p role="alert">{use ? saidOf(use) : error}</p>}
    </div>
  );
}

function AllReviews({ site, reviews: { list, error, look }, onWhich, onSetUp, onMerged }: Omit<Props, 'which'>) {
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
      <NewContent site={site} of={list?.behind ?? []} onDone={() => (look(), onMerged())} />
      {list?.tool === 'ok' && !list.problem && items.length === 0 && <p className="hint">There are no open reviews.</p>}
      {groups.map(([name, of]) => of.length > 0 && (
        <section key={name} aria-label={name}>
          <h2>{name}</h2>
          <ul className="sheet review-rows">{of.map((r) => <Row key={reviewId(r.part, r.number)} item={r} onOpen={() => onWhich(r)} />)}</ul>
        </section>
      ))}
    </main>
  );
}

const Spoken = ({ of: r }: { of: Remark }) => (
  <>
    <p className="row wrap"><strong>{r.by || 'Someone'}</strong>{r.answer && <span className={`pill ${r.answer === 'changes' ? 'warn' : 'info'}`}>{r.answer === 'changes' ? 'Asked for changes' : 'Approved'}</span>}<span className="hint">{day(r.at)}{r.path !== undefined && r.answers === undefined && (r.line ? `, line ${r.line}` : ', about an earlier version')}</span></p>
    {r.text.trim() && <Said text={r.text} />}
  </>
);
const Remarks = ({ of, label }: { of: Remark[]; label: string }) => (
  <ul className="remarks" aria-label={label}>
    {of.map((r, i) => (
      <li key={i}><Spoken of={r} /></li>
    ))}
  </ul>
);

const isPage = (path: string) => /\.(md|mdx|markdown)$/i.test(path);

function OneReview({ site, which: { part, number }, reviews, onWhich, onMerged, onSetUp }: Omit<Props, 'which'> & { which: Which }) {
  const [found, setFound] = useState<ReviewDetail | null>(null);
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [merging, setMerging] = useState(false);
  const [wanted, setWanted] = useState('');
  const [show, setShow] = useState<'changes' | 'text' | 'site'>('changes');
  const [starting, setStarting] = useState(false);
  const running = useReviewSite(site, { part, number }, show === 'site');
  const [page, setPage] = useState<{ path: string; file: FileComparison } | null>(null);
  const turn = useRef(0);
  const latest = useRef(site);
  latest.current = site;
  const signedOut = reviews.list && reviews.list.tool !== 'ok';

  /** `after` something was done: what went wrong with that stays to be read. */
  const load = useCallback(async (after = false) => {
    const mine = ++turn.current;
    try {
      const next = await getReviewDetail(latest.current, { part, number });
      if (turn.current === mine) {
        setFound(next);
        setError((now) => (after ? now : ''));
      }
    } catch (e) {
      if (turn.current === mine) {
        setError((now) => (after && now) || (e as Error).message);
      }
    }
  }, [part, number]);
  useEffect(() => {
    void load();
    return () => {
      turn.current++; // eslint-disable-line react-hooks/exhaustive-deps
    };
  }, [load]);

  const [from, to] = [found?.from ?? '', found?.head ?? ''];
  const other = useMemo<OtherVersions>(() => ({
    read: async (path) => {
      const file = await getReviewFile(latest.current, part, from, to, path);
      setPage({ path, file });
      return file;
    },
    picture: (path, which) => reviewAssetUrl(latest.current, part, which === 'before' ? from : to, path),
  }), [part, from, to]);

  const back = <button type="button" className="link review-back" onClick={() => onWhich(null)}><ArrowLeft size={14} aria-hidden /> All reviews</button>;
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
  const here = about.filter((r) => r.path === current?.path);
  const whole = found.remarks.filter((r) => r.path === undefined || !files.some((f) => f.path === r.path));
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
      await load(true).catch(() => {});
      setBusy('');
      reviews.look();
    }
  };
  const talk: Talk = {
    remarks: here, show: (r) => <Spoken of={r} />,
    ...(open && { onSay: async (given) => {
      setSaid('');
      try {
        await commentReview(site, { part, number, head: found.head, ...('answers' in given ? given : { ...given, path: current!.path }) });
        setSaid('Your comment is on GitHub.');
      } finally {
        // Also after a refusal: something can have been added.
        await load(true);
      }
    } }),
  };
  const answer = (kind: 'approved' | 'changes' | 'comment') => act(kind, async () => {
    await answerReview(site, { part, number, head: found.head, answer: kind, text });
    setText('');
    return kind === 'approved' ? 'You approved it.' : kind === 'changes' ? 'You asked for changes.' : 'Your comment is on GitHub.';
  });
  return (
    <main className="list changes reviews">
      <div className="stack tight">
        {back}
        <header className="row wrap"><h1>{found.title}</h1><span className={`pill ${pill.tone}`}>{pill.text}</span></header>
        <p className="hint">#{found.number}{part && ` in “${part}”`} by {found.mine ? 'you' : found.author || 'someone'}{found.updated && `, last changed ${day(found.updated)}`}. It goes to “{found.into}”. <a href={found.url} target="_blank" rel="noreferrer">Open on GitHub</a></p>
        {said && <p className="saved" role="status">{said}</p>}
        {found.together.map((t) => (
          <p key={reviewId(t.part, t.number)} className="notice" role="note">
            It goes together with <button type="button" className="link" onClick={() => onWhich(t)}>#{t.number} in {t.part ? `“${t.part}”` : 'the site'}</button>. {part ? 'This one goes in first.' : 'That one goes in first.'}
          </p>
        ))}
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
              <div hidden={reads || show === 'site'} className="stack"><FileChanges site={site} path={current.path} readable={isPage(current.path) ? nameOf(current.path) : undefined} other={other} talk={talk} /></div>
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
              {(reads || show === 'site') && here.length > 0 && <Remarks of={here} label="Said about this file" />}
            </section>
          )}
          {whole.length > 0 && <section className="sheet review-text" aria-label="What people said"><h2>What people said</h2><Remarks of={whole} label="Comments" /></section>}
        </div>
      </div>
      {starting && (
        <Confirm title="Run the site with these changes?" action="Run it" onClose={() => setStarting(false)} onConfirm={() => running.start(found.head, found.together)}>
          <p>This starts the site from the review, by {found.mine ? 'you' : found.author || 'someone'}, on your computer. Only do that when you trust who made it: the code of a site can do everything you can do here.</p>
          {code.length > 0 && (
            <div className="notice" role="note">
              Not only pages and pictures are different. Look at {code.length === 1 ? 'this file' : 'these files'} first:
              <ul>{code.slice(0, 8).map((f) => <li key={f.path} className="page-path">{f.path}</li>)}{code.length > 8 && <li>and {code.length - 8} more</li>}</ul>
            </div>
          )}
          {found.together.length > 0 && <p className="notice" role="note">What is in {found.together.map((t) => `#${t.number} in ${t.part ? `“${t.part}”` : 'the site'}`).join(' and ')} runs along with it. Look at that first too.</p>}
          <p className="hint">It gets the same start settings and .env files as your own site.</p>
        </Confirm>
      )}
      {merging && (
        <Confirm title={`Merge “${found.title}”?`} action="Merge" onClose={() => setMerging(false)} onConfirm={async () => {
          const { merged, content } = await mergeReview(site, { part, number }, found.head);
          setSaid(!merged ? 'GitHub merges it when everything it waits for is done.'
            : content === null ? `It is on “${found.into}” now. The site uses it once the rest is in too.`
              : content && content.how !== 'same' ? `It is on “${found.into}” now. ${saidOf(content)}` : `It is on “${found.into}” now. Your site shows it once it is built again.`);
          if (merged && running.head) {
            void running.stop();
          }
          await load();
          reviews.look();
          onMerged();
        }}>
          <p>{count(files.length, 'file')} from {found.mine ? 'you' : found.author || 'someone'} go to “{found.into}”. If your site is built from there, visitors see the changes after that.</p>
          {part && found.together.length === 0 && <p>After that, the app sets the site to use the new content.</p>}
          {found.answer !== 'approved' && <p className="notice" role="note">{found.answer === 'changes' ? 'Someone asked for changes to this.' : 'Nobody approved this yet.'}</p>}
          {found.checks === 'failing' && <p className="notice bad" role="note">A check on GitHub went wrong, such as building the site.</p>}
          {found.checks === 'running' && <p className="notice" role="note">The checks on GitHub are still running.</p>}
        </Confirm>
      )}
    </main>
  );
}
