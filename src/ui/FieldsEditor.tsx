// The list of fields in a content type or a group of fields.

import type { JSONPath } from 'jsonc-parser';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { camel } from '../core/dataForm';
import { isImageName } from '../core/infer';
import { addTo, setAt, swapWithNext } from '../core/jsonc';
import { translatable } from '../core/translate';
import type { Choice, Field, FieldType, WhenClause } from '../core/types';
import { Extras, ItemButtons, Select, Switch, Text } from './Form';

const TYPES: Array<[FieldType, string]> = [
  ['string', 'Text'], ['number', 'Number'], ['datetime', 'Date'], ['boolean', 'Yes or no'], ['draft', 'Draft'], ['image', 'Image'], ['choice', 'Choice'], ['list', 'List of texts'],
  ['tags', 'Tags'], ['categories', 'Categories'], ['taxonomy', 'Other taxonomy'], ['fields', 'Group of fields'], ['slug', 'Slug'], ['heading', 'Heading in the form'], ['divider', 'Line in the form'],
];
export const typeTitle = (type: string) => TYPES.find(([t]) => t === type)?.[1] ?? type;

/** Settings that only mean something for some types; they go when the type changes. */
const OWN: Record<string, FieldType[]> = {
  single: ['string'], wysiwyg: ['string'], choices: ['choice'], multiple: ['choice', 'image'], numberOptions: ['number'], isPublishDate: ['datetime'], isModifiedDate: ['datetime'], dateFormat: ['datetime'],
  isPreviewImage: ['image'], imageSize: ['image'], taxonomyId: ['taxonomy'], taxonomyLimit: ['tags', 'categories', 'taxonomy'], singleValueAsString: ['tags', 'categories', 'taxonomy', 'list'], fields: ['fields'], default: [],
};
const KNOWN = ['title', 'name', 'type', 'description', 'default', 'required', 'hidden', 'when', 'single', 'choices', 'multiple', 'numberOptions', 'isPublishDate', 'isModifiedDate', 'isPreviewImage', 'imageSize', 'taxonomyId', 'taxonomyLimit', 'fields', 'translate'];
const OPERATORS: Array<[string, string]> = [
  ['eq', 'is'], ['neq', 'is not'], ['contains', 'contains'], ['notContains', 'does not contain'], ['startsWith', 'starts with'], ['endsWith', 'ends with'],
  ['gt', 'is more than'], ['gte', 'is at least'], ['lt', 'is less than'], ['lte', 'is at most'],
];

interface Props {
  fields: Field[];
  /** Where the list is in the settings. */
  path: JSONPath;
  /** Ids of the site's own taxonomies. */
  taxonomies: string[];
  /** For a site with more languages: the fields that are translated unless they say no. */
  translated?: string[];
  label?: string;
  disabled: boolean;
  onEdit: (change: (text: string) => string) => void;
  /** The field that is open is shown elsewhere, by who has this. */
  open?: number | null;
  onOpen?: (at: number | null) => void;
}

export function FieldsEditor(props: Props) {
  const { fields, path, label = 'Fields', disabled, onEdit } = props;
  const [own, setOwn] = useState<number | null>(null);
  const beside = !!props.onOpen;
  const open = beside ? props.open ?? null : own;
  const setOpen = props.onOpen ?? setOwn;
  const move = (i: number, by: -1 | 1) => {
    onEdit((t) => swapWithNext(t, path, by === 1 ? i : i - 1));
    setOpen(open === i ? i + by : open === i + by ? i : open);
  };
  return (
    <div className="stack" role="group" aria-label={label}>
      {fields.length > 0 && (
        <ul className="field-list">
          {fields.map((f, i) => (
            <li key={i} className={beside && open === i ? 'shown' : undefined}>
              <div className="row">
                <button type="button" className="grow field-name" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                  {open === i && !beside ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <strong>{f.title || f.name || 'New field'}</strong>
                  <span className="page-path">{f.type === 'divider' || f.type === 'heading' ? '' : f.name}</span>
                  <span className="muted">{typeTitle(f.type)}{f.required && ', required'}{f.hidden && ', hidden'}</span>
                </button>
                <ItemButtons
                  name={f.title || f.name || 'field'}
                  index={i}
                  count={fields.length}
                  disabled={disabled}
                  onMove={(by) => move(i, by)}
                  onDelete={() => (onEdit((t) => setAt(t, [...path, i], undefined)), setOpen(null))}
                />
              </div>
              {open === i && !beside && <FieldForm {...props} open={undefined} onOpen={undefined} field={f} path={[...path, i]} siblings={fields.filter((_, n) => n !== i)} />}
            </li>
          ))}
        </ul>
      )}
      <div>
        <button type="button" className="button" disabled={disabled} onClick={() => (onEdit((t) => addTo(t, path, { title: '', name: '', type: 'string', single: true })), setOpen(fields.length))}>
          <Plus size={14} /> Add a field
        </button>
      </div>
    </div>
  );
}

export function FieldForm({ field: f, path, siblings, taxonomies, translated, disabled, onEdit }: Omit<Props, 'fields'> & { field: Field; siblings: Field[] }) {
  // The name follows the title until someone chooses it, and never for a field that has pages.
  const [follow, setFollow] = useState(!f.name && !f.title);
  const set = (key: string, value: unknown) => onEdit((t) => setAt(t, [...path, ...key.split('.')], value));
  const setSize = (side: 'width' | 'height', v: string) => {
    const next = { ...f.imageSize, [side]: Number(v) >= 1 ? Math.round(Number(v)) : undefined };
    set('imageSize', next.width || next.height ? next : undefined);
  };
  const text = (key: string) => (v: string) => set(key, v || undefined);
  const flag = (key: string) => (on: boolean) => set(key, on || undefined);
  const types = TYPES.filter(([t]) => t !== 'taxonomy' || taxonomies.length > 0 || f.type === t);
  const plain = f.type === 'divider' || f.type === 'heading';

  const changeType = (type: FieldType) =>
    onEdit((t) => {
      let next = setAt(t, [...path, 'type'], type);
      for (const key of Object.keys(f)) {
        if (OWN[key] && !OWN[key].includes(type)) {
          next = setAt(next, [...path, key], undefined);
        }
      }
      if (type === 'divider' || type === 'heading') {
        next = setAt(next, [...path, 'name'], f.name || type);
        next = setAt(next, [...path, 'required'], undefined);
      } else if (type === 'draft' && !f.name) {
        next = setAt(next, [...path, 'name'], 'draft');
      } else if (type === 'fields') {
        next = setAt(next, [...path, 'fields'], []);
      } else if (type === 'choice') {
        next = setAt(next, [...path, 'choices'], []);
      }
      return next;
    });

  return (
    <div className="field-form">
      <div className="pair">
        <Text
          label="Title"
          value={f.title}
          disabled={disabled}
          onChange={(v) => {
            onEdit((t) => {
              const next = setAt(t, [...path, 'title'], v);
              return follow && !plain ? setAt(next, [...path, 'name'], camel(v)) : next;
            });
          }}
        />
        {!plain && <Text label="Name in the page" code value={f.name} disabled={disabled} onChange={(v) => (setFollow(false), set('name', v.trim()))} />}
        <Select label="Type" value={f.type} disabled={disabled} options={types.some(([t]) => t === f.type) ? types : [[f.type, typeTitle(f.type)], ...types]} onChange={(v) => changeType(v as FieldType)} />
        <Text label="Explanation" placeholder="Shown under the field" value={f.description} disabled={disabled} onChange={text('description')} />
      </div>

      {f.type === 'choice' && <Choices choices={f.choices ?? []} path={[...path, 'choices']} disabled={disabled} onEdit={onEdit} />}
      {f.type === 'fields' && !f.fieldGroup && <FieldsEditor fields={f.fields ?? []} path={[...path, 'fields']} label={`Fields in ${f.title || f.name}`} taxonomies={taxonomies} translated={translated && []} disabled={disabled} onEdit={onEdit} />}
      <div className="pair">
        {f.type === 'taxonomy' && <Select label="Taxonomy" value={f.taxonomyId ?? ''} disabled={disabled} options={[['', 'Choose…'], ...taxonomies.map((t): [string, string] => [t, t])]} onChange={text('taxonomyId')} />}
        {f.type === 'datetime' && (
          <Select
            label="Used as"
            value={f.isPublishDate ? 'publish' : f.isModifiedDate ? 'modified' : ''}
            disabled={disabled}
            options={[['', 'Just a date'], ['publish', 'Publishing date'], ['modified', 'Date of the last change']]}
            onChange={(v) =>
              onEdit((t) => setAt(setAt(t, [...path, 'isPublishDate'], v === 'publish' || undefined), [...path, 'isModifiedDate'], v === 'modified' || undefined))
            }
          />
        )}
        {['string', 'slug', 'number'].includes(f.type) && (
          <Text label="Starts with" type={f.type === 'number' ? 'number' : 'text'} value={f.default} disabled={disabled} placeholder="Nothing" onChange={(v) => set('default', v === '' ? undefined : f.type === 'number' ? Number(v) : v)} />
        )}
        {f.type === 'choice' && !f.multiple && (
          <Select label="Starts with" value={String(f.default ?? '')} disabled={disabled} options={[['', 'Nothing'], ...(f.choices ?? []).filter((c) => idOf(c)).map((c): [string, string] => [idOf(c), typeof c === 'string' ? c : c.title])]} onChange={text('default')} />
        )}
        {f.type === 'number' && (
          <>
            <Text label="Lowest" type="number" value={f.numberOptions?.min} disabled={disabled} onChange={(v) => set('numberOptions.min', v === '' ? undefined : Number(v))} />
            <Text label="Highest" type="number" value={f.numberOptions?.max} disabled={disabled} onChange={(v) => set('numberOptions.max', v === '' ? undefined : Number(v))} />
          </>
        )}
        {f.type === 'image' && (
          <>
            <Text label="Width, in pixels" type="number" placeholder="Any" value={f.imageSize?.width} disabled={disabled} onChange={(v) => setSize('width', v)} />
            <Text label="Height, in pixels" type="number" placeholder="Any" value={f.imageSize?.height} disabled={disabled} onChange={(v) => setSize('height', v)} />
          </>
        )}
        {['tags', 'categories', 'taxonomy'].includes(f.type) && <Text label="At most" type="number" placeholder="Any number" value={f.taxonomyLimit} disabled={disabled} onChange={(v) => set('taxonomyLimit', v === '' ? undefined : Number(v))} />}
      </div>
      {f.type === 'image' && <p className="hint">An image that is added here gets this size, such as 1200 × 630 for a cover. If its shape is different, the writer chooses which part to keep. With only a width or a height, it keeps its shape.</p>}

      <div className="switches">
        {!plain && f.type !== 'boolean' && f.type !== 'draft' && f.type !== 'fields' && <Switch label="Required" checked={!!f.required} disabled={disabled} onChange={flag('required')} />}
        {f.type === 'string' && <Switch label="One line" checked={!!f.single} disabled={disabled} onChange={flag('single')} />}
        {f.type === 'number' && <Switch label="With decimals" checked={!!f.numberOptions?.isDecimal} disabled={disabled} onChange={flag('numberOptions.isDecimal')} />}
        {f.type === 'datetime' && <Switch label="Start with the current time" checked={f.default === '{{now}}'} disabled={disabled} onChange={(on) => set('default', on ? '{{now}}' : undefined)} />}
        {f.type === 'boolean' && <Switch label="Starts on" checked={f.default === true} disabled={disabled} onChange={flag('default')} />}
        {(f.type === 'choice' || f.type === 'image') && <Switch label="More than one" checked={!!f.multiple} disabled={disabled} onChange={flag('multiple')} />}
        {f.type === 'image' && <Switch label="Picture of the page in lists" checked={!!f.isPreviewImage} disabled={disabled} onChange={flag('isPreviewImage')} />}
        {!plain && <Switch label="Hidden in the form" checked={!!f.hidden} disabled={disabled} onChange={flag('hidden')} />}
        {translated && translatable(f.type) && <Switch label="Translated with the page" checked={translated.includes(f.name) ? f.translate !== false : !!f.translate} disabled={disabled} onChange={(on) => set('translate', on === translated.includes(f.name) ? undefined : on)} />}
      </div>
      {siblings.some((s) => s.name) && <Condition when={f.when} siblings={siblings} disabled={disabled} onChange={(w) => set('when', w)} />}
      <Extras value={f} known={f.type === 'fields' && f.fieldGroup ? KNOWN.filter((k) => k !== 'fields') : KNOWN} />
      {f.type === 'string' && isImageName(f.name) && <p className="hint">This looks like an image. Choose the type “Image” to pick one from the site.</p>}
    </div>
  );
}

const idOf = (c: string | Choice) => (typeof c === 'string' ? c : String(c.id));

function Choices({ choices, path, disabled, onEdit }: { choices: Array<string | Choice>; path: JSONPath; disabled: boolean; onEdit: Props['onEdit'] }) {
  return (
    <fieldset>
      <legend>Choices</legend>
      {choices.map((c, i) => {
        const [id, title] = typeof c === 'string' ? [c, ''] : [String(c.id), c.title ?? ''];
        const put = (nextId: string, nextTitle: string) => onEdit((t) => setAt(t, [...path, i], nextTitle ? { id: nextId, title: nextTitle } : nextId));
        return (
          <div key={i} className="row">
            <input aria-label={`Choice ${i + 1}`} placeholder="Value in the page" value={id} disabled={disabled} onChange={(e) => put(e.target.value, title)} />
            <input aria-label={`Text of choice ${i + 1}`} placeholder="Shown as (optional)" value={title} disabled={disabled} onChange={(e) => put(id, e.target.value)} />
            <ItemButtons name={`choice ${i + 1}`} index={i} count={choices.length} disabled={disabled} onDelete={() => onEdit((t) => setAt(t, [...path, i], undefined))} />
          </div>
        );
      })}
      <button type="button" className="button" disabled={disabled} onClick={() => onEdit((t) => addTo(t, path, ''))}><Plus size={14} /> Add a choice</button>
    </fieldset>
  );
}

function Condition({ when, siblings, disabled, onChange }: { when?: WhenClause; siblings: Field[]; disabled: boolean; onChange: (when: WhenClause | undefined) => void }) {
  const ref = siblings.find((s) => s.name === when?.fieldRef);
  const yesNo = ref?.type === 'boolean' || ref?.type === 'draft';
  const choices = ref?.type === 'choice' ? (ref.choices ?? []).map(idOf) : null;
  const named = siblings.filter((s) => s.name && s.type !== 'heading' && s.type !== 'divider' && s.type !== 'fields');
  const operators = OPERATORS.some(([o]) => o === when?.operator) || !when ? OPERATORS : [...OPERATORS, [when.operator, when.operator] as [string, string]];
  const start = (name: string): WhenClause => {
    const next = siblings.find((s) => s.name === name)!;
    return { fieldRef: name, operator: 'eq', value: next.type === 'boolean' || next.type === 'draft' ? true : next.type === 'number' ? 0 : next.type === 'choice' ? (next.choices ?? []).map(idOf)[0] ?? '' : '' };
  };
  return (
    <div className="pair three">
      <Select
        label="Show only when"
        value={when?.fieldRef ?? ''}
        disabled={disabled}
        options={[['', 'Always shown'], ...named.map((s): [string, string] => [s.name, s.title || s.name]), ...(when && !named.some((s) => s.name === when.fieldRef) ? [[when.fieldRef, `${when.fieldRef} (missing)`] as [string, string]] : [])]}
        onChange={(v) => onChange(v ? start(v) : undefined)}
      />
      {when && <Select label="Comparison" value={when.operator} disabled={disabled} options={yesNo ? operators.slice(0, 2) : operators} onChange={(v) => onChange({ ...when, operator: v })} />}
      {when && (yesNo ? (
        <Select label="Value" value={String(when.value)} disabled={disabled} options={[['true', 'Yes'], ['false', 'No']]} onChange={(v) => onChange({ ...when, value: v === 'true' })} />
      ) : (
        <Text label="Value" type={ref?.type === 'number' ? 'number' : 'text'} options={choices ?? undefined} value={when.value} disabled={disabled} onChange={(v) => onChange({ ...when, value: ref?.type === 'number' ? Number(v) : v })} />
      ))}
    </div>
  );
}
