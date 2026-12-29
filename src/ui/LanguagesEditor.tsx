// The languages of the site: which there are, where their pages go, and in which folders.

import { useId, useMemo, useState } from 'react';
import { addLanguage, changeLanguage, COMMON, countPages, type Edit, findLanguages, type Language, languageFrom, type LanguageList, languageLists, languageName, problemsOfLanguages, removeLanguage, setMain, turnOff, turnOn, mainIn } from '../core/languages';
import { dirname } from '../core/paths';
import { plainPath } from '../core/settings';
import { ItemButtons, Select, Text } from './Form';
import type { PanelProps } from './TypesEditor';

const CHOICES = COMMON.map((code): [string, string] => [code, languageName(code)!]).sort((a, b) => a[1].localeCompare(b[1]));
const OTHER = 'other';
const made = (code: string): Language => ({ code, title: languageName(code) ?? code, path: code });
const listed = (names: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);

export function LanguagesEditor(props: PanelProps) {
  const { info, sources, site, disabled, onEdit } = props;
  const lists = useMemo(() => languageLists(sources), [sources]);
  const [shared, ...own] = lists;
  const root = dirname(info.path);
  const pages = useMemo(() => site.pages.map((p) => p.path), [site.pages]);
  const edit = (edits: Edit[]) => edits.forEach((e) => onEdit(e.change, e.file));
  return (
    <div className="stack wide">
      {shared.languages.length > 0 ? <List list={shared} {...{ sources, pages, root, disabled, edit }} /> : shared.folders.length > 0 && <Start list={shared} info={info} disabled={disabled} edit={edit} />}
      {own.map((list) => (
        <section key={list.folders[0].path} className="stack" aria-label={list.folders[0].title}>
          <h3>Only for “{list.folders[0].title}”</h3>
          <List list={list} {...{ sources, pages, root, disabled, edit }} />
        </section>
      ))}
      {lists.every((l) => l.folders.length === 0) && <p className="hint">First add the folders with your pages, under “Folders”. Each language gets a place in those.</p>}
      {lists.some((l) => l.languages.length > 0) && (
        <p className="hint">This is about where you write. {info.about?.languages ? 'Your site has languages of its own too: keep both the same.' : 'Your site itself also has to know its languages before visitors see them. That is set in the site’s own settings.'}</p>
      )}
    </div>
  );
}

/** One from the usual ones, or by its code. */
function Pick({ label, without, value = '', disabled, onPick }: { label: string; without: string[]; value?: string; disabled: boolean; onPick: (language: Language) => void }) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const found = typed === null ? null : languageFrom(typed);
  const taken = !!found && without.includes(found.code);
  const add = () => {
    if (found && !taken) {
      onPick(made(found.code));
      setTyped(null);
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={typed === null ? value : OTHER} disabled={disabled} onChange={(e) => (e.target.value === OTHER ? setTyped('') : (setTyped(null), e.target.value && onPick(made(e.target.value))))}>
        <option value="">Choose…</option>
        {value && !CHOICES.some(([c]) => c === value) && <option value={value}>{languageName(value) ?? value}</option>}
        {CHOICES.filter(([c]) => c === value || !without.includes(c)).map(([c, name]) => <option key={c} value={c}>{name}</option>)}
        <option value={OTHER}>Another one…</option>
      </select>
      {typed !== null && (
        <div className="row language-code">
          <input aria-label="Code of the language" className="code" placeholder="Such as nl-BE" value={typed} autoFocus spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
          <button type="button" className="button" disabled={!found || taken} onClick={add}>{found ? `Use ${found.title}` : 'Use it'}</button>
        </div>
      )}
      {taken && <p className="hint">That one is there already.</p>}
    </div>
  );
}

function Start({ list, info, disabled, edit }: { list: LanguageList; info: PanelProps['info']; disabled: boolean; edit: (edits: Edit[]) => void }) {
  const found = useMemo(() => findLanguages(info, list.folders), [info]); // eslint-disable-line react-hooks/exhaustive-deps
  const [main, setMain] = useState<Language | null>(found?.languages[0].code ? found.languages[0] : null);
  const [others, setOthers] = useState<Language[]>(found?.languages.slice(1) ?? []);
  const [folders, setFolders] = useState(() => list.folders.map((f) => f.path));
  const names = found?.languages.filter((l) => l.code).map((l) => l.title) ?? [];
  const taken = [...(main ? [main.code] : []), ...others.map((l) => l.code)];
  return (
    <section className="sheet entry stack" aria-label="Write in more languages">
      <div>
        <h3>Write in more languages</h3>
        <p className="hint">Each page can then have a translation. You switch between them at the top of a page, and see in the list what is not translated yet.</p>
      </div>
      {found && <p className="notice">{found.from === 'site' ? `Your site is set up for ${listed(names)}, so those are filled in.` : `There are folders for ${listed(names)}, so those are filled in.`}{main ? '' : ' Which language are your other pages in?'}</p>}
      <div className="pair">
        <Pick label="You write in" value={main?.code} without={others.map((l) => l.code)} disabled={disabled} onPick={(l) => setMain({ ...l, path: '' })} />
        <Pick label="Translate to" without={taken} disabled={disabled} onPick={(l) => setOthers([...others, l])} />
      </div>
      {others.length > 0 && (
        <ul className="language-picks" aria-label="Languages to translate to">
          {others.map((l) => <li key={l.code} className="tag">{l.title}<button type="button" aria-label={`Leave out ${l.title}`} onClick={() => setOthers(others.filter((o) => o !== l))}>×</button></li>)}
        </ul>
      )}
      {list.folders.length > 1 && <Folders list={list} chosen={folders} disabled={disabled} onChange={(path, on) => setFolders(on ? [...folders, path] : folders.filter((f) => f !== path))} />}
      {others.length > 0 && folders.length > 0 && <p className="hint">Your pages stay where they are. A translation of <code>{folders[0]}/my-page.md</code> goes in <code>{folders[0]}/{others[0].path}/my-page.md</code>.</p>}
      <div className="row"><button type="button" className="button primary" disabled={disabled || !main || others.length === 0 || folders.length === 0} onClick={() => edit(turnOn(list, [main!, ...others], folders))}>Turn on</button></div>
    </section>
  );
}

function Folders({ list, chosen, disabled, onChange }: { list: LanguageList; chosen: string[]; disabled: boolean; onChange: (path: string, on: boolean) => void }) {
  return (
    <div className="field" role="group" aria-label="Folders with translations">
      <span className="label">Which pages are translated?</span>
      <div className="checks">
        {list.folders.map((f) => <label key={f.path}><input type="checkbox" checked={chosen.includes(f.path)} disabled={disabled} onChange={(e) => onChange(f.path, e.target.checked)} />{f.title}</label>)}
      </div>
    </div>
  );
}

interface ListProps {
  list: LanguageList;
  sources: PanelProps['sources'];
  pages: string[];
  root: string;
  disabled: boolean;
  edit: (edits: Edit[]) => void;
}

function List({ list, sources, pages, root, disabled, edit }: ListProps) {
  const { languages, main } = list;
  const counts = useMemo(() => countPages(list, pages, root), [list, pages, root]);
  const problems = problemsOfLanguages(list);
  const on = list.folders.filter((f) => f.on).map((f) => f.path);
  const fixed = !languages.find((l) => l.code === main)?.path;
  const sorted = [...languages].sort((a, b) => Number(b.code === main) - Number(a.code === main));
  return (
    <>
      {problems.length > 0 && <div className="notice bad" role="group" aria-label="Languages to look at"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <ul className="languages sheet" aria-label="Languages">
        {sorted.map((l) => (
          <li key={l.code}>
            <div className="language-name"><strong>{l.title}</strong> <span className="page-path">{l.code}</span>{l.code === main && <span className="state">Main language</span>}</div>
            <span className="muted">{counts[l.code]} {counts[l.code] === 1 ? 'page' : 'pages'}</span>
            <Folder language={l} main={l.code === main} disabled={disabled} onChange={(path) => edit([changeLanguage(list, sources, l.code, 'path', path)])} />
            {l.code === main ? <span /> : <ItemButtons name={l.title} index={0} count={1} disabled={disabled} onDelete={() => edit([removeLanguage(list, sources, l.code)])} />}
          </li>
        ))}
      </ul>
      <p className="hint">When you take one away, its pages stay in their folder.</p>
      <div className="pair">
        <Pick label="Add a language" without={languages.map((l) => l.code)} disabled={disabled} onPick={(l) => edit([addLanguage(list, l)])} />
        <Select label="Main language" value={main} disabled={disabled || fixed || on.length === 0} options={languages.map((l) => [l.code, l.title])} hint={fixed ? 'Its pages are in the folder itself. To choose another, first give it a folder of its own.' : undefined} onChange={(code) => edit(setMain(list, code))} />
      </div>
      {!list.own && <Folders list={list} chosen={on} disabled={disabled} onChange={(path, yes) => edit([mainIn(list.folders.find((f) => f.path === path)!, yes ? main : null)])} />}
      {on.length === 0 && <p className="notice">No pages use these languages yet. {list.own ? '' : 'Choose which ones are translated.'}{list.own && <button type="button" className="link" disabled={disabled} onClick={() => edit([mainIn(list.folders[0], main)])}>Use them</button>}</p>}
      <div className="row"><button type="button" className="button" disabled={disabled} onClick={() => edit(turnOff(list))}>Stop using languages</button></div>
    </>
  );
}

/** Where a language is, inside each folder with pages. Kept as it is typed. */
function Folder({ language, main, disabled, onChange }: { language: Language; main: boolean; disabled: boolean; onChange: (path: string) => void }) {
  const [typed, setTyped] = useState(language.path);
  return <Text label={`Folder of ${language.title}`} code placeholder={main ? 'The folder itself' : language.code} value={plainPath(typed) === language.path ? typed : language.path} disabled={disabled} onChange={(v) => (setTyped(v), onChange(plainPath(v)))} />;
}

