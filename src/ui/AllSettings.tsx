import { useEffect, useState } from 'react';
import { CARD } from '../core/cards';
import { IMAGE_RULES, IMAGE_SIZES } from '../core/imageRules';
import { readJsonc, setTextAt, textAt, setAt } from '../core/jsonc';
import { Select, Switch, Text } from './Form';
import { originOf, unlessUsual } from '../core/settings';
import { nameOfSetting, onlyInVSCode } from '../core/settingNames';
import { useTyped } from './typed';
import type { PanelProps } from './TypesEditor';

interface Setting {
  key: string;
  group: string;
  kind: 'boolean' | 'string' | 'number' | 'choice' | 'texts' | 'json';
  choices?: string[];
  default?: unknown;
  description: string;
  deprecated?: string;
}

/** Settings with a screen of their own, which is easier than what is here. */
const OWN: Record<string, string> = {
  'frontMatter.custom.scripts': 'Scripts',
  'frontMatter.taxonomy.contentTypes': 'Page types',
  'frontMatter.content.pageFolders': 'Folders',
  'frontMatter.content.snippets': 'Snippets',
  'frontMatter.content.i18n': 'Languages',
  'frontMatter.taxonomy.fieldGroups': 'Blocks',
  'frontMatter.media.contentTypes': 'Image details',
};
/** Settings the VS Code extension does not have, and where they are changed. */
const ONLY_HERE: Record<string, string> = {
  'frontMatter.git.review': 'Reviews',
  'frontMatter.templates.default': 'Basics',
  [`frontMatter.${IMAGE_RULES}`]: 'Images',
  [`frontMatter.${IMAGE_SIZES}`]: 'Images',
  [`frontMatter.${CARD.scripts}`]: 'Cards',
};
const GROUPS: Record<string, string> = { 'Site preview': 'Preview', ContentHealth: 'Content health', Global: 'General', File: 'Files' };
const show = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** Every setting the VS Code extension knows, with a control that fits its kind. A change
 *  goes to the file the setting is in now; a new one to the file that is open. */
export function AllSettings({ sources, file, disabled, onEdit, search, onPanel }: PanelProps & { search: string; onPanel: (label: string) => void }) {
  const [schema, setSchema] = useState<Setting[] | null>(null);
  const [onlySet, setOnlySet] = useState(false);
  const [alsoVSCode, setAlsoVSCode] = useState(false);
  // Large, and only needed on this screen.
  useEffect(() => void import('../core/settings-schema.json').then((m) => setSchema(m.default.settings as Setting[])), []);

  const origin = (key: string) => originOf(sources, key);
  const write = (key: string, next: string | undefined, path: string) => onEdit((t) => (next === undefined ? setAt(t, [key], undefined) : setTextAt(t, [key], next)), path);

  if (!schema) {
    return <p className="hint" role="status">Opening…</p>;
  }
  const known = new Set(schema.map((s) => s.key));
  // Settings of older versions, or of something else: shown, and never thrown away.
  const unknown = [...new Set(sources.flatMap((s) => Object.keys(s.raw)))].filter((k) => !known.has(k) && !(k in ONLY_HERE) && k !== '$schema' && k !== 'frontMatter.extends').sort();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const onlyHere = Object.keys(ONLY_HERE).filter((k) => origin(k) && words.every((w) => `${k} ${nameOfSetting(k)}`.toLowerCase().includes(w)));
  const matches = (s: Setting) => words.every((w) => `${s.key} ${s.description} ${nameOfSetting(s.key)}`.toLowerCase().includes(w)) && (!onlySet || !!origin(s.key));
  // What does nothing here is out of the way, but someone who looks for it finds it.
  const away = (s: Setting) => !alsoVSCode && words.length === 0 && onlyInVSCode(s.key);
  const hidden = schema.filter((s) => matches(s) && away(s)).length;
  const shown = schema.filter((s) => matches(s) && !away(s));
  const groups = [...new Set(shown.map((s) => s.group))].sort((a, b) => Number(a === 'Other') - Number(b === 'Other'));

  return (
    <div className="stack all-settings">
      <div className="row wrap">
        <label className="switch"><input type="checkbox" role="switch" checked={onlySet} onChange={(e) => setOnlySet(e.target.checked)} /><span>Only what this site sets</span></label>
        <label className="switch"><input type="checkbox" role="switch" checked={alsoVSCode} onChange={(e) => setAlsoVSCode(e.target.checked)} /><span>Also what only VS Code uses</span></label>
        <span className="hint" role="status">{shown.length} {shown.length === 1 ? 'setting' : 'settings'}{hidden > 0 && `, and ${hidden} only for VS Code`}</span>
      </div>
      {groups.map((group) => (
        <section key={group} className="sheet entry stack" aria-label={GROUPS[group] ?? group}>
          <h2>{GROUPS[group] ?? group}</h2>
          {shown.filter((s) => s.group === group).map((s) => {
            const from = origin(s.key);
            const target = from?.path ?? file;
            const value = from?.raw[s.key];
            const set = (next: unknown) => onEdit((t) => setAt(t, [s.key], next), target);
            return (
              <div key={s.key} className={`setting ${from ? 'set' : ''}`} role="group" aria-label={s.key}>
                {OWN[s.key] ? (
                  <div className="field"><span className="label">{nameOfSetting(s.key)}</span><p className="hint">{s.description} <button type="button" className="link" onClick={() => onPanel(OWN[s.key])}>Change this under “{OWN[s.key]}”</button></p></div>
                ) : (
                  <Control setting={s} value={value} source={from && textAt(from.text, [s.key])} disabled={disabled} onChange={(next) => set(s.kind === 'boolean' ? unlessUsual(sources, s.key, next, s.default) : next)} onText={(next) => write(s.key, next, target)} />
                )}
                <p className="hint setting-from">
                  {onlyInVSCode(s.key) && <span className="only-code">Only in VS Code</span>}
                  <code>{s.key}</code>
                  {from ? <> · in {from.path} <button type="button" className="link" disabled={disabled} onClick={() => set(undefined)}>Remove</button></> : s.default !== undefined && s.default !== '' && !(Array.isArray(s.default) && s.default.length === 0) && <> · when not set: {show(s.default)}</>}
                </p>
                {s.deprecated && <p className="hint bad">{s.deprecated}</p>}
              </div>
            );
          })}
        </section>
      ))}
      {onlyHere.length > 0 && (
        <section className="sheet entry stack" aria-label="Only in this app">
          <h2>Only in this app</h2>
          <p className="hint">The Front Matter extension for VS Code does not use these.</p>
          {onlyHere.map((key) => {
            const [title, panel, from] = [nameOfSetting(key), ONLY_HERE[key], origin(key)!];
            return (
              <div key={key} className="setting set" role="group" aria-label={key}>
                <div className="field"><span className="label">{title}</span><p className="hint"><button type="button" className="link" onClick={() => onPanel(panel)}>Change this under “{panel}”</button></p></div>
                <p className="hint setting-from"><code>{key}</code> · in {from.path} <button type="button" className="link" disabled={disabled} onClick={() => onEdit((t) => setAt(t, [key], undefined), from.path)}>Remove</button></p>
              </div>
            );
          })}
        </section>
      )}
      {unknown.length > 0 && !search && (
        <section className="sheet entry stack" aria-label="Not recognized">
          <h2>Not recognized</h2>
          <p className="hint">These are in the settings files, but the app does not know them. They can be from an older version, or have a typing mistake. They are kept as they are.</p>
          {unknown.map((key) => {
            const from = sources.find((s) => s.raw[key] !== undefined)!;
            return (
              <div key={key} className="setting set" role="group" aria-label={key}>
                <Json label={key} value={from.raw[key]} source={textAt(from.text, [key])} disabled={disabled} onChange={(next) => write(key, next, from.path)} />
                <p className="hint setting-from">in {from.path} <button type="button" className="link" disabled={disabled} onClick={() => onEdit((t) => setAt(t, [key], undefined), from.path)}>Remove</button></p>
              </div>
            );
          })}
        </section>
      )}
      {shown.length === 0 && <p className="hint">No setting matches “{search}”.</p>}
    </div>
  );
}

/** The settings that are a path, and how they are written. */
const PATHS: Record<string, NonNullable<Parameters<typeof Text>[0]['pick']>> = {
  'frontMatter.extends': { kind: 'file', extensions: ['json'] },
  'frontMatter.config.dynamicFilePath': { kind: 'file', extensions: ['js', 'mjs', 'cjs'], write: (p) => `./${p}` },
  'frontMatter.git.submodule.folder': { kind: 'folder' },
  'frontMatter.media.pasteFolder': { kind: 'folder' },
  'frontMatter.templates.folder': { kind: 'folder' },
};

function Control({ setting: s, value, source, disabled, onChange, onText }: { setting: Setting; value: unknown; source?: string; disabled: boolean; onChange: (value: unknown) => void; onText: (text: string | undefined) => void }) {
  const label = nameOfSetting(s.key);
  const fallback = s.default;
  // A value of another kind than expected, such as a list where a text should be: as it is.
  const fits = value === undefined || (s.kind === 'boolean' ? typeof value === 'boolean' : s.kind === 'number' ? typeof value === 'number' : s.kind === 'string' || s.kind === 'choice' ? typeof value === 'string' : s.kind === 'texts' ? Array.isArray(value) && value.every((v) => typeof v === 'string') : true);
  if (s.kind === 'json' || !fits) {
    return <Json label={label} hint={s.description} value={value} source={source} placeholder={fallback} disabled={disabled} onChange={onText} />;
  }
  if (s.kind === 'boolean') {
    return <Switch label={label} hint={s.description} disabled={disabled} checked={(value ?? fallback) === true} onChange={onChange} />;
  }
  if (s.kind === 'choice') {
    return <Select label={label} hint={s.description} disabled={disabled} value={String(value ?? '')} options={[['', fallback === undefined ? 'Not set' : `Not set (${show(fallback)})`], ...(s.choices ?? []).map((c): [string, string] => [c, c])]} onChange={(v) => onChange(v || undefined)} />;
  }
  if (s.kind === 'texts') {
    return <Lines label={label} setting={s} value={value as string[] | undefined} disabled={disabled} onChange={onChange} />;
  }
  return (
    <Text label={label} hint={s.description} pick={PATHS[s.key]} type={s.kind === 'number' ? 'number' : 'text'} disabled={disabled} value={value} placeholder={fallback === undefined ? undefined : show(fallback)} onChange={(v) => onChange(v === '' ? undefined : s.kind === 'number' ? Number(v) : v)} />
  );
}

/** A list of texts, one on each line. */
function Lines({ label, setting: s, value, disabled, onChange }: { label: string; setting: Setting; value: string[] | undefined; disabled: boolean; onChange: (value: unknown) => void }) {
  const typed = useTyped(value, (v) => (v ?? []).join('\n'), (text) => {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    return lines.length > 0 ? lines : undefined;
  }, onChange);
  return <Text label={label} hint={<>{s.description} One on each line.</>} long pick={PATHS[s.key]} disabled={disabled} value={typed.value} placeholder={Array.isArray(s.default) ? s.default.join('\n') : undefined} onChange={typed.change} />;
}

/** A setting with a shape of its own, as JSON. Only goes on when it can be read. Comments are kept,
 *  so it is the text of the file that is changed. */
function Json({ label, hint, value, source, placeholder, disabled, onChange }: { label: string; hint?: string; value: unknown; source?: string; placeholder?: unknown; disabled: boolean; onChange: (text: string | undefined) => void }) {
  const given = value === undefined ? '' : (source ?? JSON.stringify(value, null, 2));
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? given;
  const valid = !text.trim() || readJsonc(text) !== undefined;
  return (
    <details className="json-setting" open={typed !== null || undefined}>
      <summary><span className="label">{label}</span> <span className="hint">{value === undefined ? 'not set' : Array.isArray(value) ? `${value.length} ${value.length === 1 ? 'item' : 'items'}` : typeof value === 'object' && value ? `${Object.keys(value).length} ${Object.keys(value).length === 1 ? 'entry' : 'entries'}` : show(value)}</span></summary>
      {hint && <p className="hint">{hint}</p>}
      <textarea
        className="code"
        aria-label={label}
        rows={Math.min(18, Math.max(3, text.split('\n').length))}
        spellCheck={false}
        disabled={disabled}
        value={text}
        placeholder={placeholder === undefined ? undefined : JSON.stringify(placeholder, null, 2)}
        onChange={(e) => {
          const next = e.target.value;
          setTyped(next);
          // Until it can be read, it is only kept under the fingers.
          if (!next.trim()) {
            onChange(undefined);
          } else if (readJsonc(next) !== undefined) {
            onChange(next);
          }
        }}
        onBlur={() => valid && setTyped(null)}
      />
      {!valid && <p className="hint bad" role="alert">This is not valid JSON yet, so it is not used.</p>}
    </details>
  );
}
