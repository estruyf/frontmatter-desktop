import { useEffect, useRef, useState } from 'react';
import { type Question, readOutput } from '../core/scripts';
import type { FileChange, FrontMatterData, Site } from '../core/types';
import { copyMediaMeta, saveAll } from './api';
import type { PendingRun } from './App';
import { type Saved, shaOf } from './site';
import type { JobResult, Workspace } from './workspace';

interface Props {
  run: PendingRun;
  site: Site;
  workspace: Workspace;
  onApply: (path: string, fields: FrontMatterData) => Promise<void>;
  /** Open pages that are not saved. */
  edited: string[];
  onSaved: Saved;
  /** A script changed files in the folder, so they are read again. */
  onDisk: (paths: string[]) => Promise<void>;
  onClose: () => void;
}

type Step =
  | { at: 'start' }
  | { at: 'running' }
  | { at: 'questions'; questions: Question[]; answers: string[] }
  | { at: 'done'; job: JobResult; result: Result }
  | { at: 'failed'; message: string; detail?: string };

/** What a run did, for all its pages or files together. */
interface Result {
  text: string;
  opens: Array<{ url?: string; path?: string }>;
  /** Files the script asks to delete. */
  files: FileChange[];
  /** Files that are changed in the folder already. */
  disk: string[];
  /** Pages with other fields now, as edits that are not saved. */
  applied: string[];
  failed: Array<{ path: string; why: string }>;
  stopped: boolean;
}


/** Run a script and deal with what it did: show its answer, put its changes in the open
 *  page, and offer to save the other files it made. */
export function ScriptRun({ run, site, workspace, edited, onApply, onSaved, onDisk, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>({ at: workspace.ready ? 'running' : 'start' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { script, targets } = run;
  const page = script.type === 'content' && targets.length === 1 ? targets[0].path : null;
  const began = useRef(false);
  const [progress, setProgress] = useState<{ id: string; finished: number } | null>(null);
  const [stopping, setStopping] = useState(false);
  const stopped = useRef(false);
  const what = script.type === 'content' ? 'pages' : 'files';
  const behind = targets.filter((t) => edited.includes(t.path)).map((t) => t.path);

  const execute = async (answers: string[]) => {
    setStep({ at: 'running' });
    try {
      const job = await workspace.run(script, targets, answers, (id, finished) => setProgress({ id, finished }));
      const runs = job.outputs?.length ? job.outputs : [{ path: targets.length === 1 ? targets[0].path : '', code: job.code, stdout: job.stdout }];
      const outputs = runs.map((r) => {
        const output = readOutput(r.stdout, job.folder);
        // What a field's own script gives is a change of that one field.
        const given = output.kind === 'value' && run.field && output.value !== undefined && output.value !== null && output.value !== '';
        return { path: r.path, code: r.code, output: output.kind !== 'value' ? output : given ? { kind: 'fields' as const, fields: { [run.field!]: output.value } } : { kind: 'text' as const, text: '' } };
      });
      const disk = [...job.changed.map((c) => c.path), ...job.skipped];
      const good = outputs.filter((o) => o.code === 0);
      if (good.length === 0 || (job.timedOut && targets.length <= 1)) {
        if (disk.length > 0) {
          await onDisk(disk);
        }
        const also = disk.length > 0 ? ` It did change ${disk.join(', ')} before that.` : '';
        return setStep({ at: 'failed', message: (stopped.current ? 'You stopped the script.' : job.timedOut ? 'The script took longer than five minutes and was stopped.' : `The script stopped with an error (exit code ${job.code}).`) + also, detail: job.stderr || job.stdout });
      }
      const asked = good.find((o) => o.output.kind === 'questions')?.output;
      if (asked?.kind === 'questions') {
        return setStep({ at: 'questions', questions: asked.questions, answers });
      }
      const unknown = good.find((o) => o.output.kind === 'unsupported')?.output;
      if (unknown?.kind === 'unsupported' && good.length === 1) {
        return setStep({ at: 'failed', message: `This script asks for “${unknown.action}”, which only works in VS Code.` });
      }

      const files: FileChange[] = [];
      const applied: string[] = [];
      const first = page ? good[0].output : undefined;
      const fields = first?.kind === 'fields' ? first.fields : undefined;
      if (disk.length > 0) {
        // They are in the folder already: nothing to save, only to read again.
        await onDisk(disk);
      }
      // What was written about an image goes along to the one that takes its place.
      for (const { output } of good) {
        const [from, to] = output.kind === 'copy' ? [output.path, output.to] : output.kind === 'delete' ? [output.path, output.replacedBy] : [];
        if (from && to) {
          await copyMediaMeta(site, from, to);
          await onDisk([]);
        }
      }
      for (const { output } of good) {
        const baseSha = output.kind === 'delete' ? shaOf(site, output.path) : null;
        if (output.kind === 'delete' && baseSha && !disk.includes(output.path) && !files.some((f) => f.path === output.path)) {
          files.push({ path: output.path, baseSha, remove: true });
        }
      }
      if (page && fields) {
        await onApply(page, fields);
        applied.push(page);
      } else if (!page && script.type === 'content') {
        // Each page gets its own answer.
        for (const { path, output } of good) {
          if (path && output.kind === 'fields') {
            await onApply(path, output.fields);
            applied.push(path);
          }
        }
      }
      const failed = outputs.filter((o) => o.code !== 0).map((o) => ({ path: o.path, why: `exit code ${o.code}` }));
      good.forEach((o) => o.output.kind === 'unsupported' && failed.push({ path: o.path, why: `asks for “${o.output.action}”, which only works in VS Code` }));
      setStep({
        at: 'done', job,
        result: {
          text: good.flatMap((o) => (o.output.kind === 'text' && o.output.text ? [o.output.text] : [])).join('\n'),
          opens: good.flatMap((o) => (o.output.kind === 'open' ? [o.output] : [])),
          files, disk, applied, failed,
          stopped: targets.length > outputs.length,
        },
      });
    } catch (e) {
      setStep({ at: 'failed', message: (e as Error).message });
    }
  };

  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    if (workspace.ready && !began.current) {
      began.current = true;
      void execute([]);
    }
  }); // Runs once, as soon as the site is ready.

  useEffect(() => {
    // The field shows what its script did. Only something else is worth a dialog.
    if (run.field && step.at === 'done' && step.result.applied.length > 0 && !step.result.text && [step.result.disk, step.result.files, step.result.failed, step.result.opens].every((l) => l.length === 0)) {
      ref.current?.close();
    }
    if (run.quiet && step.at === 'done' && !step.result.text && [step.result.files, step.result.failed, step.result.opens].every((l) => l.length === 0)) {
      ref.current?.close();
    }
  }, [step, run.field, run.quiet]);

  const writing = useRef(false);
  const save = async (files: FileChange[]) => {
    writing.current = true;
    setSaving(true);
    setError('');
    try {
      await saveAll(site, files, onSaved);
      writing.current = false;
      ref.current?.close();
    } catch (e) {
      writing.current = false;
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const close = () => ref.current?.close();
  return (
    <dialog ref={ref} onClose={() => (step.at === 'running' || writing.current ? ref.current?.showModal() : onClose())} onCancel={(e) => (step.at === 'running' || writing.current) && e.preventDefault()} aria-label={script.title}>
      <div className="stack">
        <h2>{script.title}</h2>
        {step.at === 'start' && (
          <>
            <p>{workspace.state === 'busy' ? 'Getting your site ready. The script runs as soon as that is done.' : 'This needs your site to be ready first.'}</p>
            {(workspace.error || workspace.status?.phase === 'failed') && <p className="notice bad" role="alert">{workspace.error || workspace.status?.error}</p>}
            {workspace.state === 'busy' && <p className="page-path">{workspace.lines.at(-1)?.text.slice(0, 160)}</p>}
            <div className="row end">
              <button className="button" onClick={close}>Cancel</button>
              {workspace.state !== 'busy' && <button className="button primary" onClick={() => void workspace.open()}>Start the site and run it</button>}
            </div>
          </>
        )}
        {step.at === 'running' && (
          <>
            <p role="status">{targets.length > 1 ? `Running for ${targets.length} ${what}…${progress ? ` ${progress.finished} done.` : ''}` : 'Running…'}</p>
            {targets.length > 1 && <progress max={targets.length} value={progress?.finished ?? 0} aria-label="Progress" />}
            {behind.length > 0 && <p className="hint">{behind.length === 1 ? 'This page has' : `${behind.length} pages have`} edits you did not save. The script sees the saved version.</p>}
            {progress && <div className="row end">{stopping && targets.length > 1 && <span className="hint grow">It stops after this one.</span>}<button className="button" onClick={() => {
              // For several, the first press lets the one that runs finish.
              const now = stopping || targets.length === 1;
              setStopping(true);
              stopped.current = now;
              void workspace.cancel(progress.id, now).catch(() => {});
            }}>{stopping ? 'Stop now' : 'Stop'}</button></div>}
          </>
        )}
        {step.at === 'questions' && <Questions questions={step.questions} onCancel={close} onAnswer={(given) => void execute([...step.answers, ...given])} />}
        {step.at === 'failed' && (
          <>
            <p className="notice bad" role="alert">{step.message}</p>
            {step.detail && <pre className="result">{step.detail}</pre>}
            <div className="row end"><button className="button" onClick={close}>Close</button></div>
          </>
        )}
        {step.at === 'done' && <Done site={site} job={step.job} result={step.result} what={what} saving={saving} error={error} onUndo={(paths) => void workspace.undo(step.job.id, paths).then(() => onDisk(paths)).then(close, (e: Error) => setError(e.message))} onSave={(files) => void save(files)} onClose={close} />}
      </div>
    </dialog>
  );
}


function Done({ site, job, result: r, what, saving, error, onUndo, onSave, onClose }: { site: Site; job: JobResult; result: Result; what: string; saving: boolean; error: string; onUndo: (paths: string[]) => void; onSave: (files: FileChange[]) => void; onClose: () => void }) {
  const quiet = !r.text && r.opens.length === 0 && r.files.length === 0 && r.disk.length === 0 && r.applied.length === 0 && r.failed.length === 0;
  const listed = r.disk.map((path) => ({ path, gone: job.changed.some((c) => c.path === path && c.base64 === null) }));
  return (
    <>
      {r.stopped && <p>Stopped. It did not get to every one of the {what}.</p>}
      {r.applied.length === 1 && <p>The page is updated. Look it over, then save it.</p>}
      {r.applied.length > 1 && <p>{r.applied.length} pages are filled in, but not saved yet. Look them over, then save them with the button at the top.</p>}
      {r.text && <pre className="result">{r.text}</pre>}
      {r.opens.map((o, i) => (o.url ? <p key={i}><a href={o.url} target="_blank" rel="noreferrer">Open {o.url}</a></p> : <p key={i}>The script wants to open {o.path}.</p>))}
      {quiet && <p>Done. Nothing changed.</p>}
      {r.disk.length > 0 && (
        <>
          <p>Done. The script changed {r.disk.length === 1 ? 'a file' : `${r.disk.length} files`} in your folder:</p>
          <ul className="changed">{listed.slice(0, 50).map((f) => <li key={f.path}>{f.gone ? 'Deleted' : 'Written'} <code>{f.path}</code></li>)}{listed.length > 50 && <li>and {listed.length - 50} more</li>}</ul>
        </>
      )}
      {r.files.length > 0 && (
        <>
          <p>The script asks to delete:</p>
          <ul className="changed">{r.files.map((f) => <li key={f.path}><code>{f.path}</code></li>)}</ul>
        </>
      )}
      {r.failed.length > 0 && <div className="notice bad"><p>It did not work for {r.failed.length} {what}:</p><ul>{r.failed.slice(0, 20).map((f) => <li key={f.path}>{f.path} ({f.why})</li>)}</ul>{job.stderr && <pre className="result">{job.stderr}</pre>}</div>}
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row end">
        {r.disk.length > 0 && <button className="button" disabled={saving} onClick={() => onUndo(r.disk)}>Undo</button>}
        {r.files.length > 0 && site.canPush && <button className="button primary" disabled={saving} onClick={() => onSave(r.files)}>{saving ? 'Saving…' : 'Delete'}</button>}
        <button className={`button ${r.files.length === 0 ? 'primary' : ''}`} onClick={onClose}>{r.disk.length > 0 ? 'Keep' : 'Close'}</button>
      </div>
    </>
  );
}

function Questions({ questions, onAnswer, onCancel }: { questions: Question[]; onAnswer: (answers: string[]) => void; onCancel: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(questions.map((q) => [q.name, q.default ?? q.options?.[0] ?? ''])));
  return (
    <form onSubmit={(e) => (e.preventDefault(), onAnswer(questions.map((q) => `${q.name}=${values[q.name]}`)))}>
      {questions.map((q) => (
        <label key={q.name} className="field">
          {q.message}
          {q.options ? (
            <select value={values[q.name]} onChange={(e) => setValues((v) => ({ ...v, [q.name]: e.target.value }))}>{q.options.map((o) => <option key={o}>{o}</option>)}</select>
          ) : (
            <input value={values[q.name]} required onChange={(e) => setValues((v) => ({ ...v, [q.name]: e.target.value }))} />
          )}
        </label>
      ))}
      <div className="row end">
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button className="button primary">Continue</button>
      </div>
    </form>
  );
}
