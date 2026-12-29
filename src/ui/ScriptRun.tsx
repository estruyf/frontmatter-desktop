import { useEffect, useRef, useState } from 'react';
import { isMedia, isVideo, isWritablePath, basename } from '../core/paths';
import { type Question, readOutput } from '../core/scripts';
import type { FileChange, FrontMatterData, Site } from '../core/types';
import { copyMediaMeta, saveAll } from './api';
import type { PendingRun } from './App';
import type { Upload } from './images';
import { type Saved, shaOf } from './site';
import type { JobResult, Workspace } from './workspace';

interface Props {
  run: PendingRun;
  site: Site;
  workspace: Workspace;
  onApply: (path: string, result: { text?: string; fields?: FrontMatterData; uploads: Upload[] }) => Promise<void>;
  /** Open pages that differ from what is published. */
  edited: string[];
  onSaved: Saved;
  /** The desktop app: a script changed files in the folder, so they are read again. */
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
  /** Hosted: files that wait for a save. Desktop: files the script asks to delete. */
  files: FileChange[];
  /** Desktop: files that are changed in the folder already. */
  disk: string[];
  others: string[];
  drafts: string[];
  /** Pages with other fields now, as edits that are not saved. */
  applied: string[];
  failed: Array<{ path: string; why: string }>;
  stopped: boolean;
  /** Hosted: a title, alt text or caption that should have been copied. */
  lost: boolean;
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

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
  const behind = site.local ? targets.filter((t) => edited.includes(t.path)).map((t) => t.path) : [];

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
      const disk = site.local ? [...job.changed.map((c) => c.path), ...job.skipped] : [];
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
      const others: string[] = site.local ? [] : [...job.skipped];
      const uploads: Upload[] = [];
      const drafts: string[] = [];
      const applied: string[] = [];
      let text: string | undefined;
      const first = page ? good[0].output : undefined;
      const fields = first?.kind === 'fields' ? first.fields : undefined;
      for (const c of site.local ? [] : job.changed) {
        const baseSha = shaOf(site, c.path);
        if (page && c.path === page && c.base64 !== null) {
          text = new TextDecoder().decode(bytes(c.base64));
        } else if (c.base64 !== null && edited.includes(c.path)) {
          // Saving it now would also publish the edits someone is still working on.
          await onApply(c.path, { text: new TextDecoder().decode(bytes(c.base64)), uploads: [] });
          drafts.push(c.path);
        } else if (c.base64 === null) {
          if (baseSha) {
            files.push({ path: c.path, baseSha, remove: true });
          }
        } else if (page && !baseSha && fields && isMedia(c.path) && isWritablePath(c.path) && JSON.stringify(fields).includes(basename(c.path))) {
          // Made for this page, so it is saved together with it.
          const type = `${isVideo(c.path) ? 'video' : 'image'}/${c.path.split('.').pop()!.replace('jpg', 'jpeg')}`;
          uploads.push({ path: c.path, base64: c.base64, url: URL.createObjectURL(new Blob([bytes(c.base64)], { type })) });
        } else if (isWritablePath(c.path)) {
          files.push({ path: c.path, baseSha, base64: c.base64 });
        } else if (site.config.dataFiles.some((d) => d.file === c.path)) {
          files.push({ path: c.path, baseSha, content: new TextDecoder().decode(bytes(c.base64)) });
        } else {
          others.push(c.path);
        }
      }
      if (disk.length > 0) {
        // They are in the folder already: nothing to save, only to read again.
        await onDisk(disk);
      }
      // What was written about an image goes along to the one that takes its place.
      let lost = false;
      for (const { output } of good) {
        const [from, to] = output.kind === 'copy' ? [output.path, output.to] : output.kind === 'delete' ? [output.path, output.replacedBy] : [];
        if (from && to) {
          if (site.local) {
            await copyMediaMeta(site, from, to);
            await onDisk([]);
          } else {
            lost = true;
          }
        }
      }
      for (const { output } of good) {
        const baseSha = output.kind === 'delete' ? shaOf(site, output.path) : null;
        if (output.kind === 'delete' && baseSha && !disk.includes(output.path) && !files.some((f) => f.path === output.path)) {
          files.push({ path: output.path, baseSha, remove: true });
        }
      }
      if (page && (text !== undefined || fields)) {
        await onApply(page, { text, fields, uploads });
        applied.push(page);
      } else if (!page && script.type === 'content') {
        // Each page gets its own answer.
        for (const { path, output } of good) {
          if (path && output.kind === 'fields') {
            await onApply(path, { fields: output.fields, uploads: [] });
            applied.push(path);
          }
        }
      }
      const failed = outputs.filter((o) => o.code !== 0).map((o) => ({ path: o.path, why: `exit code ${o.code}` }));
      good.forEach((o) => o.output.kind === 'unsupported' && failed.push({ path: o.path, why: `asks for “${o.output.action}”, which only works in VS Code` }));
      setStep({
        at: 'done', job,
        result: {
          lost,
          text: good.flatMap((o) => (o.output.kind === 'text' && o.output.text ? [o.output.text] : [])).join('\n'),
          opens: good.flatMap((o) => (o.output.kind === 'open' ? [o.output] : [])),
          files, disk, others, drafts, applied, failed,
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
    if (run.field && step.at === 'done' && step.result.applied.length > 0 && !step.result.text && [step.result.disk, step.result.files, step.result.others, step.result.failed, step.result.opens, step.result.drafts].every((l) => l.length === 0)) {
      ref.current?.close();
    }
    if (run.quiet && step.at === 'done' && !step.result.text && [step.result.files, step.result.others, step.result.failed, step.result.opens, step.result.drafts].every((l) => l.length === 0)) {
      ref.current?.close();
    }
  }, [step, run.field, run.quiet]);

  const writing = useRef(false);
  const save = async (files: FileChange[]) => {
    writing.current = true;
    setSaving(true);
    setError('');
    try {
      await saveAll(site, files, `Run “${script.title}”`, onSaved);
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
            <p>{workspace.state === 'busy' ? 'Getting your site ready. The script runs as soon as that is done.' : site.local ? 'This needs your site to be ready first.' : 'Scripts run in a copy of your site, which is not running yet.'}</p>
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
            {site.local && progress && <div className="row end">{stopping && targets.length > 1 && <span className="hint grow">It stops after this one.</span>}<button className="button" onClick={() => {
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
        {step.at === 'done' && <Done site={site} job={step.job} result={step.result} what={what} saving={saving} error={error} onUndo={(paths) => void workspace.undo(step.job.id, paths).then(() => (site.local ? onDisk(paths) : undefined)).then(close, (e: Error) => setError(e.message))} onSave={(files) => void save(files)} onClose={close} />}
      </div>
    </dialog>
  );
}

const some = (list: string[], max = 10) => `${list.slice(0, max).join(', ')}${list.length > max ? ` and ${list.length - max} more` : ''}`;

function Done({ site, job, result: r, what, saving, error, onUndo, onSave, onClose }: { site: Site; job: JobResult; result: Result; what: string; saving: boolean; error: string; onUndo: (paths: string[]) => void; onSave: (files: FileChange[]) => void; onClose: () => void }) {
  const tooMany = !site.local && r.files.length > 50;
  const quiet = !r.text && r.opens.length === 0 && r.files.length === 0 && r.disk.length === 0 && r.others.length === 0 && r.drafts.length === 0 && r.applied.length === 0 && r.failed.length === 0;
  const listed = r.disk.map((path) => ({ path, gone: job.changed.some((c) => c.path === path && c.base64 === null) }));
  return (
    <>
      {r.stopped && <p>Stopped. It did not get to every one of the {what}.</p>}
      {r.applied.length === 1 && <p>The page is updated. Look it over, then save{site.local ? '' : ' or publish'} it.</p>}
      {r.applied.length > 1 && <p>{r.applied.length} pages are filled in, but not saved yet. Look them over, then save them with the button at the top.</p>}
      {r.text && <pre className="result">{r.text}</pre>}
      {r.opens.map((o, i) => (o.url ? <p key={i}><a href={o.url} target="_blank" rel="noreferrer">Open {o.url}</a></p> : <p key={i}>The script wants to open {o.path}.</p>))}
      {r.lost && <p className="notice">The script also wants to copy the title, alt text and caption of an image. That is not possible here yet, so they are not copied.</p>}
      {quiet && <p>Done. Nothing changed.</p>}
      {r.disk.length > 0 && (
        <>
          <p>Done. The script changed {r.disk.length === 1 ? 'a file' : `${r.disk.length} files`} in your folder:</p>
          <ul className="changed">{listed.slice(0, 50).map((f) => <li key={f.path}>{f.gone ? 'Deleted' : 'Written'} <code>{f.path}</code></li>)}{listed.length > 50 && <li>and {listed.length - 50} more</li>}</ul>
        </>
      )}
      {r.files.length > 0 && (
        <>
          <p>{site.local ? 'The script asks to delete:' : `The script changed ${r.files.length === 1 ? 'a file that is' : `${r.files.length} files that are`} not on GitHub yet:`}</p>
          <ul className="changed">{r.files.map((f) => <li key={f.path}>{f.remove ? 'Delete' : f.baseSha ? 'Change' : 'Add'} <code>{f.path}</code></li>)}</ul>
          {tooMany && <p className="notice bad">That is more than the 50 files that fit in one save. Run this script in VS Code instead.</p>}
        </>
      )}
      {r.failed.length > 0 && <div className="notice bad"><p>It did not work for {r.failed.length} {what}:</p><ul>{r.failed.slice(0, 20).map((f) => <li key={f.path}>{f.path} ({f.why})</li>)}</ul>{job.stderr && <pre className="result">{job.stderr}</pre>}</div>}
      {r.drafts.length > 0 && <p>Pages you were editing are updated too, and still unsaved: {r.drafts.join(', ')}.</p>}
      {r.others.length > 0 && <p className="hint">Changed in the copy, but not something that is saved from here: {some(r.others)}.</p>}
      {error && <p className="notice bad" role="alert">{error}</p>}
      <div className="row end">
        {(r.disk.length > 0 || (r.files.length > 0 && !site.local)) && <button className="button" disabled={saving} onClick={() => onUndo(site.local ? r.disk : r.files.map((f) => f.path))}>Undo</button>}
        {r.files.length > 0 && site.canPush && !tooMany && <button className="button primary" disabled={saving} onClick={() => onSave(r.files)}>{saving ? 'Saving…' : site.local ? 'Delete' : `Commit to ${site.branch}`}</button>}
        {(r.files.length === 0 || site.local) && <button className={`button ${r.files.length === 0 ? 'primary' : ''}`} onClick={onClose}>{r.disk.length > 0 ? 'Keep' : 'Close'}</button>}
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
