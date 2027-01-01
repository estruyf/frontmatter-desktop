// What a field of a new page has in it already. The same words for every type that can have it.

import { useContext, useId } from 'react';
import { asList, choicesOf, optionsOf } from '../core/fields';
import type { Field, FieldType } from '../core/types';
import { TagInput } from './Fields';
import { FieldWorldContext } from './fieldWorld';
import { Select, Text } from './Form';

const LABEL = 'Starts with';
/** The types this has a control for. */
export const WITH_START: FieldType[] = ['string', 'slug', 'number', 'datetime', 'boolean', 'draft', 'choice', 'tags', 'categories', 'taxonomy', 'list', 'image', 'file'];

interface Props {
  field: Field;
  disabled: boolean;
  onChange: (value: unknown) => void;
}

export function StartsWith({ field: f, disabled, onChange }: Props) {
  const id = useId();
  const config = useContext(FieldWorldContext).site?.config;
  if (!config) {
    return null;
  }
  const shared = { label: LABEL, disabled };
  /** One of a few. What the file has is kept, also when it is none of them. */
  const one = (options: Array<[value: unknown, label: string]>, nothing = 'Nothing') => {
    const all: Array<[unknown, string]> = f.default === undefined || f.default === '' || options.some(([v]) => v === f.default) ? options : [...options, [f.default, String(f.default)]];
    return <Select {...shared} value={f.default === undefined ? '' : String(f.default)} options={[['', nothing], ...all.map(([v, l]): [string, string] => [String(v), l])]} onChange={(v) => onChange(v === '' ? undefined : all.find(([x]) => String(x) === v)![0])} />;
  };
  const several = (options: string[], free: boolean) => (
    <div className="field">
      <label htmlFor={id}>{LABEL}</label>
      <TagInput field={f} config={config} depth={0} value={f.default} disabled={disabled} onChange={onChange} id={id} options={options} free={free} limit={f.taxonomyLimit} />
    </div>
  );
  switch (f.type) {
    case 'datetime':
      return one([['{{now}}', 'The current date and time']]);
    case 'boolean':
      // Without anything it is off, so that is not written down.
      return one([[true, 'Yes']], 'No');
    case 'draft': {
      const { type, choices = [], invert } = config.draftField;
      return type === 'choice' ? one(choices.map((c) => [c, c])) : one([[!!invert, 'Published']], 'A draft');
    }
    case 'number':
      return <Text {...shared} type="number" value={f.default} placeholder="Nothing" onChange={(v) => onChange(v === '' ? undefined : Number(v))} />;
    case 'choice': {
      const choices = choicesOf(f, config).filter((c) => c.id);
      if (!f.multiple) {
        return one(choices.map((c) => [c.id, c.title || c.id]));
      }
      const chosen = asList(f.default);
      return choices.length === 0 ? null : (
        <fieldset className="picks">
          <legend>{LABEL}</legend>
          {choices.map((c) => (
            <label key={c.id}>
              <input type="checkbox" checked={chosen.includes(c.id)} disabled={disabled} onChange={(e) => {
                const next = e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id);
                onChange(next.length > 0 ? next : undefined);
              }} />
              {c.title || c.id}
            </label>
          ))}
        </fieldset>
      );
    }
    case 'tags': case 'categories': case 'taxonomy':
      return several(optionsOf(f, config), config.freeform);
    case 'list':
      return several([], true);
    case 'image': case 'file':
      return f.multiple ? several([], true) : <Text {...shared} code placeholder={f.type === 'image' ? 'Nothing, or such as /images/cover.png' : 'Nothing, or such as /files/menu.pdf'} value={f.default} onChange={(v) => onChange(v.trim() || undefined)} />;
    case 'string': case 'slug':
      return <Text {...shared} long={f.type === 'string' && !f.single && !f.format} value={f.default} placeholder="Nothing" onChange={(v) => onChange(v || undefined)} />;
    default:
      return null;
  }
}
