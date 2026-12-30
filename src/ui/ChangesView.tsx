// Everything that is not online yet, to look at and to publish: the list on the left, and what
// is different in one of them next to it.

import { useEffect, useRef, useState } from 'react';
import { type ApiError, getGit, sendReview, syncGit, type Which } from './api';
import { basename } from '../core/paths';
import { AskReview, DescribeReview, type Review, ReviewStatus, usualTitle, wayOf } from './review';
import { ChooseAll, ConfirmUndo, count, Describe, FileChanges, LISTED, MoreChanges, NoChanges, StatePill, SyncButton, SyncError, SyncIntro, type SyncProps, useSync } from './sync';

interface Props extends SyncProps {
  said: string;
  onOpen: (path: string) => void;
  onLost: (error: ApiError) => void;
  review: Review;
  /** Say yes or no to reviews. Null: that was answered. */
  ask: { yes: () => Promise<void>; no: () => void } | null;
  /** Back to the branch the site is made from. */
  onLeave: () => Promise<void>;
  /** To what everyone said about a review. */
  onSee: (which: Which) => void;
  /** To where GitHub's tool is set up. */
  onSetUp: () => void;
}

export function ChangesView({ said, onOpen, onLost, review, ask, onLeave, onSee, onSetUp, ...props }: Props) {
  const { site, unsaved } = props;
  const sync = useSync({ ...props, onLost });
  const { state, setState, error, changes, left, busy, working, remote, main } = sync;
  /** With the content in a repository of its own, a change can need a review in a place that has none yet. */
  const parted = (review.state?.parts.length ?? 0) > 1;
  const way = wayOf(site.config.git.review, review);
  const about = review.state;
  const onBase = !!about && about.branch === about.base;
  /** On a branch of its own there can still be a review to open, when that can be done from here. */
  const nothingNew = sync.chosen.length === 0 && sync.ahead === 0 && (onBase || (about?.tool !== 'ok' && !!about?.sent));
  const send = () => {
    if (way === 'wait' || way === 'merged' || (way === 'new' && (nothingNew || !state))) {
      return;
    }
    if (way === 'new') {
      void sync.publish(async (only) => {
        const sent = await sendReview(site, { title: sync.message.trim() || usualTitle(sync, about), text: sync.note, only });
        review.onSent(sent);
        return { ...sent, said: sent.review.pull ? 'Sent for review.' : 'Sent to GitHub.' };
      });
    } else {
      void sync.publish(way === 'more' ? async (only) => {
        if (parted) {
          const sent = await sendReview(site, { title: sync.message.trim() || usualTitle(sync, about), text: '', only });
          review.onSent(sent);
          return { ...sent, said: sent.steps.some((s) => s.sent) ? 'Added to the review.' : undefined };
        }
        const done = await syncGit(site, sync.message, only);
        return { ...done, said: done.steps.some((s) => s.sent) ? 'Added to the review.' : undefined };
      } : undefined).then((ok) => ok && way === 'more' && review.look());
    }
  };
  const shown = changes.slice(0, LISTED);
  const [wanted, setWanted] = useState('');
  /** The first one that goes along, until someone chooses. */
  const current = shown.find((c) => c.path === wanted) ?? shown.find((c) => !left.has(c.path)) ?? shown[0];

  // Files can change in another program while this is open. What is read here has to be what is
  // published, so after coming back it is all read again.
  const [moment, setMoment] = useState(() => String(Date.now()));
  useEffect(() => {
    let mine = true;
    const look = () => {
      if (!working.current) {
        setMoment(String(Date.now()));
        getGit(site).then((s) => mine && !working.current && setState(s), () => {});
      }
    };
    addEventListener('focus', look);
    return () => {
      mine = false;
      removeEventListener('focus', look);
    };
  }, [site, setState, working]);

  const list = useRef<HTMLUListElement>(null);
  const step = (by: number) => {
    const next = shown[shown.findIndex((c) => c.path === current?.path) + by];
    if (next) {
      setWanted(next.path);
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-current]')?.focus());
    }
  };
  const title = current && sync.title(current.path);
  return (
    <main className="list changes">
      <div className="stack tight">
        <h1>{way === 'new' || way === 'wait' ? 'Send your changes for review' : way === 'more' || way === 'merged' ? 'Your review' : remote || !state ? 'Put your changes online' : 'Keep a version'}</h1>
        {said && !error && way !== 'merged' && <p className="saved" role="status">{said}</p>}
        {!state && !error && <p role="status">Looking at what changed…</p>}
        {state && <SyncIntro sync={sync} unsaved={unsaved} where={way === 'direct' ? undefined : way === 'merged' ? 'What you sent was accepted.' : way === 'more' ? 'What you add here goes to the same review.' : nothingNew && !onBase ? 'Everything you kept here is on GitHub.' : `These are saved on this computer. Someone looks at them on GitHub before they are on ${about?.base ? `“${about.base}”` : 'your site'}.`} />}
        {way !== 'direct' || site.config.git.review ? <ReviewStatus review={review} way={way} sync={sync} onLeave={onLeave} onSee={onSee} onSetUp={onSetUp} />
          : ask && about?.possible && onBase && <AskReview base={about.base} onYes={ask.yes} onNo={ask.no} />}
      </div>
      <div className="changes-body">
        <form className="changes-side" aria-label="Publish" onSubmit={(e) => (e.preventDefault(), send())}>
          {changes.length > 0 ? (
            <div className="sheet">
              {changes.length > 1 && <ChooseAll sync={sync} />}
              <ul ref={list} aria-label="Changed files" onKeyDown={(e) => {
                const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
                if (by) {
                  e.preventDefault();
                  step(by);
                }
              }}>
                {shown.map((c) => (
                  <li key={c.path}>
                    <input type="checkbox" aria-label={`Include ${c.path}`} checked={!left.has(c.path)} disabled={busy} onChange={() => sync.toggle(c.path)} />
                    <button type="button" title={c.path} aria-current={c === current || undefined} onClick={() => setWanted(c.path)}>
                      <strong>{sync.title(c.path) ?? basename(c.path)}</strong>
                      <StatePill state={c.state} />
                      {!left.has(c.path) && c.state !== 'deleted' && sync.hints(c.path).map((h) => <span key={h} className="hint wide-hint">{h}</span>)}
                    </button>
                  </li>
                ))}
              </ul>
              <MoreChanges sync={sync} />
            </div>
          ) : state && (way === 'more' && sync.nothing ? <p className="hint">There is nothing new to add to it.</p> : way !== 'merged' && <NoChanges sync={sync} />)}
          {state && (way === 'new' ? !nothingNew && <DescribeReview sync={sync} state={about} /> : (way === 'direct' || way === 'more') && <Describe sync={sync} />)}
          <SyncError sync={sync} />
          {way === 'new' ? (changes.length > 0 || !nothingNew) && <button className="button primary" disabled={busy || !state || nothingNew}>{busy ? 'Sending…' : 'Send for review'}</button>
            : way === 'more' && sync.chosen.length > 0 ? <button className="button primary" disabled={busy || sync.blocked}>{busy ? 'Sending…' : `Add ${count(sync.chosen.length, 'change')} to the review`}</button>
            : (way === 'direct' || way === 'more') && <SyncButton sync={sync} />}
          {way === 'direct' && remote && changes.length > 0 && (!main?.base || main.base === main.branch) && <p className="hint">Your site shows the changes once it is built again.</p>}
        </form>
        {current && (
          <section key={current.path} className="sheet changes-file" aria-label={current.path}>
            <header className="row wrap">
              <div className="grow"><h2>{title ?? basename(current.path)}</h2><p className="page-path">{current.path}</p></div>
              {current.state !== 'deleted' && sync.isPage(current.path) && <button type="button" className="button" onClick={() => onOpen(current.path)}>Open page</button>}
              {(current.state === 'changed' || current.state === 'deleted') && <button type="button" className="button" disabled={busy} onClick={() => sync.setUndoing(current.path)}>Undo these changes…</button>}
            </header>
            <FileChanges site={site} path={current.path} moment={moment} readable={sync.isPage(current.path) ? sync.nameOf(current.path) : undefined} />
          </section>
        )}
      </div>
      <ConfirmUndo sync={sync} />
    </main>
  );
}
