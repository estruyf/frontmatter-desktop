import { useEffect, useRef, useState } from 'react';
import { isMedia, isVideo, isWritablePath, basename } from '../core/paths';
import { type Question, readOutput, type ScriptOutput } from '../core/scripts';
import type { FileChange, FrontMatterData, Site } from '../core/types';
import { saveFiles } from './api';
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
  onClose: () => void;
}

type Step =
  | { at: 'start' }
  | { at: 'running' }
  | { at: 'questions'; questions: Question[]; answers: string[] }
  | { at: 'done'; job: JobResult; output: ScriptOutput; files: FileChange[]; others: string[]; drafts: string[]; applied: boolean }
  | { at: 'failed'; message: string; detail?: string };

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Run a script and deal with what it did: show its answer, put its changes in the open
 *  page, and offer to save the other files it made. */
export function ScriptRun({ run, site, workspace, edited, onApply, onSaved, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>({ at: workspace.ready ? 'running' : 'start' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { script, targets } = run;
  const page = script.type === 'content' && targets.length === 1 ? targets[0].path : null;
  const began = useRef(false);

  const execute = async (answers: string[]) => {
    setStep({ at: 'running' });
    try {
      const job = await workspace.run(script, targets, answers);
      if (job.timedOut) {
        return setStep({ at: 'failed', message: 'The script took longer than five minutes and was stopped.', detail: job.stderr });
      }
      if (job.code !== 0) {
        return setStep({ at: 'failed', message: `The script stopped with an error (exit code ${job.code}).`, detail: job.stderr || job.stdout });
      }
      const output = readOutput(job.stdout, job.folder);
      if (output.kind === 'questions') {
        return setStep({ at: 'questions', questions: output.questions, answers });
      }
      if (output.kind === 'unsupported') {
        return setStep({ at: 'failed', message: `This script asks for “${output.action}”, which only works in VS Code.` });
      }

      const files: FileChange[] = [];
      const others: string[] = [...job.skipped];
      const uploads: Upload[] = [];
      const drafts: string[] = [];
      let text: string | undefined;
      const fields = output.kind === 'fields' ? output.fields : undefined;
      for (const c of job.changed) {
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
      if (output.kind === 'delete') {
        const baseSha = shaOf(site, output.path);
        if (baseSha && !files.some((f) => f.path === output.path)) {
          files.push({ path: output.path, baseSha, remove: true });
        }
      }
      const applied = !!page && (text !== undefined || !!fields);
      if (applied) {
        await onApply(page, { text, fields, uploads });
      }
      setStep({ at: 'done', job, output, files, others, drafts, applied });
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

  const save = async (files: FileChange[]) => {
    setSaving(true);
    setError('');
    try {
      const result = await saveFiles(site, files, `Run “${script.title}”`);
      onSaved(files, result.shas);
      ref.current?.close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  const close = () => ref.current?.close();
  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => step.at === 'running' && e.preventDefault()} aria-label={script.title}>
      <div className="stack">
        <h2>{script.title}</h2>
        {step.at === 'start' && (
          <>
            <p>{workspace.state === 'busy' ? 'Getting your site ready. The script runs as soon as that is done.' : 'Scripts run in a copy of your site, which is not running yet.'}</p>
            {(workspace.error || workspace.status?.phase === 'failed') && <p className="notice bad" role="alert">{workspace.error || workspace.status?.error}</p>}
            {workspace.state === 'busy' && <p className="page-path">{workspace.lines.at(-1)?.text.slice(0, 160)}</p>}
            <div className="row end">
              <button className="button" onClick={close}>Cancel</button>
              {workspace.state !== 'busy' && <button className="button primary" onClick={() => void workspace.open()}>Start the site and run it</button>}
            </div>
          </>
        )}
        {step.at === 'running' && <p role="status">{targets.length > 1 ? `Running for ${targets.length} pages…` : 'Running…'}</p>}
        {step.at === 'questions' && <Questions questions={step.questions} onCancel={close} onAnswer={(given) => void execute([...step.answers, ...given])} />}
        {step.at === 'failed' && (
          <>
            <p className="notice bad" role="alert">{step.message}</p>
            {step.detail && <pre className="result">{step.detail}</pre>}
            <div className="row end"><button className="button" onClick={close}>Close</button></div>
          </>
        )}
        {step.at === 'done' && (
          <>
            {step.applied && <p>The page is updated. Look it over, then save or publish it.</p>}
            {step.output.kind === 'text' && step.output.text && <pre className="result">{step.output.text}</pre>}
            {step.output.kind === 'open' && (step.output.url ? <p><a href={step.output.url} target="_blank" rel="noreferrer">Open {step.output.url}</a></p> : <p>The script wants to open {step.output.path}.</p>)}
            {!step.applied && step.files.length === 0 && step.others.length === 0 && step.drafts.length === 0 && !(step.output.kind === 'text' && step.output.text) && step.output.kind !== 'open' && <p>Done. Nothing changed.</p>}
            {step.files.length > 0 && (
              <>
                <p>The script changed {step.files.length === 1 ? 'a file' : `${step.files.length} files`} that {step.files.length === 1 ? 'is' : 'are'} not on GitHub yet:</p>
                <ul className="changed">{step.files.map((f) => <li key={f.path}>{f.remove ? 'Delete' : f.baseSha ? 'Change' : 'Add'} <code>{f.path}</code></li>)}</ul>
                {step.files.length > 50 && <p className="notice bad">That is more than the 50 files that fit in one save. Run this script in VS Code instead.</p>}
              </>
            )}
            {step.drafts.length > 0 && <p>Pages you were editing are updated too, and still unsaved: {step.drafts.join(', ')}.</p>}
            {step.others.length > 0 && <p className="hint">Changed in the copy, but not something that is saved from here: {step.others.slice(0, 10).join(', ')}{step.others.length > 10 && ` and ${step.others.length - 10} more`}.</p>}
            {error && <p className="notice bad" role="alert">{error}</p>}
            <div className="row end">
              {step.files.length > 0 ? (
                <>
                  <button className="button" disabled={saving} onClick={() => void workspace.undo(step.job.id, step.files.map((f) => f.path)).then(close, (e: Error) => setError(e.message))}>Undo</button>
                  {site.canPush && step.files.length <= 50 && <button className="button primary" disabled={saving} onClick={() => void save(step.files)}>{saving ? 'Saving…' : `Commit to ${site.branch}`}</button>}
                </>
              ) : (
                <button className="button primary" onClick={close}>Close</button>
              )}
            </div>
          </>
        )}
      </div>
    </dialog>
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
