// The parts of a field in the settings that point at something else of the site: blocks, pages,
// data and files. And the rule for what a writer may type.

import { CircleCheck, CircleX } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import { readData } from '../core/data';
import { breaksRule, PRESETS, presetOf, regexOf, type TextRule, withRule } from '../core/fieldRules';
import type { DataFile, Field } from '../core/types';
import { getPage } from './api';
import { FieldWorldContext } from './fieldWorld';
import { Select, Switch, Text } from './Form';
import { useTyped } from './typed';

interface Props {
  field: Field;
  disabled: boolean;
  set: (key: string, value: unknown) => void;
}

const ToBlocks = ({ none }: { none: boolean }) => {
  const { toBlocks } = useContext(FieldWorldContext);
  return <p className="hint">{none ? 'There are no blocks yet.' : 'The fields of a block are made in one place, for every field that uses it.'} {toBlocks && <button type="button" className="link" onClick={toBlocks}>{none ? 'Make one under “Blocks”' : 'Change them under “Blocks”'}</button>}</p>;
};

/** Which kinds of blocks a writer can add. */
export function BlockKinds({ field, disabled, set }: Props) {
  const { groups } = useContext(FieldWorldContext);
  const chosen = [field.fieldGroup ?? []].flat();
  const all = [...groups, ...chosen.filter((id) => !groups.some((g) => g.id === id)).map((id) => ({ id, title: `${id} (not found)` }))];
  return (
    <div className="field" role="group" aria-label="Kinds of blocks">
      <span className="label">Kinds of blocks a writer can add</span>
      {all.length > 0 && (
        <div className="checks">
          {all.map((g) => <label key={g.id}><input type="checkbox" checked={chosen.includes(g.id)} disabled={disabled} onChange={(e) => set('fieldGroup', e.target.checked ? [...chosen, g.id] : chosen.filter((id) => id !== g.id))} /> {g.title}</label>)}
        </div>
      )}
      <ToBlocks none={all.length === 0} />
    </div>
  );
}

/** Take the fields of one block. `own`: what it is without one. */
export function FromBlock({ field, disabled, own, onChoose }: Omit<Props, 'set'> & { own: string; onChoose: (id: string) => void }) {
  const { groups } = useContext(FieldWorldContext);
  const now = [field.fieldGroup ?? []].flat()[0] ?? '';
  return (
    <>
      <Select label="Its fields" value={now} disabled={disabled} options={[['', own], ...groups.map((g): [string, string] => [g.id, `Those of “${g.title}”`]), ...(now && !groups.some((g) => g.id === now) ? [[now, `${now} (not found)`] as [string, string]] : [])]} onChange={onChoose} />
      {(now || field.type === 'fieldCollection') && <ToBlocks none={groups.length === 0} />}
    </>
  );
}

export function PageChoice({ field: f, disabled, set }: Props) {
  const { types } = useContext(FieldWorldContext);
  const name = f.contentTypeName ?? '';
  return (
    <>
      <div className="pair">
        <Select label="Which pages" value={name} disabled={disabled} options={[['', 'All pages'], ...types.map((t): [string, string] => [t, `Only “${t}”`]), ...(name && !types.includes(name) ? [[name, `${name} (not found)`] as [string, string]] : [])]} onChange={(v) => set('contentTypeName', v || undefined)} />
        <Select label="Kept in the page" value={f.contentTypeValue ?? 'path'} disabled={disabled} options={[['path', 'Where its file is'], ['slug', 'Its slug, the end of its address']]} hint="Your site decides which of the two it needs." onChange={(v) => set('contentTypeValue', v)} />
      </div>
      <Switch label="Only pages in the same language" checked={f.sameContentLocale !== false} disabled={disabled} onChange={(on) => set('sameContentLocale', on ? undefined : false)} />
    </>
  );
}

/** What the entries of a data file have: from its form, or else from what is in it. */
function useKeys(file: DataFile | undefined): string[] {
  const { site } = useContext(FieldWorldContext);
  const schema = file?.schema?.properties ?? file?.schema?.items?.properties;
  const known = schema ? Object.keys(schema) : null;
  const [found, setFound] = useState<string[]>([]);
  useEffect(() => {
    setFound([]);
    if (!site || !file || known) {
      return;
    }
    let current = true;
    getPage(site, file.file).then(({ text }) => {
      const { value } = readData(text, file);
      const entries = (Array.isArray(value) ? value : [value]).filter((e): e is Record<string, unknown> => !!e && typeof e === 'object');
      current && setFound([...new Set(entries.slice(0, 50).flatMap((e) => Object.keys(e).filter((k) => typeof e[k] !== 'object')))]); // eslint-disable-line @typescript-eslint/no-unused-expressions
    }, () => {});
    return () => {
      current = false;
    };
  }, [site?.repo, file?.file]); // eslint-disable-line react-hooks/exhaustive-deps
  return known ?? found;
}

export function DataChoice({ field: f, disabled, set }: Props) {
  const { site } = useContext(FieldWorldContext);
  const files = site?.config.dataFiles ?? [];
  const file = files.find((d) => d.id === f.dataFileId);
  const keys = useKeys(file);
  const more = f.dataFileAdditionalFields ?? [];
  const rest = [...new Set([...keys, ...more])].filter((k) => k !== f.dataFileKey);
  const choose = (label: string, key: 'dataFileKey' | 'dataFileValue', none: string, hint: string) => {
    const now = f[key] ?? '';
    return <Select label={label} value={now} disabled={disabled || !file} hint={hint} options={[['', none], ...keys.map((k): [string, string] => [k, k]), ...(now && !keys.includes(now) ? [[now, now] as [string, string]] : [])]} onChange={(v) => set(key, v || undefined)} />;
  };
  return (
    <>
      {files.length === 0 && <p className="hint">This site has no data files yet. Make one under “Site data”.</p>}
      <div className="pair">
        <Select label="Data file" value={f.dataFileId ?? ''} disabled={disabled} options={[['', 'Choose…'], ...files.map((d): [string, string] => [d.id, d.title]), ...(f.dataFileId && !file ? [[f.dataFileId, `${f.dataFileId} (not found)`] as [string, string]] : [])]} onChange={(v) => set('dataFileId', v || undefined)} />
        {choose('Kept in the page', 'dataFileKey', 'Choose…', 'Something that is different for each entry, such as its id.')}
        {choose('Shown to the writer', 'dataFileValue', 'The same', 'Such as its name.')}
      </div>
      {file && f.dataFileKey && rest.length > 0 && (
        <div className="field" role="group" aria-label="Also kept in the page">
          <span className="label">Also kept in the page</span>
          <div className="checks">
            {rest.map((k) => <label key={k}><input type="checkbox" checked={more.includes(k)} disabled={disabled} onChange={(e) => { const next = e.target.checked ? [...more, k] : more.filter((m) => m !== k); set('dataFileAdditionalFields', next.length > 0 ? next : undefined); }} /> {k}</label>)}
          </div>
          <p className="hint">With one of these the page gets a group, with “{f.dataFileKey}” and what you choose here. It is a copy: a later change of the data does not change the page.</p>
        </div>
      )}
    </>
  );
}

/** Which forms the records of a field can have. Without one, a writer types JSON. */
export function RecordForms({ field, disabled, set }: Props) {
  const { site } = useContext(FieldWorldContext);
  const chosen = [field.dataType ?? []].flat();
  const known = site?.config.dataTypes ?? [];
  const all = [...known.map((t) => ({ id: t.id, title: t.schema.title || t.id })), ...chosen.filter((id) => !known.some((t) => t.id === id)).map((id) => ({ id, title: `${id} (not found)` }))];
  return (
    <div className="field" role="group" aria-label="Forms for its records">
      <span className="label">Forms for its records</span>
      {all.length > 0 && (
        <div className="checks">
          {all.map((t) => <label key={t.id}><input type="checkbox" checked={chosen.includes(t.id)} disabled={disabled} onChange={(e) => { const next = e.target.checked ? [...chosen, t.id] : chosen.filter((id) => id !== t.id); set('dataType', next.length > 0 ? next : undefined); }} /> {t.title}</label>)}
        </div>
      )}
      <p className="hint">{all.length === 0 ? 'This site has no forms for data that can be used again (frontMatter.data.types), so writers get a box for JSON. For a list with fields that you make here, choose “List of groups”.' : 'A writer adds as many records as needed, each with one of these forms. Choose none for a box with JSON.'}</p>
    </div>
  );
}

export function FileKinds({ field, disabled, set }: Props) {
  const typed = useTyped<string[] | undefined>(field.fileExtensions, (v) => (v ?? []).join(', '), (text) => {
    const list = text.split(/[\s,]+/).map((t) => t.replace(/^[.*]+/, '').toLowerCase()).filter(Boolean);
    return list.length > 0 ? list : undefined;
  }, (v) => set('fileExtensions', v));
  return <Text label="Only these kinds of files" placeholder="Any, or such as pdf, zip" value={typed.value} disabled={disabled} onChange={typed.change} />;
}

/** What a writer may type. The usual rules by name, and a pattern for who knows how. */
export function RuleEditor({ field, disabled, set }: Props) {
  const rule = field.validation;
  const preset = presetOf(rule);
  const [own, setOwn] = useState(!!rule?.pattern && !preset);
  const [sample, setSample] = useState('');
  const change = (next: Partial<TextRule>) => set('validation', withRule(field, next));
  const count = (key: 'minLength' | 'maxLength') => (v: string) => change({ [key]: Number(v) >= 1 ? Math.round(Number(v)) : undefined });
  const wrong = sample ? breaksRule(rule, sample) : null;
  const broken = own && !!rule?.pattern && !regexOf(rule.pattern);
  return (
    <details className="rule" open={!!rule || undefined}>
      <summary>Check what is typed{rule && <span className="hint"> {preset?.label ?? (rule.pattern ? 'My own pattern' : 'Its length')}</span>}</summary>
      <div className="stack">
        <div className="pair">
          <Select
            label="It should be" value={own ? 'own' : preset?.id ?? ''} disabled={disabled}
            options={[['', 'Anything'], ...PRESETS.map((p): [string, string] => [p.id, p.label]), ['own', 'My own pattern']]}
            onChange={(v) => {
              setOwn(v === 'own');
              if (v !== 'own') {
                // A message for another rule says the wrong thing.
                change({ pattern: PRESETS.find((p) => p.id === v)?.pattern, message: PRESETS.find((p) => p.id === v)?.message });
              }
            }}
          />
          {own && <Text label="Pattern" code value={rule?.pattern} placeholder="[A-Z]{2}-[0-9]+" disabled={disabled} hint={broken ? <span className="bad" role="alert">This pattern can’t be read, so nothing is checked.</span> : 'A regular expression that the whole text has to fit.'} onChange={(v) => change({ pattern: v || undefined })} />}
          <Text label="At least, in characters" type="number" placeholder="Any" value={rule?.minLength} disabled={disabled} onChange={count('minLength')} />
          <Text label="At most, in characters" type="number" placeholder="Any" value={rule?.maxLength} disabled={disabled} onChange={count('maxLength')} />
        </div>
        {rule?.pattern && <Text label="What the writer reads when it is not right" value={rule.message} placeholder="This is not written the way your site asks for." disabled={disabled} onChange={(v) => change({ message: v || undefined })} />}
        {rule && (
          <div>
            <Text label="Try it" value={sample} placeholder={preset?.example ?? 'Type something'} onChange={setSample} />
            {sample && !broken && <p className={wrong ? 'hint bad row' : 'hint row'} role="status">{wrong ? <CircleX size={15} aria-hidden /> : <CircleCheck size={15} aria-hidden />} {wrong ?? 'This is fine.'}</p>}
          </div>
        )}
        <p className="hint">It is said at the field and in the check of the page. A page can still be saved. Only this app looks at it, not the extension for VS Code.</p>
      </div>
    </details>
  );
}
