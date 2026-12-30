import { ExternalLink, Play, RotateCw, Smartphone, SquareMousePointer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Clicked } from '../core/locate';
import { store, stored } from './site';
import type { Workspace } from './workspace';

/** What it needs to know of a site that runs. */
export type Running = Pick<Workspace, 'status' | 'state' | 'error' | 'lines' | 'open'>;
export interface Intro {
  title: string;
  text: string;
  action: string;
}
const OWN: Intro = { title: 'See your site before anyone else does', text: 'It runs on this computer, and shows a change as soon as it is saved. Nothing goes online.', action: 'Start the site' };

/** The running site in a frame. It is on another address, so it can't reach the app. It runs
 *  from the person's own folder, and so shows what is saved there. */
export function SiteFrame({ workspace, path, intro = OWN, unsaved, onPick }: { workspace: Running; /** Said before it runs. */ intro?: Intro; path: string; unsaved?: boolean; /** Go to what was clicked on the site. Says whether that was found. */ onPick?: (clicked: Clicked) => boolean }) {
  const [reload, setReload] = useState(0);
  const [phone, setPhone] = useState(() => stored('site-phone', false));
  const { status, state, error } = workspace;
  const frame = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(() => stored('site-edit', true));
  const [lost, setLost] = useState(false);
  const latest = useRef(onPick);
  useEffect(() => {
    latest.current = onPick;
  });
  const origin = status?.preview && new URL(status.preview).origin;
  const canPick = !!onPick;
  /** The page in the frame only listens after this, and then only answers here. */
  const tell = (on: boolean) => origin && canPick && frame.current?.contentWindow?.postMessage({ type: 'frontmatter:edit', on }, origin);
  useEffect(() => {
    if (!origin || !canPick) {
      return;
    }
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow || e.data?.type !== 'frontmatter:clicked') {
        return;
      }
      // The code of a site runs there, so take only what is expected.
      const { text, offset, tag, src, alt } = e.data as Record<string, unknown>;
      const word = (v: unknown) => (typeof v === 'string' ? v.slice(0, 5000) : undefined);
      setLost(!latest.current?.({ text: word(text) ?? '', offset: Number(offset) || 0, tag: word(tag), src: word(src), alt: word(alt) }));
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [origin, canPick]);
  if (state !== 'running' || !status?.preview) {
    return (
      <div className="sheet frame off">
        {state === 'busy' ? (
          <p role="status">{status?.phase === 'installing' ? 'Installing packages…' : 'Starting your site…'}</p>
        ) : (
          <>
            {(state === 'failed' || error) && <p className="notice bad" role="alert">{error || status?.error || status?.server.error}</p>}
            <h2>{intro.title}</h2>
            <p>{intro.text}</p>
            <button className="button primary" onClick={() => void workspace.open()}><Play size={16} /> {intro.action}</button>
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
        {unsaved && <span className="hint">Save to see your changes</span>}
        {onPick && <button className="ghost" aria-label="Click to edit" title={editing ? 'Click something on the site to change it. Turn this off to use its links' : 'Go to the text of what you click'} aria-pressed={editing} onClick={() => (setEditing(!editing), store('site-edit', !editing), setLost(false), tell(!editing))}><SquareMousePointer size={15} /></button>}
        <button className="ghost" aria-label="Phone width" title={phone ? 'Use all the room' : 'Show it as wide as on a phone'} aria-pressed={phone} onClick={() => (setPhone(!phone), store('site-phone', !phone))}><Smartphone size={15} /></button>
        <button className="ghost" aria-label="Reload" title="Reload" onClick={() => setReload((n) => n + 1)}><RotateCw size={15} /></button>
        <a className="ghost" href={url} target="_blank" rel="noreferrer" aria-label="Open in a new tab" title="Open in a new tab"><ExternalLink size={15} /></a>
      </div>
      {lost && <p className="hint frame-note" role="status">That is not in the text or the details of this page. It can come from the design of your site, or from another page.</p>}
      <iframe ref={frame} onLoad={() => (setLost(false), tell(editing))} key={`${url}-${reload}`} src={url} title="Your site" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals" />
    </div>
  );
}
