import { useEffect, useRef, useState } from 'react';
import { expandFields } from '../core/config';
import { newFields, newFile, newPath, readPlaceholder, scriptsNeeded, typesFor } from '../core/create';
import { parseFile } from '../core/frontmatter';
import { join } from '../core/paths';
import type { Site } from '../core/types';
import { getPage } from './api';
import type { Workspace } from './workspace';

interface Props {
  site: Site;
  /** Every page there is, including new ones that are not saved yet. */
  paths: string[];
  folder: string;
  onClose: () => void;
  onCreate: (path: string, text: string, made?: string[]) => void;
  workspace: Workspace;
}

export function NewPage({ site, paths, folder: wanted, workspace, onClose, onCreate }: Props) {
  const { config } = site;
  const folders = config.folders.filter((f) => !f.disableCreation && !f.path.includes('*'));
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  const [folderIndex, setFolderIndex] = useState(() => Math.max(0, folders.findIndex((f) => `${f.title}${f.locale ? ` (${f.locale})` : ''}` === wanted)));
  const [typeName, setTypeName] = useState('');
  const [error, setError] = useState('');
  /** The placeholder whose script runs now, and the one that did not work. */
  const [running, setRunning] = useState('');
  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  const closed = useRef(false);
  const job = useRef('');
  const { cancel } = workspace;
  const stop = useRef(cancel);
  stop.current = cancel;
  useEffect(() => {
    closed.current = false;
    ref.current?.showModal();
    return () => {
      closed.current = true;
      if (job.current) {
        void stop.current(job.current, true).catch(() => {});
      }
    };
  }, []);

  const folder = folders[folderIndex];
  const types = folder ? typesFor(folder, config) : [];
  const type = types.find((t) => t.name === typeName) ?? types[0];
  let path = '';
  let problem = '';
  if (folder && type && title.trim()) {
    try {
      path = newPath(title.trim(), folder, type, config, paths);
      problem = paths.includes(path) ? 'There already is a page with this name.' : '';
    } catch (e) {
      problem = (e as Error).message;
    }
  }

  const needed = type ? scriptsNeeded(expandFields(type.fields, config), config) : [];
  const mayRun = !!site.local?.trusted && workspace.available;
  const create = async (without = false) => {
    if (running) {
      return;
    }
    setFailed(null);
    setError('');
    try {
      const printed: Record<string, unknown> = {};
      const made: string[] = [];
      for (const { id, script } of mayRun && !without ? needed : []) {
        setRunning(id);
        try {
          const done = await workspace.run({ ...script!, title: id, type: 'content' }, [{ path, text: title.trim() }], [], (id) => (job.current = id));
          job.current = '';
          made.push(...done.changed.map((c) => c.path), ...done.skipped);
          if (done.code !== 0 || done.timedOut) {
            throw new Error(done.timedOut ? 'It took longer than five minutes.' : done.stderr.trim().split('\n').filter(Boolean).slice(-6).join('\n') || `It stopped with an error (exit code ${done.code}).`);
          }
          printed[id] = readPlaceholder(done.stdout);
        } catch (e) {
          job.current = '';
          if (!closed.current) {
            setFailed({ id, why: (e as Error).message });
          }
          return;
        } finally {
          setRunning('');
        }
        if (closed.current) {
          return;
        }
      }
      const template = type.template ? parseFile((await getPage(site, join(config.root, type.template.replace('[[workspace]]', '')) ?? '')).text) : null;
      const fields = newFields(title.trim(), { ...type, fields: expandFields(type.fields, config) }, path, config, template?.data, printed);
      onCreate(path, newFile(fields, template?.body.trimStart() ?? '', config), made);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <dialog ref={ref} onClose={onClose} aria-label="New page">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h2>New page</h2>
        {!folder ? (
          <p>This site has no folder where new pages may be made. That is set in frontmatter.json.</p>
        ) : (
          <>
            <label className="field">Title<input value={title} disabled={!!running} onChange={(e) => (setTitle(e.target.value), setFailed(null))} autoFocus /></label>
            {folders.length > 1 && (
              <label className="field">Folder<select value={folderIndex} onChange={(e) => setFolderIndex(Number(e.target.value))}>{folders.map((f, i) => <option key={f.path + f.locale} value={i}>{f.title}{f.locale ? ` (${f.locale})` : ''}</option>)}</select></label>
            )}
            {types.length > 1 && (
              <label className="field">Type<select value={type.name} onChange={(e) => setTypeName(e.target.value)}>{types.map((t) => <option key={t.name}>{t.name}</option>)}</select></label>
            )}
            {(problem || error) ? <p className="hint bad" role="alert">{problem || error}</p> : path && <p className="page-path">{path}</p>}
            {needed.length > 0 && !mayRun && <p className="hint">{needed.map((p) => `{{${p.id}}}`).join(', ')} {needed.length === 1 ? 'needs a script' : 'need scripts'} of the site, so what {needed.length === 1 ? 'it fills' : 'they fill'} in starts empty. {site.local ? 'Trust this folder to let that run.' : 'That works in the desktop app.'}</p>}
            {running && <p role="status">Running the site’s script for “{running}”…</p>}
            {failed && <div className="notice bad" role="alert"><p>The script for “{failed.id}” did not work, so the page is not made yet.</p><pre className="result">{failed.why}</pre></div>}
          </>
        )}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          {failed && <button type="button" className="button" disabled={!path || !!problem} onClick={() => void create(true)}>Create without it</button>}
          {folder && <button className="button primary" disabled={!path || !!problem || !!running}>{failed ? 'Try again' : 'Create'}</button>}
        </div>
      </form>
    </dialog>
  );
}
