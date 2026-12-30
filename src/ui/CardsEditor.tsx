// What the cards under Pages look like: which fields they show, the buttons on them, and the
// scripts of the site that draw a part themselves.

import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CARD, CARD_PARTS, cardFields, type CardPart, drawsPart, EXTENSIONS, hasButton, readCards, withPart } from '../core/cards';
import { stripWorkspace } from '../core/config';
import { addTo, setAt } from '../core/jsonc';
import { statusOf } from '../core/list';
import { basename, dirname, join } from '../core/paths';
import { originOf } from '../core/settings';
import { summarise } from './ContentList';
import { ItemButtons, Select, Switch, Text } from './Form';
import { PageCard, PartOfCard } from './PageCard';
import { ScriptCode } from './ScriptsEditor';
import type { PanelProps } from './TypesEditor';

const NOTHING = '\0nothing';
const key = (name: string) => `frontMatter.${name}`;
const PARTS = Object.entries(CARD_PARTS).map(([id, p]): [string, string] => [id, p.label]);

export function CardsEditor(props: PanelProps) {
  const { site, sources, file, disabled, onEdit } = props;
  // Each setting is read from, and goes back to, the file it is in; a new one to the main file.
  const get = (name: string) => originOf(sources, key(name))?.raw[key(name)];
  const set = (name: string, value: unknown) => {
    // What another file says about it would show again when this one says nothing.
    const alone = sources.filter((s) => s.raw[key(name)] !== undefined).length < 2;
    const usual = { [CARD.date]: true, [CARD.state]: true, [CARD.tags]: 'tags', [CARD.title]: '', [CARD.description]: '' }[name];
    onEdit((t) => setAt(t, [key(name)], alone && value === usual ? undefined : value), originOf(sources, key(name))?.path ?? file);
  };
  const look = readCards(get);
  const example = useMemo(() => {
    const all = site.pages.slice(0, 300).map((p) => summarise(p, site));
    const worth = (p: (typeof all)[number]) => [p.image, p.description, p.tags.length, p.date].filter(Boolean).length;
    return all.reduce<(typeof all)[number] | undefined>((best, p) => (!best || worth(p) > worth(best) ? p : best), undefined);
  }, [site]);

  /** The choices for a part: the usual first, and always the one that is set. */
  const from = (usual: string, now: string | null, lists = false): Array<[string, string]> => {
    const fields = cardFields(site.config, lists).filter(([name]) => name !== usual);
    return [[lists ? 'tags' : '', { title: 'The title', description: 'The description', tags: 'The tags' }[usual]!], ...(lists && !fields.some(([n]) => n === 'categories') ? [['categories', 'Categories'] as [string, string]] : []), ...fields, ...(now && now !== usual && !fields.some(([n]) => n === now) && !(lists && now === 'categories') ? [[now, now] as [string, string]] : [])];
  };
  const page = site.config.scripts.filter((s) => s.type === 'content' && !s.bulk);
  const has = (s: { id?: string; title: string }) => hasButton(look, s);

  return (
    <div className="cards-editor">
      <div className="stack">
        <section className="sheet entry stack" aria-label="On the card">
          <h2>On the card</h2>
          <div className="pair">
            <Select label="Title" value={look.title === null ? NOTHING : look.title === 'title' ? '' : look.title} disabled={disabled} options={[...from('title', look.title), ...(look.title === null ? [[NOTHING, 'Nothing'] as [string, string]] : [])]} onChange={(v) => set(CARD.title, v === NOTHING ? null : v)} />
            <Select label="Text under it" value={look.description === null ? NOTHING : look.description === 'description' ? '' : look.description} disabled={disabled} options={[...from('description', look.description), [NOTHING, 'Nothing']]} onChange={(v) => set(CARD.description, v === NOTHING ? null : v)} />
            <Select label="Tags" value={look.tags ?? NOTHING} disabled={disabled} options={[...from('tags', look.tags, true), [NOTHING, 'Nothing']]} onChange={(v) => set(CARD.tags, v === NOTHING ? null : v)} />
          </div>
          <Switch label="Show the date" checked={look.date} disabled={disabled} onChange={(on) => set(CARD.date, on)} />
          <Switch label="Show the status" hint="Such as Draft or Online. A page with changes that are not online yet always says so." checked={look.state} disabled={disabled} onChange={(on) => set(CARD.state, on)} />
        </section>
        {site.local && (
          <section className="sheet entry stack" aria-label="Buttons">
            <h2>Buttons on the card</h2>
            {page.length === 0 ? <p className="hint">A script for pages can have a button on every card, to run it with one click. Add one under Scripts first.</p> : (
              <>
                <p className="hint">Run a script with one click. All of them are also in the menu of the card. Only in this app, not in VS Code.</p>
                {page.map((s) => <Switch key={s.id ?? s.title} label={s.title} checked={has(s)} disabled={disabled} onChange={(on) => {
                  const others = look.scripts.filter((x) => x !== s.id && x !== s.title);
                  const next = on ? [...others, s.id ?? s.title] : others;
                  set(CARD.scripts, next.length > 0 ? next : undefined);
                }} />)}
              </>
            )}
          </section>
        )}
        {site.local && <Drawn {...props} />}
      </div>
      {example && (
        <aside className="card-example" aria-label="Example">
          <p className="hint">How a card looks</p>
          <ul className="pages cards">
            <li>
              <div className="card-face"><PageCard site={site} page={example} look={look} state={look.state && <State draft={statusOf(example, site.config) === 'draft'} />} /></div>
              <PartOfCard part="Footer" site={site} page={example} />
              {look.scripts.length > 0 && page.some(has) && <div className="card-scripts">{page.filter(has).map((s) => <span key={s.id ?? s.title} className="button">{s.title}</span>)}</div>}
            </li>
          </ul>
        </aside>
      )}
    </div>
  );
}

const State = ({ draft }: { draft: boolean }) => <span className={`state ${draft ? '' : 'online'}`}><span className={`dot ${draft ? '' : 'online'}`} aria-hidden />{draft ? 'Draft' : 'Online'}</span>;

/** The scripts that draw a part of the card themselves. */
function Drawn({ site, info, sources, file, disabled, onEdit, scripts, onScript }: PanelProps) {
  const [part, setPart] = useState<CardPart>('Footer');
  const root = dirname(info.path);
  const listOf = (raw: Record<string, unknown>) => (Array.isArray(raw[EXTENSIONS]) ? (raw[EXTENSIONS] as unknown[]) : []);
  const origin = originOf(sources, EXTENSIONS);
  const all = listOf(origin?.raw ?? {}).map(String);
  const home = origin?.path ?? file;
  const placeOf = (entry: string) => join(root, stripWorkspace(entry).replace(/^\.?\/+/, '')) ?? '';
  const add = () => {
    const taken = [...info.scripts, ...all.map(placeOf)];
    let name = 'cards.js';
    for (let i = 2; taken.includes(join(root, '.frontmatter/ui', name) ?? ''); i++) {
      name = `cards-${i}.js`;
    }
    onEdit((t) => addTo(t, [EXTENSIONS], `[[workspace]]/.frontmatter/ui/${name}`), home);
  };
  const choose = <Select label="What to draw" value={part} disabled={disabled} options={PARTS} onChange={(v) => setPart(v as CardPart)} />;
  return (
    <section className="sheet entry stack" aria-label="Draw it yourself">
      <h2>Draw it yourself</h2>
      <p className="hint">A script of your own can draw any part of the card, such as the number of visitors under it. It works the same in VS Code. This needs some JavaScript.</p>
      {all.map((entry, i) => {
        const online = /^https:/i.test(entry);
        const path = placeOf(entry);
        return (
          <div key={i} className="card-script stack" role="group" aria-label={basename(entry)}>
            <div className="row top">
              <div className="grow"><Text label="Script" code value={entry} disabled={disabled} pick={{ kind: 'file', extensions: ['js', 'mjs'], write: (p) => `[[workspace]]/${p}` }} hint={online ? 'From the internet, so it can’t be changed here.' : undefined} onChange={(v) => onEdit((t) => setAt(t, [EXTENSIONS, i], v), home)} /></div>
              <ItemButtons name={basename(entry) || 'script'} index={0} count={1} disabled={disabled} onDelete={() => onEdit((t) => (all.length === 1 ? setAt(t, [EXTENSIONS], undefined) : setAt(t, [EXTENSIONS, i], undefined)), home)} />
            </div>
            {!online && entry.trim() !== '' && (
              <ScriptCode
                site={site} path={path} suggested={path} disabled={disabled} edit={scripts[path]} onEdit={(e) => onScript(path, e)}
                starter={withPart('', part)} before={choose}
                tools={(text, change) => (
                  <div className="row wrap end-line">
                    {choose}
                    <button type="button" className="button" disabled={disabled || drawsPart(text, part)} onClick={() => change(withPart(text, part))}><Plus size={14} /> {drawsPart(text, part) ? 'Already in the script' : 'Add to the script'}</button>
                  </div>
                )}
              />
            )}
          </div>
        );
      })}
      <div><button type="button" className="button" disabled={disabled} onClick={add}><Plus size={14} /> {all.length > 0 ? 'Add another script' : 'Add a script'}</button></div>
      {all.length > 0 && <p className="hint">A new script shows after you save these settings and load the window again. The app asks for both, and once whether you trust this folder.</p>}
    </section>
  );
}
