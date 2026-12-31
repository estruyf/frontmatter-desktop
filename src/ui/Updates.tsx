// A new version of the app: what is said about it in the corner, and its part of the preferences.

import { ArrowDownToLine, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ago } from '../core/ago';
import { channelOf, isBusy, releaseUrl, type UpdateChannel, type UpdateCommand, updateMessage, updateShort, type UpdateState, updateStatus } from '../core/updates';
import { getUpdates, runUpdate } from './api';
import { prefer, usePreferences } from './preferences';

let now: UpdateState | null = null;
let started = false;
let later: ReturnType<typeof setTimeout> | undefined;
const watching = new Set<() => void>();

declare global {
  interface Window {
    /** The app calls this when something changed. */
    frontMatterUpdates?: () => void;
  }
}

async function look(ask: () => Promise<{ state: UpdateState | null }> = getUpdates) {
  try {
    now = (await ask()).state;
    watching.forEach((f) => f());
  } catch {
    // The app is restarting, or closing.
  }
  clearTimeout(later);
  if (now && isBusy(now)) {
    later = setTimeout(() => void look(), 1000);
  }
}
const run = (command: UpdateCommand) => look(() => runUpdate(command));

function useUpdates(): UpdateState | null {
  useEffect(() => {
    if (!started) {
      started = true;
      window.frontMatterUpdates = () => void look();
      void look();
    }
  }, []);
  return useSyncExternalStore((f) => (watching.add(f), () => void watching.delete(f)), () => now);
}

const Progress = ({ percent }: { percent: number }) => <progress aria-label="Download" max={100} value={percent}>{percent}%</progress>;

/** Stays until something is done with it. Closing it is for now: the next step says something again. */
export function UpdateNews() {
  const message = updateMessage(useUpdates());
  const [closed, setClosed] = useState<string[]>([]);
  if (!message || closed.includes(message.key)) {
    return null;
  }
  const { key, title, text, bad, percent, action, notes, released, seen } = message;
  return (
    <aside className="update-news" aria-label="App update">
      <div className="row top">
        <div className="grow stack" role={bad ? 'alert' : 'status'}>
          <strong>{title}</strong>
          {text && <span className={bad ? 'hint bad' : 'hint'}>{text}</span>}
        </div>
        <button className="ghost" aria-label={seen ? 'Close' : 'Not now'} title={seen ? 'Close' : 'Not now'} onClick={() => (seen ? void run('dismiss') : setClosed((all) => [...all, key]))}><X size={14} aria-hidden /></button>
      </div>
      {percent !== undefined && <Progress percent={percent} />}
      {notes && <details><summary className="hint">What is new</summary><p className="update-notes" tabIndex={0}>{notes}</p></details>}
      {released && <a className="link hint" href={releaseUrl(released)} target="_blank" rel="noreferrer">What is new</a>}
      {action && <div className="row end"><button className="button primary" onClick={() => void run(action.run)}>{action.label}</button></div>}
    </aside>
  );
}

/** A line of the front matter on the first screen. */
export function UpdateLine() {
  const short = updateShort(useUpdates());
  return short && (
    <span role="group" aria-label="Updates">updates: <span role="status">{short.text}</span>{short.text && short.action && ', '}{short.action && <button type="button" onClick={() => void run(short.action!.run)}>{short.action.label}</button>}</span>
  );
}

export function UpdateSettings({ className }: { className: string }) {
  const state = useUpdates();
  const { updates, channel } = usePreferences();
  const [problem, setProblem] = useState('');
  if (!state) {
    return null;
  }
  const choose = (change: Parameters<typeof prefer>[0]) => (setProblem(''), void prefer(change).then(() => look(), (e: Error) => setProblem(e.message)));
  const off = state.status === 'disabled';
  const next: [UpdateCommand, string] | null = isBusy(state) ? null : state.downloadedVersion ? ['install', 'Restart to update'] : state.availableVersion ? ['download', 'Download'] : null;
  return (
    <section className={className} aria-label="Updates">
      <div className="row wrap">
        <h2 className="grow">Updates</h2>
        {!off && <button className="button" disabled={isBusy(state)} onClick={() => void run('check')}>Check for updates</button>}
        {next && <button className="button primary" onClick={() => void run(next[0])}><ArrowDownToLine size={15} aria-hidden /> {next[1]}</button>}
      </div>
      <p role="status"><span className={state.status === 'error' ? 'hint bad' : undefined}>{updateStatus(state)}</span><br /><span className="hint">This is version {state.currentVersion}.{state.checkedAt ? ` Last checked ${ago(new Date(state.checkedAt).toISOString())}.` : ''}</span></p>
      {state.status === 'downloading' && <Progress percent={state.percent ?? 0} />}
      {state.notes && <details><summary>What is new in {state.downloadedVersion ?? state.availableVersion}</summary><p className="update-notes" tabIndex={0}>{state.notes}</p></details>}
      {!off && (
        <>
          <label className="row top"><input type="checkbox" checked={updates === 'on'} onChange={(e) => choose({ updates: e.target.checked ? 'on' : 'off' })} /> <span>Look for updates by itself<br /><span className="hint">When the app starts, and every few hours. Nothing is downloaded until you choose to.</span></span></label>
          <label className="field">
            Versions
            <select value={channel} onChange={(e) => choose({ channel: e.target.value as UpdateChannel })}>
              <option value="stable">Released versions</option>
              <option value="beta">Test versions too</option>
            </select>
            <span className="hint">{channel === 'stable' && channelOf(state.currentVersion) === 'beta' ? 'You have a test version now. It stays until a newer version is released.' : 'Test versions come first, and can have mistakes.'}</span>
          </label>
        </>
      )}
      {problem && <p className="notice bad" role="alert">{problem}</p>}
    </section>
  );
}
