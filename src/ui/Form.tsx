// The controls the settings screens are made of.

import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { plainPath } from '../core/settings';
import { type PickOptions, usePickButton } from './pick';
import { useTyped } from './typed';

interface Base {
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
}

interface TextProps extends Base {
  value: unknown;
  placeholder?: string;
  /** Values to choose from, next to typing one. */
  options?: string[];
  type?: 'text' | 'number' | 'url';
  long?: boolean;
  code?: boolean;
  /** It is a path: with a button to choose it. `write`: how the setting has it. */
  pick?: PickOptions & { write?: (path: string) => string };
  onChange: (value: string) => void;
}

export function Text(props: TextProps) {
  return props.type === 'number' ? <NumberText {...props} /> : <PlainText {...props} />;
}

function NumberText(props: TextProps) {
  const given = props.value === undefined || props.value === null || props.value === '' ? undefined : Number(props.value);
  const { value, change, leave } = useTyped<number | undefined>(given, (v) => (v === undefined ? '' : String(v)), (t) => (t.trim() === '' ? undefined : Number(t)), (v) => props.onChange(v === undefined ? '' : String(v)));
  return <PlainText {...props} type="text" inputMode="decimal" value={value} onChange={change} onLeave={leave} />;
}

function PlainText({ inputMode, onLeave, label, hint, disabled, value, placeholder, options, type = 'text', long, code, pick, onChange }: TextProps & { inputMode?: 'decimal'; onLeave?: () => void }) {
  const id = useId();
  const lines = long ? String(value ?? '').split('\n').filter(Boolean) : [];
  const { button, problem } = usePickButton(pick ?? { kind: 'file' }, plainPath(long ? lines.at(-1) : value), (path) => {
    const next = pick?.write?.(path) ?? path;
    // A list gets one more line.
    onChange(long ? [...lines.filter((l) => l !== next), next].join('\n') : next);
  }, disabled);
  const common = { id, value: value === undefined || value === null ? '' : String(value), placeholder, disabled, className: code ? 'code' : undefined };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {long ? (
        <textarea {...common} rows={3} spellCheck={!code} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <div className={pick && button ? 'row with-pick' : 'contents'}>
          <input {...common} type={type} inputMode={inputMode} onBlur={onLeave} list={options && `${id}-options`} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
          {pick && button}
        </div>
      )}
      {pick && long && button && <div>{button}</div>}
      {pick && problem}
      {options && <datalist id={`${id}-options`}>{options.map((o) => <option key={o} value={o} />)}</datalist>}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** A folder, which is cleaned up in the settings but not under someone's fingers. */
export function PathText({ value, onChange, ...rest }: Omit<TextProps, 'code' | 'long' | 'type' | 'pick'>) {
  const [typed, setTyped] = useState('');
  return <Text {...rest} code pick={{ kind: 'folder' }} value={plainPath(typed) === plainPath(value) ? typed || plainPath(value) : plainPath(value)} onChange={(v) => (setTyped(v), onChange(plainPath(v)))} />;
}

export function Switch({ label, hint, disabled, checked, onChange }: Base & { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="field">
      <label className="switch">
        <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span>{label}</span>
      </label>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function Select({ label, hint, disabled, value, options, onChange }: Base & { value: string; options: Array<[value: string, label: string]>; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

/** Move an item up or down, and delete it. */
export function ItemButtons({ name, index, count, disabled, onMove, onDelete }: { name: string; index: number; count: number; disabled: boolean; onMove?: (by: -1 | 1) => void; onDelete: () => void }) {
  return (
    <span className="item-buttons">
      {onMove && <button type="button" className="ghost" aria-label={`Move ${name} up`} title="Move up" disabled={disabled || index === 0} onClick={() => onMove(-1)}><ArrowUp size={16} /></button>}
      {onMove && <button type="button" className="ghost" aria-label={`Move ${name} down`} title="Move down" disabled={disabled || index === count - 1} onClick={() => onMove(1)}><ArrowDown size={16} /></button>}
      <button type="button" className="ghost" aria-label={`Delete ${name}`} title="Delete" disabled={disabled} onClick={onDelete}><Trash2 size={16} /></button>
    </span>
  );
}

/** Settings in the file that have no control here. */
export function Extras({ value, known }: { value: object; known: string[] }) {
  const rest = Object.entries(value).filter(([k]) => !known.includes(k));
  return rest.length === 0 ? null : (
    <div className="locked">
      <pre>{rest.map(([k, v]) => `${k}: ${JSON.stringify(v, null, 2)}`).join('\n')}</pre>
      <p className="hint">Also in the file, and left as it is. Change it in VS Code.</p>
    </div>
  );
}

/** Lines of a file that a save changes. */
export function Diff({ lines }: { lines: Array<{ sign: string; text: string }> }) {
  return (
    <pre className="result diff">
      {lines.map((l, i) => <span key={i} className={l.sign === '+' ? 'added' : l.sign === '-' ? 'removed' : undefined}>{l.sign} {l.text}{'\n'}</span>)}
    </pre>
  );
}
