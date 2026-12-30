// A page that was changed here and somewhere else: what differs, next to each other, to choose
// from. What only one of the two changed is combined without asking.

import { CircleCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type Answer, type Answers, type Clash, isSettled, type Plan, planCombine, type Sides } from '../core/combine';
import { compareWords } from '../core/diff';
import { contentTypeFor } from '../core/fields';
import { parseFile } from '../core/frontmatter';
import { basename, isWritablePath, isMedia } from '../core/paths';
import type { CombineFile, CombineState, GitState, Settled, Site } from '../core/types';
import { type ApiError, combineGit, getClashes } from './api';
import { summarise } from './ContentList';
import { count } from './sync';

/** How two versions of this file go together, in the words of its form. */
export function planFor(site: Site, path: string, sides: Sides): Plan {
  const page = isWritablePath(path) && !isMedia(path);
  const { fields } = page ? contentTypeFor(parseFile(sides.mine).data, path, site.config) : { fields: [] };
  return planCombine(sides, site.config, {
    page,
    modified: fields.filter((f) => f.isModifiedDate).map((f) => f.name),
    nameOf: (name) => fields.find((f) => f.name === name)?.title || name,
  });
}

/** One of the two, with what is different from the other one marked. */
function Version({ text, other, gone }: { text: string; other: string; gone: string }) {
  if (!text) {
    return <p className="muted"><em>{gone}</em></p>;
  }
  const parts = other ? compareWords(other, text).filter((p) => p.sign !== '-') : [{ sign: ' ', text }];
  return <p>{parts.map((p, i) => (p.sign === '+' && parts.length > 1 ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</p>;
}

/** One thing both changed, and the ways to settle it. */
function Question({ clash, answer, disabled, onAnswer }: { clash: Clash; answer: Answer | undefined; disabled: boolean; onAnswer: (answer: Answer) => void }) {
  const { id, where, detail, mine, theirs, both, own } = clash;
  const typed = typeof answer === 'object';
  const option = (value: 'mine' | 'theirs', label: string, text: string, other: string) => (
    <label className="version">
      <span className="row"><input type="radio" name={id} checked={answer === value} disabled={disabled} onChange={() => onAnswer(value)} /> <strong>{label}</strong></span>
      <Version text={text} other={other} gone={detail ? 'Empty' : 'Taken out'} />
    </label>
  );
  return (
    <fieldset className="clash">
      <legend>{detail ? where : where ? `Under “${where}”` : 'At the start of the text'}</legend>
      <div className="versions">
        {option('mine', 'Yours', mine, theirs)}
        {option('theirs', 'Theirs', theirs, mine)}
      </div>
      {(both || own) && (
        <div className="row wrap">
          {both && <label className="row"><input type="radio" name={id} checked={answer === 'both'} disabled={disabled} onChange={() => onAnswer('both')} /> Keep both</label>}
          {own && <label className="row"><input type="radio" name={id} checked={typed} disabled={disabled} onChange={() => onAnswer({ own: (answer === 'theirs' ? theirs : mine) || theirs })} /> Write it myself</label>}
        </div>
      )}
      {typed && <textarea aria-label={`Your own version of ${where || 'the start of the text'}`} rows={detail ? 2 : 5} value={answer.own} disabled={disabled} onChange={(e) => onAnswer({ own: e.target.value })} />}
    </fieldset>
  );
}

/** Every question about a file, and the way to answer them all at once. */
export function Questions({ plan, answers, disabled = false, onAnswers }: { plan: Plan; answers: Answers; disabled?: boolean; onAnswers: (answers: Answers) => void }) {
  const all = (answer: 'mine' | 'theirs') => onAnswers(Object.fromEntries(plan.clashes.map((c) => [c.id, answer])));
  const result = useMemo(() => {
    try {
      return isSettled(plan, answers) ? plan.build(answers) : null;
    } catch {
      return null;
    }
  }, [plan, answers]);
  return (
    <div className="stack clashes">
      {plan.clashes.length > 1 && <div className="row"><button type="button" className="button" disabled={disabled} onClick={() => all('mine')}>Yours for all</button><button type="button" className="button" disabled={disabled} onClick={() => all('theirs')}>Theirs for all</button></div>}
      {plan.clashes.map((c) => <Question key={c.id} clash={c} answer={answers[c.id]} disabled={disabled} onAnswer={(a) => onAnswers({ ...answers, [c.id]: a })} />)}
      {result !== null && <details><summary>See the whole result</summary><pre className="result">{result}</pre></details>}
    </div>
  );
}

const WHOLE = 'whole';
/** What there is to answer about a file, and what becomes of it then. */
function useFiles(site: Site, state: CombineState | null) {
  return useMemo(() => (state?.files ?? []).map((file) => {
    const { path, before, mine, theirs, unreadable } = file;
    const plan = !unreadable && mine !== null && theirs !== null ? planFor(site, path, { before, mine, theirs }) : null;
    return {
      file, plan,
      open: (a: Answers) => (plan ? plan.clashes.filter((c) => a[c.id] === undefined).length : a[WHOLE] === undefined ? 1 : 0),
      settle: (a: Answers): Settled => (plan ? { path, text: plan.build(a) } : { path, keep: a[WHOLE] === 'theirs' ? 'theirs' : 'mine' }),
    };
  }), [site, state]);
}

/** A file of which one side is taken as it is: a picture, or a page that one of the two deleted. */
function Whole({ file, answer, disabled, onAnswer }: { file: CombineFile; answer: Answer | undefined; disabled: boolean; onAnswer: (a: Answer) => void }) {
  const gone = file.unreadable ? null : file.mine === null ? 'mine' : 'theirs';
  const say = (side: 'mine' | 'theirs') => (gone === null ? `Keep ${side === 'mine' ? 'your' : 'their'} version` : gone === side ? 'Delete this file' : 'Keep this file, as it was changed');
  return (
    <fieldset className="clash">
      <legend>{gone === 'mine' ? 'You deleted this file, and someone else changed it.' : gone === 'theirs' ? 'Someone else deleted this file, and you changed it.' : 'This file can only be kept as a whole.'}</legend>
      {(['mine', 'theirs'] as const).map((side) => <label key={side} className="row"><input type="radio" name={file.path} checked={answer === side} disabled={disabled} onChange={() => onAnswer(side)} /> {say(side)}</label>)}
    </fieldset>
  );
}

interface Props {
  site: Site;
  onBack: () => void;
  onDone: (state: GitState) => void;
}

export function CombineView({ site, onBack, onDone }: Props) {
  const [state, setState] = useState<CombineState | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answers>>({});
  const [wanted, setWanted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(site);
  latest.current = site;
  const [attempt, setAttempt] = useState(0);
  // Only once: reading the site again must not throw away what was chosen.
  useEffect(() => {
    let current = true;
    setState(null);
    getClashes(latest.current).then((s) => current && setState(s), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [attempt, site.repo]);
  const files = useFiles(site, state);
  const of = (path: string) => answers[path] ?? {};
  const asked = files.filter((f) => !f.plan || f.plan.clashes.length > 0);
  const quiet = files.length - asked.length + (state?.folders.length ?? 0);
  const current = asked.find((f) => f.file.path === wanted) ?? asked[0];
  const open = asked.reduce((n, f) => n + f.open(of(f.file.path)), 0);
  const title = (path: string) => {
    const page = site.pages.find((p) => p.path === path);
    return page ? summarise(page, site).title : basename(path);
  };
  const combine = async () => {
    setBusy(true);
    setError('');
    try {
      onDone((await combineGit(site, state!.key, files.map((f) => f.settle(of(f.file.path))))).state);
    } catch (e) {
      setError((e as Error).message);
      if ((e as ApiError).clash) {
        setAnswers({});
        setAttempt((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };
  const nothing = !!state && files.length === 0 && state.folders.length === 0;
  const next = asked.find((f) => f !== current && f.open(of(f.file.path)) > 0);
  return (
    <main className="list changes combine">
      <div className="stack tight">
        <h1>Combine two versions</h1>
        {!state && !error && <p role="status">Comparing your version with the published one…</p>}
        {asked.length > 0 && <p>You and someone else changed the same thing. Choose what to keep. Nothing changes until you press Combine, and nothing is published yet after that.</p>}
        {asked.length === 0 && state && !nothing && <p>There is nothing to choose: the changes go together without a question.</p>}
        {nothing && <p>There is nothing to combine any more.</p>}
        {asked.length > 0 && quiet > 0 && <p className="hint">{count(quiet, 'other file goes', 'other files go')} together without a question.</p>}
      </div>
      {error && <div className="notice bad" role="alert">{error}</div>}
      <div className="changes-body">
        <form className="changes-side" aria-label="Combine" onSubmit={(e) => (e.preventDefault(), void combine())}>
          {asked.length > 0 && (
            <div className="sheet">
              <ul aria-label="Files to choose for">
                {asked.map((f) => {
                  const left = f.open(of(f.file.path));
                  return (
                    <li key={f.file.path}>
                      <button type="button" title={f.file.path} aria-current={f === current || undefined} onClick={() => setWanted(f.file.path)}>
                        <strong>{title(f.file.path)}</strong>
                        {left > 0 ? <span className="pill">{left} to choose</span> : <CircleCheck size={16} className="saved" role="img" aria-label="Done" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {state && !nothing && <button className="button primary" disabled={busy || open > 0}>{busy ? 'Combining…' : 'Combine'}</button>}
          {open > 0 && <p className="hint">{open} {open === 1 ? 'choice' : 'choices'} to go.</p>}
          {error && !state && <button type="button" className="button" onClick={() => (setError(''), setAttempt((n) => n + 1))}>Try again</button>}
          <button type="button" className="button" disabled={busy} onClick={onBack}>{nothing ? 'Back to your changes' : 'Not now'}</button>
        </form>
        {current && (
          <section key={current.file.path} className="sheet changes-file" aria-label={current.file.path}>
            <header>
              <h2>{title(current.file.path)}</h2>
              <p className="page-path">{current.file.path}</p>
              {current.file.by && <p className="hint">Also changed by {current.file.by.name}, {new Date(current.file.by.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</p>}
            </header>
            {current.plan
              ? <Questions plan={current.plan} answers={of(current.file.path)} disabled={busy} onAnswers={(a) => setAnswers((all) => ({ ...all, [current.file.path]: a }))} />
              : <Whole file={current.file} answer={of(current.file.path)[WHOLE]} disabled={busy} onAnswer={(a) => setAnswers((all) => ({ ...all, [current.file.path]: { [WHOLE]: a } }))} />}
            {next && current.open(of(current.file.path)) === 0 && <div><button type="button" className="button" onClick={() => setWanted(next.file.path)}>Next: {title(next.file.path)}</button></div>}
          </section>
        )}
      </div>
    </main>
  );
}

/** The same for one page that is open, where the other version is already in the folder. */
export function CombineDialog({ site, path, sides, onUse, onClose }: { site: Site; path: string; sides: Sides; onUse: (text: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [plan] = useState(() => planFor(site, path, sides));
  const [answers, setAnswers] = useState<Answers>({});
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="media combine" aria-label="Combine two versions" onClose={onClose}>
      <h2>Combine two versions</h2>
      <p>What only one of you changed is already combined.</p>
      <Questions plan={plan} answers={answers} onAnswers={setAnswers} />
      <div className="row end">
        <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
        <button type="button" className="button primary" disabled={!isSettled(plan, answers)} onClick={() => {
          onUse(plan.build(answers));
          ref.current?.close();
        }}>Combine</button>
      </div>
    </dialog>
  );
}
