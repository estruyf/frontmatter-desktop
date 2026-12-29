import { Plus } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { stripWorkspace } from '../core/config';
import { slugify } from '../core/create';
import { addTo, setAt } from '../core/jsonc';
import { dirname, isInside, isScriptPath, join, relative, SCRIPT_TYPES } from '../core/paths';
import { CARD } from '../core/cards';
import { originOf, ownScripts, SCRIPTS } from '../core/settings';
import { scriptStarter } from '../core/starter';
import type { Site } from '../core/types';
import { type ApiError, getScript, saveScript } from './api';
import { Extras, ItemButtons, Select, Switch, Text } from './Form';
import type { ScriptEdit } from './SettingsView';
import type { PanelProps } from './TypesEditor';

const KNOWN = ['id', 'title', 'script', 'command', 'nodeBin', 'type', 'bulk', 'contentTypes', 'hidden'];
const RUNS_ON = [['content', 'Pages'], ['mediaFile', 'Images and other media'], ['mediaFolder', 'Folders with images']] as Array<[string, string]>;
const BUTTONS = `frontMatter.${CARD.scripts}`;
type Kind = 'content' | 'mediaFile' | 'mediaFolder';

/** The site's own scripts: what they are called, where they show up, and what they do. They can
 *  be in any of the settings files, and stay in the one they are in. */
export function ScriptsEditor(props: PanelProps) {
  const { site, info, sources, file, elsewhere, disabled, onEdit, scripts, onScript } = props;
  const all = sources.flatMap((s) => ownScripts(s.raw).map((raw, index) => ({ from: s.path, raw, index })));
  const [selected, setSelected] = useState(0);
  const now = all[Math.min(selected, all.length - 1)];
  // A new one goes where the others are.
  const home = sources.find((s) => ownScripts(s.raw).length > 0)?.path ?? file;
  const add = () => {
    const last = all.findLastIndex((s) => s.from === home);
    onEdit((t) => addTo(t, [SCRIPTS], { title: '', script: '', command: 'node' }), home);
    setSelected(last + 1);
  };
  const types = [...new Set([...site.config.contentTypes, ...elsewhere.types].map((t) => t.name))];
  return (
    <div className="data">
      <div>
        <ul className="entries" aria-label="Scripts">
          {all.map((s, i) => <li key={`${s.from} ${s.index}`}><button aria-pressed={s === now} onClick={() => setSelected(i)}>{String(s.raw.title || s.raw.script || 'New script')}</button></li>)}
        </ul>
        <button className="button" disabled={disabled} onClick={add}><Plus size={14} /> Add</button>
      </div>
      {now ? (
        <ScriptForm
          key={`${now.from} ${now.index}`} site={site} root={dirname(info.path)} raw={now.raw} path={[SCRIPTS, now.index]} from={now.from} types={types} files={info.scripts} disabled={disabled} many={sources.length > 1} edits={scripts} onScript={onScript}
          onEdit={(change) => onEdit(change, now.from)}
          onRenamed={(title) => {
            // Its button on the cards goes by the title when it has no id.
            const cards = originOf(sources, BUTTONS);
            const at = now.raw.id || !Array.isArray(cards?.raw[BUTTONS]) ? -1 : (cards.raw[BUTTONS] as unknown[]).indexOf(now.raw.title);
            if (at >= 0) {
              onEdit((t) => setAt(t, [BUTTONS, at], title), cards!.path);
            }
          }}
          onDelete={() => (onEdit((t) => setAt(t, [SCRIPTS, now.index], undefined), now.from), setSelected(Math.max(0, selected - 1)))}
        />
      ) : (
        <div className="sheet entry stack">
          <h2>Let a script do the work</h2>
          <p>A script is a small program that does something with a page or an image: make a social image, resize a photo, fill in a field. You add it here once, and then run it from the page, or for everything you select.</p>
          <div><button className="button primary" disabled={disabled} onClick={add}><Plus size={14} /> Add a script</button></div>
        </div>
      )}
    </div>
  );
}

interface FormProps {
  site: Site;
  root: string;
  raw: Record<string, unknown>;
  path: Array<string | number>;
  from: string;
  types: string[];
  files: string[];
  disabled: boolean;
  many: boolean;
  edits: PanelProps['scripts'];
  onScript: PanelProps['onScript'];
  onEdit: (change: (text: string) => string) => void;
  onRenamed: (title: string) => void;
  onDelete: () => void;
}

function ScriptForm({ site, root, raw, path, from, types, files, disabled, many, edits, onScript, onEdit, onRenamed, onDelete }: FormProps) {
  const set = (key: string, value: unknown) => onEdit((t) => setAt(t, [...path, key], value));
  const kind = (['mediaFile', 'mediaFolder'].includes(String(raw.type)) ? raw.type : 'content') as Kind;
  const chosen = Array.isArray(raw.contentTypes) ? (raw.contentTypes as string[]) : [];
  const command = String(raw.command || raw.nodeBin || '');
  const script = String(raw.script ?? '');
  const inSite = join(root, stripWorkspace(script).replace(/^\.?\/+/, '')) ?? '';
  const ownPath = /[\\/]/.test(command);
  const suggested = `./scripts/${slugify(String(raw.title ?? '')) || 'my-script'}.mjs`;
  return (
    <section className="sheet entry stack" aria-label={String(raw.title || 'New script')}>
      <div className="row"><h2 className="grow">{String(raw.title || 'New script')}</h2><ItemButtons name="script" index={0} count={1} disabled={disabled} onDelete={onDelete} /></div>
      <div className="pair">
        <Text label="Name" value={raw.title} placeholder="Resize photo" disabled={disabled} hint="On the button that runs it." onChange={(v) => (onRenamed(v), set('title', v))} />
        <Select label="Works on" value={kind} disabled={disabled} options={RUNS_ON} hint={{ content: 'In the menu “Scripts” of a page, and for the pages you select.', mediaFile: 'At an image, and for the images you select.', mediaFolder: 'Above a folder under Media.' }[kind]} onChange={(v) => set('type', v === 'content' ? undefined : v)} />
      </div>
      <Text label="File" code pick={{ kind: 'file', extensions: SCRIPT_TYPES, write: (p) => `./${p}` }} value={script} placeholder={suggested} disabled={disabled} options={files.filter((f) => isInside(root, f)).map((f) => `./${root ? relative(root, f) : f}`)} hint="The program itself, from the folder of the site." onChange={(v) => set('script', v)} />
      <ScriptCode site={site} path={inSite} suggested={join(root, suggested.slice(2)) ?? ''} starter={scriptStarter(kind)} disabled={disabled} edit={edits[inSite]} onEdit={(e) => onScript(inSite, e)} onCreated={() => !script && set('script', suggested)} />
      <Text
        label="Run it with"
        code
        value={command}
        placeholder="node"
        options={['node', 'bash', 'python3', 'powershell']}
        disabled={disabled}
        hint={ownPath ? <>This is a place on one computer. When it is not there, “{command.split(/[\\/]/).pop()}” of the computer itself is used. <button type="button" className="link" disabled={disabled} onClick={() => set(raw.command ? 'command' : 'nodeBin', command.split(/[\\/]/).pop())}>Always use that</button></> : 'node for .js and .mjs, python3 for .py, bash for .sh.'}
        onChange={(v) => set(raw.nodeBin && !raw.command ? 'nodeBin' : 'command', v || undefined)}
      />
      {kind === 'content' && (
        <>
          {types.length > 1 && (
            <div className="field" role="group" aria-label="For which pages">
              <span className="label">For which pages</span>
              <div className="checks">
                {types.map((n) => (
                  <label key={n}>
                    <input type="checkbox" disabled={disabled} checked={chosen.includes(n)} onChange={(e) => {
                      const next = e.target.checked ? [...chosen, n] : chosen.filter((x) => x !== n);
                      set('contentTypes', next.length > 0 ? next : undefined);
                    }} />
                    {n}
                  </label>
                ))}
              </div>
              <p className="hint">{chosen.length === 0 ? 'Without a choice, for all of them.' : 'Only offered at pages with this page type.'}</p>
            </div>
          )}
          <Switch label="Runs on all pages at once" hint="Then it is not in the menu of a page, but under Site, and for the pages you select." checked={!!raw.bulk} disabled={disabled} onChange={(on) => set('bulk', on || undefined)} />
        </>
      )}
      <Switch label="Hide it" hint="Keep it here, but don’t offer it anywhere." checked={!!raw.hidden} disabled={disabled} onChange={(on) => set('hidden', on || undefined)} />
      {many && <p className="hint">This script is in <span className="page-path">{from}</span></p>}
      <Extras value={raw} known={KNOWN} />
    </section>
  );
}

/** The text of the script, which is a file of its own and so saved on its own. */
export function ScriptCode({ site, path, suggested, starter, before, tools, disabled, edit, onEdit, onCreated }: {
  site: Site; path: string; suggested: string; disabled: boolean; edit?: ScriptEdit; onEdit: (edit: ScriptEdit | null) => void; onCreated?: () => void;
  /** What a new one begins with, and what to choose before that. */
  starter: string;
  before?: ReactNode;
  /** Under the code: gets the text, and how to change it. */
  tools?: (text: string, change: (text: string) => void) => ReactNode;
}) {
  const at = path || suggested;
  const valid = isScriptPath(at);
  const [file, setFile] = useState<{ sha: string | null; text: string } | null>(null);
  const text = edit?.text ?? file?.text ?? '';
  const typed = useRef('');
  typed.current = text;
  const [open, setOpen] = useState(!!edit);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const { owner, repo, branch } = site;
  useEffect(() => {
    setFile(null);
    setError('');
    if (!valid || !path) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => void getScript({ owner, repo, branch }, path).then((f) => current && setFile(f), (e: ApiError) => current && (e.status === 404 ? setFile({ sha: null, text: '' }) : setError(e.message))), 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [owner, repo, branch, path, valid]);
  const save = async (next: string, sha: string | null) => {
    setError('');
    try {
      const saved = await saveScript({ owner, repo, branch }, at, sha, next);
      setFile({ sha: saved.sha, text: next });
      // What was typed while it saved is a change to the version that is there now.
      onEdit(edit && typed.current !== next ? { sha: saved.sha, text: typed.current } : null);
      setStatus('Saved the script.');
      onCreated?.();
      setOpen(true);
    } catch (e) {
      setError((e as ApiError).status === 409 ? 'This file was changed or made by something else in the meantime. Open these settings again to see it.' : (e as Error).message);
    }
  };
  const write = (next: string) => {
    onEdit(next === file?.text ? null : { sha: edit?.sha ?? file!.sha, text: next });
    setStatus('');
  };
  if (path && !valid) {
    return <p className="hint bad">This is not a script in the folder of the site.</p>;
  }
  if (!path || file?.sha === null) {
    return (
      <div className="notice">
        {path ? <>There is no file <span className="page-path">{path}</span> yet.</> : 'No script yet? Start with an example that you can change.'}
        {before}
        <div className="row"><button type="button" className="button" disabled={disabled || !/\.m?js$/.test(at)} onClick={() => void save(starter, null)}><Plus size={14} /> Make {at.split('/').pop()}</button></div>
        {error && <p className="hint bad" role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <details className="script-code" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Show the code</summary>
      <textarea className="code" aria-label="Code" rows={16} spellCheck={false} disabled={disabled || !file} value={text} onChange={(e) => write(e.target.value)} />
      {file && tools?.(text, write)}
      <div className="row">
        <button type="button" className="button" disabled={disabled || !file || text === file.text} onClick={() => void save(text, edit?.sha ?? file!.sha)}>Save the script</button>
        <span className="hint" role="status">{status || (file && text !== file.text ? 'Not saved yet. This is its own file, so it has its own button.' : '')}</span>
      </div>
      {error && <p className="hint bad" role="alert">{error}</p>}
    </details>
  );
}
