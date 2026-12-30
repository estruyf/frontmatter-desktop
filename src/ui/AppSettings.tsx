// The settings of the app itself, for this person on this computer. Those of a site are in
// the site's own files.

import { useEffect, useRef, useState } from 'react';
import { type Preferences, SIZES } from '../core/preferences';
import { getRepos, type RepoList, startWith } from './api';
import { NeedsPart } from './Needs';
import { prefer, usePreferences } from './preferences';
import { UpdateSettings } from './Updates';

export const THEME_NAMES: Record<Preferences['theme'], [name: string, hint: string]> = {
  system: ['Same as this computer', 'Changes along when the computer goes from light to dark.'],
  light: ['Light', ''],
  dark: ['Dark', ''],
};
const SIZE_NAMES: Record<Preferences['size'], string> = { small: 'Small', normal: 'Normal', large: 'Large', larger: 'Extra large' };

function Looks() {
  const { theme, size, autosave, count } = usePreferences();
  const [problem, setProblem] = useState('');
  const choose = (change: Partial<Preferences>) => (setProblem(''), void prefer(change).catch((e: Error) => setProblem(e.message)));
  return (
    <>
      <fieldset className="plain">
        <legend>Colors</legend>
        <div className="themes">
          {(Object.keys(THEME_NAMES) as Array<Preferences['theme']>).map((id) => (
            <label key={id}>
              <span className={`theme-picture ${id}`} aria-hidden><i /><i /></span>
              <span className="row"><input type="radio" name="theme" checked={theme === id} onChange={() => choose({ theme: id })} /> {THEME_NAMES[id][0]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        Size of the text you write
        <select value={size} onChange={(e) => choose({ size: e.target.value as Preferences['size'] })}>
          {SIZES.map((s) => <option key={s} value={s}>{SIZE_NAMES[s]}</option>)}
        </select>
      </label>
      <label className="row top"><input type="checkbox" checked={autosave === 'on'} onChange={(e) => choose({ autosave: e.target.checked ? 'on' : 'off' })} /> <span>Save pages while I write<br /><span className="hint">On this computer only. Visitors see it after you publish.</span></span></label>
      <label className="row top"><input type="checkbox" checked={count === 'on'} onChange={(e) => choose({ count: e.target.checked ? 'on' : 'off' })} /> <span>Help count how many people use the app<br /><span className="hint">Once a day, it adds one to a counter at visitorbadge.io. Only the version of the app is sent along, nothing about you or your sites. That service does see your IP address, as every website does.</span></span></label>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
    </>
  );
}

/** Which site is shown when the app starts. An empty value is the first screen. */
export function StartsWith({ repos, value, onChange, onError, className }: { repos: RepoList['repos']; value: string; onChange: (id: string) => void; onError: (message: string) => void; className: string }) {
  return (
    <label className={className}>
      When the app starts, open
      <select
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          startWith(next || null).catch((x: Error) => (onChange(value), onError(x.message)));
        }}
      >
        <option value="">{className === 'field' ? 'The start screen' : 'this screen'}</option>
        {repos.map((r) => <option key={r.name} value={r.name}>{r.title ?? r.name}</option>)}
      </select>
    </label>
  );
}

interface Props {
  looks: boolean;
  onLooks: (on: boolean) => void;
  /** Another site is opened at the start now, or none. */
  onStart: (id: string) => void;
}

export function AppSettings({ looks, onLooks, onStart }: Props) {
  const [list, setList] = useState<RepoList | null>(null);
  const [first, setFirst] = useState('');
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let current = true;
    getRepos().then((l) => current && (setList(l), setFirst(l.local.startWith ?? '')), (e: Error) => current && setProblem(e.message));
    return () => {
      current = false;
    };
  }, []);
  return (
    <>
    <section className="sheet entry stack" aria-label="App">
      <Looks />
      {list && <StartsWith className="field" repos={list.repos} value={first} onChange={(id) => (setFirst(id), onStart(id))} onError={setProblem} />}
      <label className="row"><input type="checkbox" checked={looks} onChange={(e) => onLooks(e.target.checked)} /> Look for changes from others every 15 minutes</label>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
    </section>
    <UpdateSettings className="sheet entry stack" />
    <NeedsPart />
    </>
  );
}

/** The same on the first screen, where no site is open. What to start with is on that screen itself. */
export function AppSettingsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} aria-label="App preferences" onClose={onClose}>
      <form method="dialog">
        <h2>App preferences</h2>
        <Looks />
        <UpdateSettings className="stack" />
        <div className="row end"><button className="button primary">Done</button></div>
      </form>
    </dialog>
  );
}
