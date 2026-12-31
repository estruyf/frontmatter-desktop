// The settings of the app itself, for this person on this computer. Those of a site are in
// the site's own files.

import { ALargeSmall, ArrowDownToLine, BookA, ChartNoAxesColumn, FolderOpen, Laptop, Save, SpellCheck, SunMoon, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type Preferences, SIZES } from '../core/preferences';
import { ENGLISH, type English } from '../core/proof';
import { getRepos, type RepoList, startWith } from './api';
import { NeedsPart } from './Needs';
import { prefer, usePreferences } from './preferences';
import { teach, useWords } from './proof';
import { UpdateSettings } from './Updates';

export const THEME_NAMES: Record<Preferences['theme'], [name: string, hint: string]> = {
  system: ['Same as this computer', 'Changes along when the computer goes from light to dark.'],
  light: ['Light', ''],
  dark: ['Dark', ''],
};
const SIZE_NAMES: Record<Preferences['size'], string> = { small: 'Small', normal: 'Normal', large: 'Large', larger: 'Extra large' };

const ENGLISH_NAMES: Record<English, string> = { american: 'American', british: 'British', australian: 'Australian', canadian: 'Canadian', indian: 'Indian' };

/** The screen, as the menu next to it lists it. A section that is not there now is left out. */
export const APP_PARTS = [
  { group: 'Appearance', parts: [['Colors', SunMoon], ['Text size', ALargeSmall]] },
  { group: 'Writing', parts: [['Saving', Save], ['Corrections', SpellCheck], ['My words', BookA]] },
  { group: 'The app', parts: [['Your sites', FolderOpen], ['Updates', ArrowDownToLine], ['This computer', Laptop], ['Usage count', ChartNoAxesColumn]] },
] as const;
type PartName = (typeof APP_PARTS)[number]['parts'][number][0];

const SHEET = 'sheet entry stack';
interface PartProps {
  className: string;
}
const Part = ({ name, className, children }: PartProps & { name: PartName; children: ReactNode }) => (
  <section className={className} aria-label={name}><h2>{name}</h2>{children}</section>
);

/** To change something, and what to say when that went wrong. */
function useDoing() {
  const [problem, setProblem] = useState('');
  const doing = (work: Promise<unknown>) => (setProblem(''), void work.catch((e: Error) => setProblem(e.message)));
  return { doing, setProblem, said: problem && <p className="notice bad" role="alert">{problem}</p> };
}

function Corrections({ className }: PartProps) {
  const { proof, style, english } = usePreferences();
  const { doing, said } = useDoing();
  const { ignored = [] } = useWords() ?? {};
  return (
    <Part name="Corrections" className={className}>
      <label className="row top"><input type="checkbox" checked={proof === 'on'} onChange={(e) => doing(prefer({ proof: e.target.checked ? 'on' : 'off' }))} /> <span>Look at spelling and grammar while I write<br /><span className="hint">For pages in English. It works on this computer: your text is not sent anywhere.</span></span></label>
      {proof === 'on' && (
        <>
          <label className="row top"><input type="checkbox" checked={style === 'on'} onChange={(e) => doing(prefer({ style: e.target.checked ? 'on' : 'off' }))} /> <span>Also say what can be written better<br /><span className="hint">Such as a sentence that is too long, or words that are not needed.</span></span></label>
          <label className="field">
            Kind of English
            <select value={english} onChange={(e) => doing(prefer({ english: e.target.value as English }))}>
              {ENGLISH.map((id) => <option key={id} value={id}>{ENGLISH_NAMES[id]}</option>)}
            </select>
          </label>
          {ignored.length > 0 && <p className="hint">You ignored {ignored.length} {ignored.length === 1 ? 'correction' : 'corrections'}. <button type="button" className="link" onClick={() => doing(teach({ again: true }))}>Show {ignored.length === 1 ? 'it' : 'them'} again</button></p>}
        </>
      )}
      {said}
    </Part>
  );
}

function MyWords({ className }: PartProps) {
  const { proof } = usePreferences();
  const { words = [] } = useWords() ?? {};
  const [typed, setTyped] = useState('');
  const { doing, setProblem, said } = useDoing();
  const add = () => {
    const word = typed.trim();
    if (/\s/.test(word)) {
      setProblem('Add one word at a time, without spaces.');
    } else if (word) {
      doing(teach({ add: word }).then(() => setTyped('')));
    }
  };
  return proof === 'on' && (
    <Part name="My words" className={`${className} my-words`}>
      <p className="hint">Corrections never mark these as wrong, such as names.</p>
      <div className="row">
        {/* On the first screen this is in a form, which Enter would close. */}
        <input aria-label="Add a word" placeholder="Add a word" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
        <button type="button" className="button" disabled={!typed.trim()} onClick={add}>Add</button>
      </div>
      {words.length > 0 && <ul aria-label="My words">{words.map((w) => <li key={w} className="pill">{w} <button type="button" className="ghost" aria-label={`Remove ${w}`} onClick={() => doing(teach({ remove: w }))}><X size={13} /></button></li>)}</ul>}
      {said}
    </Part>
  );
}

function Looks({ className }: PartProps) {
  const { theme, size } = usePreferences();
  const colors = useDoing();
  const text = useDoing();
  return (
    <>
      <Part name="Colors" className={className}>
        <div className="themes" role="radiogroup" aria-label="Colors">
          {(Object.keys(THEME_NAMES) as Array<Preferences['theme']>).map((id) => (
            <label key={id}>
              <span className={`theme-picture ${id}`} aria-hidden><i /><i /></span>
              <span className="row"><input type="radio" name="theme" checked={theme === id} onChange={() => colors.doing(prefer({ theme: id }))} /> {THEME_NAMES[id][0]}</span>
            </label>
          ))}
        </div>
        {colors.said}
      </Part>
      <Part name="Text size" className={className}>
        <label className="field">
          Size of the text you write
          <select value={size} onChange={(e) => text.doing(prefer({ size: e.target.value as Preferences['size'] }))}>
            {SIZES.map((s) => <option key={s} value={s}>{SIZE_NAMES[s]}</option>)}
          </select>
        </label>
        {text.said}
      </Part>
    </>
  );
}

function Saving({ className }: PartProps) {
  const { autosave } = usePreferences();
  const { doing, said } = useDoing();
  return (
    <Part name="Saving" className={className}>
      <label className="row top"><input type="checkbox" checked={autosave === 'on'} onChange={(e) => doing(prefer({ autosave: e.target.checked ? 'on' : 'off' }))} /> <span>Save pages while I write<br /><span className="hint">On this computer only. Visitors see it after you publish.</span></span></label>
      {said}
    </Part>
  );
}

function UsageCount({ className }: PartProps) {
  const { count } = usePreferences();
  const { doing, said } = useDoing();
  return (
    <Part name="Usage count" className={className}>
      <label className="row top"><input type="checkbox" checked={count === 'on'} onChange={(e) => doing(prefer({ count: e.target.checked ? 'on' : 'off' }))} /> <span>Help count how many people use the app<br /><span className="hint">Once a day, it adds one to a counter at visitorbadge.io. Only the version of the app is sent along, nothing about you or your sites. That service does see your IP address, as every website does.</span></span></label>
      {said}
    </Part>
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
      <Looks className={SHEET} />
      <Saving className={SHEET} />
      <Corrections className={SHEET} />
      <MyWords className={SHEET} />
      <Part name="Your sites" className={SHEET}>
        {list && <StartsWith className="field" repos={list.repos} value={first} onChange={(id) => (setFirst(id), onStart(id))} onError={setProblem} />}
        <label className="row"><input type="checkbox" checked={looks} onChange={(e) => onLooks(e.target.checked)} /> Look for changes from others every 15 minutes</label>
        {problem && <p className="notice bad" role="alert">{problem}</p>}
      </Part>
      <UpdateSettings className={SHEET} />
      <NeedsPart />
      <UsageCount className={SHEET} />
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
        <Looks className="stack" />
        <Saving className="stack" />
        <Corrections className="stack" />
        <MyWords className="stack" />
        <UpdateSettings className="stack" />
        <UsageCount className="stack" />
        <div className="row end"><button className="button primary">Done</button></div>
      </form>
    </dialog>
  );
}
