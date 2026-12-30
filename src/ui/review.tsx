// Having changes looked at on GitHub before they are online: the question whether to do that, how
// a review goes, and sending one. What Git does for it is in `src/local/review.ts`.

import { ExternalLink } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { basename } from '../core/paths';
import { asOne, type Pull, type ReviewState, reviewTitle } from '../core/review';
import type { Site } from '../core/types';
import { getReview, type Sent, type Which } from './api';
import { count, type Sync } from './sync';

/** Coming back to the window asks GitHub again, but not each time someone looks away for a moment. */
const AGAIN = 5000;
/** GitHub can need this long before a new review is in its list. */
const SLOW = 60_000;

export interface Review {
  /** Null: not known yet, or nobody asked. */
  state: ReviewState | null;
  error: string;
  look: () => void;
  onSent: (sent: Sent) => void;
}

/** `wanted`: someone looks at it, or the site has reviews. `branch`: where the folder is now. */
export function useReview(site: Site | null, wanted: boolean, branch: string | undefined): Review {
  const [state, setState] = useState<ReviewState | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const last = useRef(0);
  const sent = useRef(0);
  const look = useCallback(() => {
    if (!site || !wanted) {
      return;
    }
    const mine = ++turn.current;
    last.current = Date.now();
    getReview(site).then((next) => {
      if (turn.current === mine) {
        setError('');
        const early = Date.now() - sent.current < SLOW && next.tool === 'ok' && next.parts.length > 0;
        setState((now) => (!early || !now ? next : { ...next, ...asOne(next.parts.map((p) => ({ ...p, pull: p.pull ?? now.parts.find((x) => x.path === p.path && x.branch === p.branch)?.pull ?? null }))) }));
      }
    }, (e: Error) => turn.current === mine && setError(e.message));
  }, [site, wanted]);
  const place = site ? `${site.owner}/${site.repo}` : '';
  useEffect(() => {
    setState(null);
    setError('');
  }, [place, wanted]);
  useEffect(() => {
    look();
    const back = () => Date.now() - last.current > AGAIN && look();
    addEventListener('focus', back);
    return () => {
      // An answer about the site as it was is no longer of use.
      turn.current++; // eslint-disable-line react-hooks/exhaustive-deps
      removeEventListener('focus', back);
    };
  }, [look, branch]);
  const onSent = (done: Sent) => {
    sent.current = Date.now();
    setState((now) => now && { ...now, problem: undefined, ...done.review });
  };
  return { state, error, look, onSent };
}

/** What sending does now. `wait`: not known yet. `new`: opens a review. `more`: adds to the open one. */
export type Way = 'direct' | 'wait' | 'new' | 'more' | 'merged';
export function wayOf(on: boolean | undefined, { state }: Review): Way {
  if (!on) {
    return 'direct';
  }
  if (!state) {
    return 'wait';
  }
  if (!state.on) {
    return 'direct';
  }
  return state.pull?.state === 'open' ? 'more' : state.pull?.state === 'merged' ? 'merged' : 'new';
}

const and = (names: string[]) => new Intl.ListFormat('en').format(names);

/** How it goes, in a few words: for the sidebar, and next to its title. */
export function answerOf(pull: Pull): { text: string; tone: string } {
  if (pull.state !== 'open') {
    return pull.state === 'merged' ? { text: 'Accepted', tone: 'info' } : { text: 'Closed', tone: '' };
  }
  return pull.answer === 'changes' ? { text: 'Changes asked for', tone: 'warn' } : pull.answer === 'approved' ? { text: 'Approved', tone: 'info' } : { text: 'Waiting for review', tone: '' };
}

/** The same in sentences, with what there is to do about it. */
function story(pull: Pull, base: string): string[] {
  if (pull.state === 'merged') {
    return [`These changes are on “${base}” now. Your site shows them once it is built again.`];
  }
  if (pull.state === 'closed') {
    return [`It was closed, and nothing of it is on “${base}”. You can change something and send it again.`];
  }
  const who = and(pull.by);
  return [
    pull.answer === 'changes' ? `${who || 'Someone'} asked for changes. Make them here, and add them to the review.`
      : pull.answer === 'approved' ? `${who || 'Someone'} approved it. It goes online when someone merges it.`
        : 'Nobody has said yes or no yet.',
    ...(pull.comments > 0 ? [`There ${pull.comments === 1 ? 'is 1 comment' : `are ${pull.comments} comments`} on it.`] : []),
    ...(pull.checks === 'failing' ? ['A check on GitHub went wrong, such as building the site.'] : pull.checks === 'running' ? ['The checks on GitHub are still running.'] : []),
    ...(pull.clash ? [`Someone else changed the same text on “${base}”. That has to be settled on GitHub before it can go in.`] : []),
  ];
}

const Out = ({ href, children, primary }: { href: string; children: string; primary?: boolean }) => (
  <a className={`button${primary ? ' primary' : ''}`} href={href} target="_blank" rel="noreferrer">{children} <ExternalLink size={14} aria-hidden /></a>
);

/** The review this folder is on, or what is in the way of one. */
export function ReviewStatus({ review, way, sync, onLeave, onSee, onSetUp }: { review: Review; way: Way; sync: Sync; onLeave: () => Promise<void>; onSee: (which: Which) => void; onSetUp: () => void }) {
  const { state, error } = review;
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState('');
  if (way === 'wait') {
    return error
      ? <div className="notice bad" role="alert">{error}<div className="row"><button type="button" className="button" onClick={review.look}>Try again</button></div></div>
      : <p role="status">Asking GitHub about reviews…</p>;
  }
  if (!state) {
    return null;
  }
  if (!state.on) {
    // The settings ask for reviews, and here they can't be done. So it publishes as usual.
    return state.why ? <div className="notice" role="note">The settings of this site ask for a review of each change, but that is not possible here. {state.why}</div> : null;
  }
  const { pull, base, branch, tool, link } = state;
  if (branch === base) {
    return null;
  }
  const leave = () => {
    setLeaving(true);
    setProblem('');
    // When it worked, the site is read again and this is gone.
    onLeave().catch((e: Error) => setProblem(e.message)).finally(() => setLeaving(false));
  };
  const sentHere = state.sent;
  const going = state.parts.filter((p) => p.branch !== p.base);
  const where = (path: string) => (path ? `in “${path}”` : 'in the site');
  const done = pull?.state === 'merged';
  const back = <button type="button" className={`button${done ? ' primary' : ''}`} disabled={leaving || sync.busy} onClick={leave}>{leaving ? 'Going back…' : pull && !done ? 'Work on something else' : `Go back to “${base}”`}</button>;
  return (
    <section className="sheet review-status" aria-label="Review">
      {pull ? (
        <>
          <header className="row wrap"><h2>{pull.title}</h2><span className={`pill ${answerOf(pull).tone}`}>{answerOf(pull).text}</span></header>
          {story(pull, base).map((s) => <p key={s}>{s}</p>)}
          {going.length > 1 && !done && <p className="hint">It is in {going.length} parts, as the content is in a repository of its own. The content goes in first, and then the site.</p>}
        </>
      ) : (
        <>
          <h2>{sentHere ? 'One step left' : 'Not sent yet'}</h2>
          <p>{!sentHere ? `You are on the branch “${branch}”. What is on it goes to a review when you send it.`
            : tool === 'ok' ? `The branch “${branch}” is on GitHub, but it has no review yet.` : `The branch “${branch}” is on GitHub. Open the review there, unless you did that already.`}</p>
          {sentHere && tool !== 'ok' && (
            <p className="hint">
              {tool === 'missing' ? 'With GitHub’s own tool on this computer, the app opens a review for you and shows how it goes.' : 'GitHub’s own tool on this computer is not signed in. After that, the app opens a review for you and shows how it goes.'}
              {' '}<button type="button" className="link" onClick={onSetUp}>{tool === 'missing' ? 'Set it up' : 'Sign in'}</button>
            </p>
          )}
        </>
      )}
      {state.problem && <p className="notice bad" role="alert">GitHub said: {state.problem}</p>}
      {error && <p className="notice bad" role="alert">{error}</p>}
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      <div className="row wrap">
        {done && back}
        {going.length > 1 ? going.map((p) => (p.pull
          ? <button key={p.path} type="button" className="button" onClick={() => onSee({ part: p.path, number: p.pull!.number })}>See #{p.pull.number} {where(p.path)}</button>
          : p.sent && <Out key={p.path} href={p.link} primary={tool !== 'ok'}>{`Open the review ${where(p.path)} on GitHub`}</Out>))
          : pull ? <><button type="button" className="button" onClick={() => onSee({ part: going[0]?.path ?? '', number: pull.number })}>See the review</button><Out href={pull.url}>{`Open #${pull.number} on GitHub`}</Out></> : sentHere && <Out href={link} primary={tool !== 'ok'}>Open the review on GitHub</Out>}
        {!done && back}
      </div>
      {sync.changes.length > 0 && <p className="hint">{done ? `You have ${count(sync.changes.length, 'change')} that did not go with it. They come along to “${base}”.` : `When you go back to “${base}”, what you did not send comes along.`}</p>}
    </section>
  );
}

/** Asked once for a site on GitHub. Yes is for everyone who works on it, so it is in its settings. */
export function AskReview({ base, onYes, onNo }: { base: string; onYes: () => Promise<void>; onNo: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <section className="sheet review-status" aria-label="Do you want reviews?">
      <h2>Should someone look at changes first?</h2>
      <p>This site is on GitHub. If you work on it together, each change can go to a review, a pull request, and it is only online after someone agrees. Without that, what you publish goes straight to “{base}”.</p>
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row wrap">
        <button type="button" className="button primary" disabled={busy} onClick={() => {
          setBusy(true);
          setError('');
          onYes().catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
        }}>{busy ? 'Saving…' : 'Review changes first'}</button>
        <button type="button" className="button" disabled={busy} onClick={onNo}>Publish directly</button>
      </div>
      <p className="hint">A review is for everyone who works on this site: it is saved in its settings. You can change it there, under Reviews.</p>
    </section>
  );
}

/** What the review is called when nobody says it. */
export const usualTitle = (sync: Sync, state: ReviewState | null) =>
  reviewTitle(sync.chosen.map((c) => ({ name: sync.title(c.path) ?? basename(c.path), state: c.state })), state && state.branch !== state.base ? state.branch : '');

export function DescribeReview({ sync, state }: { sync: Sync; state: ReviewState | null }) {
  return (
    <>
      <label className="field">What did you change?<input value={sync.message} maxLength={200} placeholder={usualTitle(sync, state)} disabled={sync.busy} onChange={(e) => sync.write(e.target.value)} /></label>
      <label className="field">For who looks at it<textarea rows={3} value={sync.note} placeholder="Not needed. Such as what to pay attention to." disabled={sync.busy} onChange={(e) => sync.writeNote(e.target.value)} /></label>
    </>
  );
}
