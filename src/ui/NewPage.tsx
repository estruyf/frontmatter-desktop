import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { expandFields, folderFor } from '../core/config';
import { fieldsFromTemplate, foldersInside, newFields, newFile, newPath, readPlaceholder, scriptsInTemplate, scriptsNeeded, typesFor } from '../core/create';
import { parseFile } from '../core/frontmatter';
import { dirname, extname, join } from '../core/paths';
import type { Script, Site } from '../core/types';
import { getPage, saveFiles } from './api';
import { summarise } from './ContentList';
import { Switch } from './Form';
import { templateName } from './TemplateDialog';
import type { Workspace } from './workspace';

interface Props {
  site: Site;
  /** Every page there is, including new ones that are not saved yet. */
  paths: string[];
  folder: string;
  /** The code of the language of the list, when it shows only that. */
  language: string;
  onClose: () => void;
  /** `after`: the script that its page type runs for a new page. */
  onCreate: (path: string, text: string, made?: string[], after?: Script) => void;
  /** A template was deleted. */
  onTemplates: () => Promise<void>;
  workspace: Workspace;
}

export function NewPage({ site, paths, folder: wanted, language: spoken, workspace, onClose, onCreate, onTemplates }: Props) {
  const { config } = site;
  const all = config.folders.filter((f) => !f.disableCreation && !f.path.includes('*'));
  // A folder has a place for each language, which is a choice of its own. The main one is first.
  const folders = all.filter((f) => !f.translation);
  const [language, setLanguage] = useState(spoken);
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  const [folderIndex, setFolderIndex] = useState(() => Math.max(0, folders.findIndex((f) => f.title === wanted)));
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

  const languages = all.filter((f) => f.source !== undefined && f.source === folders[folderIndex]?.source).sort((a, b) => Number(!!a.translation) - Number(!!b.translation));
  const folder = languages.find((f) => f.language === language) ?? folders[folderIndex];
  const types = folder ? typesFor(folder, config, true) : [];
  /** The template someone chose. Null: the usual one of the site. */
  const [picked, setFrom] = useState<string | null>(null);
  const usual = site.templates.find((t) => templateName(t) === config.defaultTemplate) ?? '';
  const asked = picked ?? usual;
  /** The template, once it is read. */
  const [read, setRead] = useState<{ path: string; sha: string; text: string } | null>(null);
  useEffect(() => {
    if (!asked) {
      return;
    }
    let current = true;
    setError('');
    getPage(site, asked).then((p) => current && setRead({ path: asked, sha: p.sha, text: p.text }), (e: Error) => current && (setFrom(''), setError(e.message)));
    return () => {
      current = false;
    };
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const template = asked && read?.path === asked ? parseFile(read.text) : null;
  // What a template says about itself goes before the choice.
  const its = template && config.contentTypes.find((t) => t.name === (template.data.fmContentType || template.data.type));
  // The usual one is not for a folder that has other kinds of pages.
  const unfit = picked === null && !!its && !types.some((t) => t.name === its.name);
  const [from, start, fixed] = unfit ? ['', null, null] : [asked, template, its];
  const type = fixed || (types.find((t) => t.name === typeName) ?? types[0]);
  /** Inside the folder of another page. */
  const [inside, setInside] = useState('');
  const [bundle, setBundle] = useState(true);
  const mayInside = !!type && !!(type.isSubContent || type.allowAsSubContent);
  const places = mayInside && folder ? foldersInside(folder, paths) : [];
  const place = places.includes(inside) ? inside : type?.isSubContent ? places[0] ?? '' : '';
  let path = '';
  let problem = '';
  if (folder && type && title.trim()) {
    try {
      path = newPath(title.trim(), place ? { ...folder, path: place } : folder, { ...type, ...(place && { pageBundle: type.pageBundle && bundle }), ...(from && { fileType: extname(from) }) }, config, paths);
      problem = paths.includes(path) ? 'There already is a page with this name.'
        : place && !folderFor(path, config) ? `“${folder.title}” is set to leave out the pages in the folders below it, so this page would not be shown.` : '';
    } catch (e) {
      problem = (e as Error).message;
    }
  }

  if (type?.isSubContent && places.length === 0) {
    problem = `A page of the type “${type.name}” goes in the folder of another page, and “${folder?.title}” has no such folder yet.`;
  }
  const needed = start ? scriptsInTemplate(start.data, config) : type ? scriptsNeeded(expandFields(type.fields, config), config) : [];
  const after = type?.postScript ? config.postScripts.find((s) => s.id === type.postScript) : undefined;
  const mayRun = !!site.local.trusted && workspace.available;
  const runsAfter = workspace.available && (site.local.trusted);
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
      if (start) {
        const fields = fieldsFromTemplate(title.trim(), start.data, { ...type, fields: expandFields(type.fields, config) }, path, config, printed);
        onCreate(path, newFile(fields, start.body.trimStart(), config), made, runsAfter ? after : undefined);
        return;
      }
      const template = type.template ? parseFile((await getPage(site, join(config.root, type.template.replace('[[workspace]]', '')) ?? '')).text) : null;
      const fields = newFields(title.trim(), { ...type, fields: expandFields(type.fields, config) }, path, config, template?.data, printed);
      onCreate(path, newFile(fields, template?.body.trimStart() ?? '', config), made, runsAfter ? after : undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** A page in a folder goes by its title, which says more than the name of the folder. */
  const placeTitle = (p: string) => {
    const page = site.pages.find((x) => dirname(x.path) === p && /(^|\/)_?index\.[^/]+$/i.test(x.path));
    const own = p.slice(folder!.path ? folder!.path.length + 1 : 0);
    return page ? `${summarise(page, site).title} (${own})` : own;
  };
  const removeTemplate = async () => {
    if (!read || !confirm(`Delete the template “${templateName(from)}”? The pages that were made with it stay as they are.`)) {
      return;
    }
    try {
      await saveFiles(site, [{ path: from, baseSha: read.sha, remove: true }]);
      setFrom('');
      await onTemplates();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  /** A few are easier to choose from when they are all in view. */
  const choice = (label: string, names: string[], at: number, choose: (i: number) => void) => names.length > 1 && (names.length > 6 ? (
    <label className="field">{label}<select value={at} onChange={(e) => choose(Number(e.target.value))}>{names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></label>
  ) : (
    <fieldset className="picks">
      <legend>{label}</legend>
      {names.map((n, i) => <label key={i}><input type="radio" name={label} checked={i === at} disabled={!!running} onChange={() => choose(i)} />{n}</label>)}
    </fieldset>
  ));

  return (
    <dialog ref={ref} className="new-page" onClose={onClose} aria-label="New page">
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
            <label className="field first">What is it called?<input value={title} disabled={!!running} onChange={(e) => (setTitle(e.target.value), setFailed(null))} autoFocus /></label>
            {choice('Where does it go?', folders.map((f) => f.title), folderIndex, setFolderIndex)}
            {choice('In which language?', languages.map((f) => f.locale!), languages.indexOf(folder), (i) => setLanguage(languages[i].language!))}
            {(!fixed || picked === null) && choice('What kind of page is it?', types.map((t) => t.name), types.findIndex((t) => t.name === type.name), (i) => {
              setTypeName(types[i].name);
              // Nobody chose the usual template, so the kind of page goes first.
              if (fixed && fixed.name !== types[i].name) {
                setFrom('');
              }
            })}
            {places.length > 0 && (
              <label className="field">Inside which page?
                <select value={place} disabled={!!running} onChange={(e) => setInside(e.target.value)}>
                  {!type.isSubContent && <option value="">None: directly in {folder.title}</option>}
                  {places.map((p) => <option key={p} value={p}>{placeTitle(p)}</option>)}
                </select>
              </label>
            )}
            {place && type.pageBundle && <Switch label="In a folder of its own" hint="So images can be next to it." checked={bundle} disabled={!!running} onChange={setBundle} />}
            {site.templates.length > 0 && (
              <div className="field">
                <label htmlFor="new-page-start">Start with</label>
                <div className="row">
                  <select id="new-page-start" className="grow" value={from} disabled={!!running} onChange={(e) => (setFrom(e.target.value), setFailed(null))}>
                    <option value="">An empty page</option>
                    {site.templates.map((t) => <option key={t} value={t}>{templateName(t)}</option>)}
                  </select>
                  {start && site.canPush && <button type="button" className="ghost" disabled={!!running} title="Delete this template" aria-label={`Delete the template ${templateName(from)}`} onClick={() => void removeTemplate()}><Trash2 size={16} /></button>}
                </div>
                {start && <p className="hint">A copy of this template{fixed ? `, of the type “${fixed.name}”` : ''}, with its own title, address and dates. What it leaves empty starts as in any new page.</p>}
              </div>
            )}
            {(problem || error) ? <p className="hint bad" role="alert">{problem || error}</p> : <p className="hint">{path ? <>The file will be <code>{path}</code></> : 'You can change the title later.'}</p>}
            {needed.length > 0 && !mayRun && <p className="hint">{needed.map((p) => `{{${p.id}}}`).join(', ')} {needed.length === 1 ? 'needs a script' : 'need scripts'} of the site, so what {needed.length === 1 ? 'it fills' : 'they fill'} in starts empty. {'Trust this folder to let that run.'}</p>}
            {after && <p className="hint">{runsAfter ? `Then “${after.title}” runs for it.` : `“${after.title}” would run for it, but this folder is not trusted yet.`}</p>}
            {running && <p role="status">Running the site’s script for “{running}”…</p>}
            {failed && <div className="notice bad" role="alert"><p>The script for “{failed.id}” did not work, so the page is not made yet.</p><pre className="result">{failed.why}</pre></div>}
          </>
        )}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          {failed && <button type="button" className="button" disabled={!path || !!problem} onClick={() => void create(true)}>Create without it</button>}
          {folder && <button className="button primary" disabled={!path || !!problem || !!running || (!!from && !start)}>{failed ? 'Try again' : 'Start writing'}</button>}
        </div>
      </form>
    </dialog>
  );
}
