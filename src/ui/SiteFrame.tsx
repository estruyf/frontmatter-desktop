import { ExternalLink, Play, RotateCw, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { store, stored } from './site';
import type { Workspace } from './workspace';

/** The running site in a frame. It is on another address, so it can't reach the app.
 *  `local`: it runs from the person's own folder, and so shows what is saved there. */
export function SiteFrame({ workspace, path, local, unsaved }: { workspace: Workspace; path: string; local: boolean; unsaved?: boolean }) {
  const [reload, setReload] = useState(0);
  const [phone, setPhone] = useState(() => stored('site-phone', false));
  const { status, state, error } = workspace;
  if (state !== 'running' || !status?.preview) {
    return (
      <div className="sheet frame off">
        {state === 'busy' ? (
          <p role="status">{{ downloading: 'Getting your site…', installing: 'Installing packages…' }[status?.phase as string] ?? 'Starting your site…'}</p>
        ) : (
          <>
            {(state === 'failed' || error) && <p className="notice bad" role="alert">{error || status?.error || status?.server.error}</p>}
            {state === 'running' && !status?.preview && <p className="notice bad">No address is set up to show running sites on. See PREVIEW_HOST in the README.</p>}
            <h2>See your site before anyone else does</h2>
            <p>{local ? 'It runs on this computer, and shows a change as soon as it is saved. Nothing goes online.' : 'It runs only for you, with your unsaved changes. Nothing goes online.'}</p>
            <button className="button primary" onClick={() => void workspace.open()}><Play size={16} /> Start the site</button>
          </>
        )}
        {state === 'busy' && <p className="page-path">{workspace.lines.at(-1)?.text.slice(0, 160)}</p>}
      </div>
    );
  }
  const base = status.server.base.replace(/\/$/, '');
  // A path in the settings may or may not include the folder the site is served from.
  const url = status.preview + (base && !path.startsWith(`${base}/`) ? base : '') + path;
  return (
    <div className={phone ? 'sheet frame phone' : 'sheet frame'}>
      <div className="row">
        <span className="page-path grow">{path}</span>
        {local && unsaved && <span className="hint">Save to see your changes</span>}
        <button className="ghost" aria-label="Phone width" title={phone ? 'Use all the room' : 'Show it as wide as on a phone'} aria-pressed={phone} onClick={() => (setPhone(!phone), store('site-phone', !phone))}><Smartphone size={15} /></button>
        <button className="ghost" aria-label="Reload" title="Reload" onClick={() => setReload((n) => n + 1)}><RotateCw size={15} /></button>
        <a className="ghost" href={url} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab"><ExternalLink size={15} /></a>
      </div>
      <iframe key={`${url}-${reload}`} src={url} title="Your site" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" />
    </div>
  );
}
