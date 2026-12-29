import { Play, RotateCw, Settings, SlidersHorizontal, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PageFile, Site } from '../core/types';
import { workspacePost } from './api';
import type { PendingRun } from './App';
import { summarise } from './ContentList';
import { SiteFrame } from './SiteFrame';
import { store, stored } from './site';
import type { RunSettings, Workspace } from './workspace';

interface Props {
  site: Site;
  pages: PageFile[];
  workspace: Workspace;
  onRun: (run: PendingRun) => void;
}

export function SiteView({ site, pages, workspace, onRun }: Props) {
  const { state, lines, status } = workspace;
  const [editing, setEditing] = useState(false);
  /** What most people never need: scripts, the log and how it is started. */
  const [details, setDetails] = useState(() => stored('site-details', false));
  const log = useRef<HTMLPreElement>(null);
  const count = lines.length;
  useEffect(() => {
    const el = log.current;
    // Follow the log, unless someone scrolled up to read.
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) {
      el.scrollTop = el.scrollHeight;
    }
  }, [count, details]);
  const bulk = site.config.scripts.filter((s) => s.type === 'content' && s.bulk);
  const others = site.config.scripts.filter((s) => !bulk.includes(s));

  return (
    <main className="list wide site-view">
      <div className="list-head">
        <h1>Preview</h1>
        <p className="hint grow">{state === 'running' ? 'Only you can see this. It runs on ' + (site.local ? 'this computer.' : 'a machine of your own.') : ''}</p>
        {(state === 'running' || status?.server.state === 'starting') && <button className="button" onClick={() => void workspace.stop()}><Square size={15} aria-hidden /> Stop</button>}
        <button className="button" aria-expanded={details} onClick={() => (setDetails(!details), store('site-details', !details))}><SlidersHorizontal size={15} aria-hidden /> Details</button>
      </div>
      <div className={details || state === 'failed' ? 'site with-details' : 'site'}>
        <SiteFrame local={!!site.local} workspace={workspace} path="/" />
        {(details || state === 'failed') && (
          <aside className="fields" aria-label="Details">
            <section>
              <h2>Running the site</h2>
              <div className="row wrap">
                {state === 'running' && <button className="button" onClick={() => void workspace.restart()}><RotateCw size={15} aria-hidden /> Restart</button>}
                {!site.local && (state === 'running' || state === 'failed' || workspace.ready) && <button className="button" title="Download the site from GitHub again and start it" onClick={() => void workspace.open()}><Play size={15} aria-hidden /> Get the latest</button>}
                <button className="button" onClick={() => setEditing(true)}><Settings size={15} aria-hidden /> Start settings</button>
              </div>
            </section>
            {site.config.scripts.length > 0 && (
              <section>
                <h2>Scripts</h2>
                {bulk.map((s) => (
                  <button key={s.title} className="button" onClick={() => onRun({ script: s, targets: pages.map((p) => ({ path: p.path, data: summarise(p, site).data })) })}><Play size={14} aria-hidden /> {s.title}</button>
                ))}
                {others.length > 0 && <p className="hint">Also: {others.map((s) => s.title).join(', ')}. You find these at a page or an image.</p>}
              </section>
            )}
            <section>
              <h2>What the site says while it runs</h2>
              {count === 0 ? <p className="hint">Nothing yet.</p> : (
                <pre ref={log} className="log" tabIndex={0} aria-label="Log">{lines.map((l) => <span key={l.n}>{l.text}{'\n'}</span>)}</pre>
              )}
            </section>
          </aside>
        )}
      </div>
      {editing && <SettingsDialog site={site} workspace={workspace} onClose={() => setEditing(false)} />}
    </main>
  );
}

function SettingsDialog({ site, workspace, onClose }: { site: Site; workspace: Workspace; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { settings, status } = workspace;
  const [start, setStart] = useState(settings.start);
  const [prepare, setPrepare] = useState(settings.prepare);
  const [variables, setVariables] = useState('');
  const [replace, setReplace] = useState(!settings.names?.length);
  const [error, setError] = useState('');
  useEffect(() => ref.current?.showModal(), []);

  const save = async () => {
    const next: RunSettings = { ...settings, start: start.trim(), prepare: prepare.trim() };
    if (replace) {
      const values: Record<string, string> = {};
      for (const line of variables.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
        const at = line.indexOf('=');
        if (at < 1) {
          throw new Error(`“${line.slice(0, 40)}” is not in the form NAME=value.`);
        }
        values[line.slice(0, at).replace(/^export\s+/, '').trim()] = line.slice(at + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
      }
      next.names = Object.keys(values);
      next.variables = next.names.length > 0 ? (await workspacePost<{ sealed: string }>(site, 'variables', { values })).sealed : undefined;
    }
    workspace.saveSettings(next);
    ref.current?.close();
  };
  return (
    <dialog ref={ref} onClose={onClose} aria-label="Settings for running the site">
      <form onSubmit={(e) => (e.preventDefault(), void save().catch((x: Error) => setError(x.message)))}>
        <h2>Running this site</h2>
        <label className="field">Start command<input value={start} placeholder={site.config.startCommand || status?.command || 'Found automatically'} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="field">Extra setup, before it starts<textarea value={prepare} placeholder="Only if your site needs it" onChange={(e) => setPrepare(e.target.value)} /></label>
        {replace ? (
          <label className="field">Variables<textarea value={variables} placeholder="API_KEY=…" onChange={(e) => setVariables(e.target.value)} autoComplete="off" spellCheck={false} /></label>
        ) : (
          <div className="field"><span className="label">Variables</span><p>{settings.names!.join(', ')} <button type="button" className="link" onClick={() => setReplace(true)}>Replace all</button></p></div>
        )}
        <p className="hint">One per line, as in a .env file. They are kept encrypted in this browser and only given to your running site and its scripts.</p>
        {error && <p className="notice bad" role="alert">{error}</p>}
        <p className="hint">Changes count from the next start.</p>
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary">Save</button>
        </div>
      </form>
    </dialog>
  );
}
