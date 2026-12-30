// The list of fields in a content type or a group of fields.

import type { JSONPath } from 'jsonc-parser';
import { ChevronDown, ChevronRight, GripVertical, MoreHorizontal, Plus } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { camel } from '../core/dataForm';
import { formatDate } from '../core/dates';
import { isImageName } from '../core/infer';
import { WITH_RULES } from '../core/fieldRules';
import { isOwnList } from '../core/fields';
import { copyOf, FIELD_SETS, newInSet } from '../core/fieldSets';
import { addTo, moveItem, setAt } from '../core/jsonc';
import { TYPES as CONTENT_TYPES } from '../core/settings';
import { translatable } from '../core/translate';
import type { Choice, Field, FieldType, WhenClause } from '../core/types';
import { BlockKinds, DataChoice, FileKinds, FromBlock, RecordForms, PageChoice, RuleEditor } from './FieldLinks';
import { MANY } from './Combo';
import { type FieldList, FieldWorldContext } from './fieldWorld';
import { Extras, ItemButtons, Select, Switch, Text } from './Form';

/** What someone chooses as the type. Some are one of the types with a setting, so that the extension knows the field too. */
type Kind = FieldType | 'string:url' | 'string:color' | 'block:fields';
const TYPES: Array<[Kind, string]> = [
  ['string', 'Text'], ['number', 'Number'], ['datetime', 'Date'], ['boolean', 'Yes or no'], ['draft', 'Draft'], ['image', 'Image'], ['choice', 'Choice'], ['list', 'List of texts'], ['string:url', 'Web address'], ['string:color', 'Color'],
  ['tags', 'Tags'], ['categories', 'Categories'], ['taxonomy', 'Other taxonomy'], ['fields', 'Group of fields'], ['block:fields', 'List of groups'], ['block', 'Blocks'], ['fieldCollection', 'Fields of a block'], ['contentRelationship', 'Another page'], ['dataFile', 'Entry of a data file'], ['file', 'File'], ['slug', 'Slug'], ['json', 'Records or JSON'], ['customField', 'Field of your own script'], ['heading', 'Heading in the form'], ['divider', 'Line in the form'],
];
const kindOf = (f: Field): Kind => (f.type === 'string' && (f.format === 'url' || f.format === 'color') ? `string:${f.format}` : isOwnList(f) ? 'block:fields' : f.type);
const typeTitle = (type: string) => TYPES.find(([t]) => t === type)?.[1] ?? type;

/** Settings that only mean something for some types; they go when the type changes. */
const OWN: Record<string, FieldType[]> = {
  single: ['string'], wysiwyg: ['string'], format: ['string'], choices: ['choice'], searchable: ['choice'], freeform: ['choice'], multiple: ['choice', 'image', 'contentRelationship', 'dataFile', 'file'], numberOptions: ['number'], isPublishDate: ['datetime'], isModifiedDate: ['datetime'], dateFormat: ['datetime'],
  isPreviewImage: ['image'], imageSize: ['image'], taxonomyId: ['taxonomy'], taxonomyLimit: ['tags', 'categories', 'taxonomy'], singleValueAsString: ['tags', 'categories', 'taxonomy', 'list'], fields: ['fields', 'block'], default: [],
  fieldGroup: [], dataFileAdditionalFields: ['dataFile'], dataType: ['json'], editable: ['slug'], encodeEmoji: ['string'], contentTypeName: ['contentRelationship'], contentTypeValue: ['contentRelationship'], sameContentLocale: ['contentRelationship'], dataFileId: ['dataFile'], dataFileKey: ['dataFile'], dataFileValue: ['dataFile'],
  fileExtensions: ['file'], customType: ['customField'], validation: WITH_RULES,
};
const KNOWN = ['title', 'name', 'type', 'description', 'default', 'required', 'hidden', 'when', 'single', 'choices', 'multiple', 'numberOptions', 'isPublishDate', 'isModifiedDate', 'isPreviewImage', 'imageSize', 'taxonomyId', 'taxonomyLimit', 'fields', 'translate', 'fieldGroup', 'contentTypeName', 'contentTypeValue', 'sameContentLocale', 'dataFileId', 'dataFileKey', 'dataFileValue', 'fileExtensions', 'customType', 'validation', 'wysiwyg', 'format', 'searchable', 'freeform', 'dateFormat', 'singleValueAsString', 'dataType', 'dataFileAdditionalFields', 'editable', 'encodeEmoji'];
/** Not something a writer fills in. */
const isPlain = (type: FieldType) => type === 'divider' || type === 'heading' || type === 'fieldCollection';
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
  const { lists, edit } = useContext(FieldWorldContext);
  const [dragged, setDragged] = useState<number | null>(null);
  /** Between which fields it would end up. */
  const [gap, setGap] = useState<number | null>(null);
  const [said, setSaid] = useState('');
  const move = (from: number, to: number) => {
    if (from !== to) {
      onEdit((t) => moveItem(t, path, from, to));
      // The one that is open stays open, wherever it goes.
      setOpen(open === null ? null : open === from ? to : open > from && open <= to ? open - 1 : open < from && open >= to ? open + 1 : open);
    }
  };
  const drop = () => {
    if (dragged !== null && gap !== null) {
      move(dragged, gap > dragged ? gap - 1 : gap);
    }
    setDragged(null);
    setGap(null);
  };
  const duplicate = (i: number) => {
    onEdit((t) => moveItem(addTo(t, path, copyOf(fields[i], fields)), path, fields.length, i + 1));
    setOpen(i + 1);
    setSaid('');
  };
  const copyTo = (f: Field, list: FieldList) => {
    edit((t) => addTo(t, list.path, copyOf(f, list.fields)), list.file);
    setSaid(`“${f.title || f.name}” is in “${list.title}” too now.`);
  };
  const others = lists.filter((l) => l.path.join('\n') !== path.slice(0, 3).join('\n'));
  const sets = FIELD_SETS.map((s) => ({ ...s, add: newInSet(s, fields) })).filter((s) => s.add.length > 0);
  return (
    <div className="stack" role="group" aria-label={label}>
      {fields.length > 0 && (
        <ul className="field-list">
          {fields.map((f, i) => (
            <li
              key={i}
              className={[beside && open === i && 'shown', dragged === i && 'dragged', dragged !== null && gap === i && 'before', dragged !== null && gap === fields.length && i === fields.length - 1 && 'after'].filter(Boolean).join(' ') || undefined}
              onDragOver={(e) => {
                // Only a field of this list.
                if (dragged !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  const { top, height } = e.currentTarget.getBoundingClientRect();
                  setGap(e.clientY > top + height / 2 ? i + 1 : i);
                }
              }}
              onDrop={(e) => {
                if (dragged !== null) {
                  e.preventDefault();
                  e.stopPropagation();
                  drop();
                }
              }}
            >
              <div className="row">
                {!disabled && fields.length > 1 && (
                  <span
                    className="block-handle" title="Drag to another place" aria-hidden draggable
                    onDragStart={(e) => {
                      e.stopPropagation();
                      e.dataTransfer.effectAllowed = 'move';
                      // Some browsers only drag something that has data.
                      e.dataTransfer.setData('application/x-frontmatter-field', '');
                      e.dataTransfer.setDragImage(e.currentTarget.closest('li')!, 12, 12);
                      setDragged(i);
                    }}
                    onDragEnd={() => (setDragged(null), setGap(null))}
                  ><GripVertical size={15} /></span>
                )}
                <button type="button" className="grow field-name" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                  {open === i && !beside ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <strong>{f.title || f.name || 'New field'}</strong>
                  <span className="page-path">{isPlain(f.type) ? '' : f.name}</span>
                  <span className="muted">{typeTitle(kindOf(f))}{f.required && ', required'}{f.hidden && ', hidden'}</span>
                </button>
                <Copies name={f.title || f.name || 'field'} disabled={disabled} lists={others} onDuplicate={() => duplicate(i)} onCopy={(l) => copyTo(f, l)} />
                <ItemButtons
                  name={f.title || f.name || 'field'}
                  index={i}
                  count={fields.length}
                  disabled={disabled}
                  onMove={(by) => move(i, i + by)}
                  onDelete={() => (onEdit((t) => setAt(t, [...path, i], undefined)), setOpen(null))}
                />
              </div>
              {open === i && !beside && <FieldForm {...props} open={undefined} onOpen={undefined} field={f} path={[...path, i]} siblings={fields.filter((_, n) => n !== i)} />}
            </li>
          ))}
        </ul>
      )}
      <div className="row wrap">
        <button type="button" className="button" disabled={disabled} onClick={() => (onEdit((t) => addTo(t, path, { title: '', name: '', type: 'string', single: true })), setOpen(fields.length))}>
          <Plus size={14} /> Add a field
        </button>
        {!disabled && sets.length > 0 && (
          <RowMenu className="block-picker" label="Add a set of fields" summary={<><Plus size={14} aria-hidden /> Add a set</>}>
            {(close) => sets.map((s) => (
              <button key={s.id} type="button" aria-label={s.title} onClick={() => (close(), onEdit((t) => s.add.reduce((x, f) => addTo(x, path, f), t)), setSaid(`Added ${s.add.map((f) => f.title).join(', ')}.`))}>
                <strong>{s.title}</strong><span className="hint">{s.add.map((f) => f.title).join(', ')}</span>
              </button>
            ))}
          </RowMenu>
        )}
        <span className="hint" role="status">{said}</span>
      </div>
    </div>
  );
}

/** A menu at a row. It closes when something is chosen, with Escape, and when the focus leaves. */
function RowMenu({ label, summary, className, children }: { label: string; summary: React.ReactNode; className?: string; children: (close: () => void) => React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // At the end of the window there is no room below it yet.
    open && ref.current?.querySelector('div')?.scrollIntoView({ block: 'nearest' }); // eslint-disable-line @typescript-eslint/no-unused-expressions
  }, [open]);
  const close = () => ref.current && (ref.current.open = false);
  return (
    <details
      ref={ref} className={`menu ${className ?? ''}`} onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && ref.current?.open) {
          e.stopPropagation();
          close();
          ref.current.querySelector('summary')?.focus();
        }
      }}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
    >
      <summary className={className ? 'button' : 'ghost'} aria-label={label} title={label}>{summary}</summary>
      {/* Only there when it is open: a list of fields has one for each of them. */}
      <div>{open && children(close)}</div>
    </details>
  );
}

function Copies({ name, disabled, lists, onDuplicate, onCopy }: { name: string; disabled: boolean; lists: FieldList[]; onDuplicate: () => void; onCopy: (list: FieldList) => void }) {
  return disabled ? null : (
    <RowMenu label={`Copy ${name}`} summary={<MoreHorizontal size={16} aria-hidden />}>
      {(close) => (
        <>
          <button type="button" onClick={() => (close(), onDuplicate())}>Duplicate</button>
          {lists.map((l) => <button key={`${l.file} ${l.path.join(' ')}`} type="button" onClick={() => (close(), onCopy(l))}>Copy to {l.kind === 'group' ? 'the block ' : ''}“{l.title}”</button>)}
        </>
      )}
    </RowMenu>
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
  const plain = isPlain(f.type);
  const parts = { field: f, disabled, set };

  const kind = kindOf(f);
  const list = kind === 'block:fields';
  // At the top of a page type, not in a group or a block.
  const top = path[0] === CONTENT_TYPES && path.length === 4;

  const changeType = (to: Kind) =>
    onEdit((t) => {
      const [type, more] = to.split(':') as [FieldType, string?];
      let next = setAt(t, [...path, 'type'], type);
      for (const key of Object.keys(f)) {
        if (OWN[key] && !OWN[key].includes(type)) {
          next = setAt(next, [...path, key], undefined);
        }
      }
      if (type === 'string') {
        next = setAt(next, [...path, 'format'], more);
        // An address or a color is one line, also in the extension, and is checked by itself.
        next = more ? ['wysiwyg', 'validation'].reduce((x, key) => setAt(x, [...path, key], undefined), setAt(next, [...path, 'single'], true)) : next;
      }
      if (isPlain(type)) {
        next = setAt(next, [...path, 'name'], f.name || type);
        next = setAt(next, [...path, 'required'], undefined);
      } else if (type === 'draft' && !f.name) {
        next = setAt(next, [...path, 'name'], 'draft');
      } else if (type === 'fields' || more === 'fields') {
        // From one group to a list of them, or back, the fields stay.
        next = setAt(setAt(next, [...path, 'fieldGroup'], undefined), [...path, 'fields'], f.fields ?? []);
      } else if (type === 'choice') {
        next = setAt(next, [...path, 'choices'], []);
      } else if (type === 'block') {
        next = setAt(setAt(next, [...path, 'fields'], undefined), [...path, 'fieldGroup'], []);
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
        <Select label="Type" value={kind} disabled={disabled} options={types.some(([t]) => t === kind) ? types : [[kind, typeTitle(kind)], ...types]} onChange={(v) => changeType(v as Kind)} />
        <Text label="Explanation" placeholder="Shown under the field" value={f.description} disabled={disabled} onChange={text('description')} />
      </div>

      {f.type === 'choice' && <Choices choices={f.choices ?? []} path={[...path, 'choices']} disabled={disabled} onEdit={onEdit} />}
      {(list || (f.type === 'fields' && !f.fieldGroup)) && <FieldsEditor fields={f.fields ?? []} path={[...path, 'fields']} label={`Fields in ${f.title || f.name}`} taxonomies={taxonomies} translated={translated && []} disabled={disabled} onEdit={onEdit} />}
      {f.type === 'fields' && <FromBlock {...parts} own="Made here" onChoose={(id) => onEdit((t) => (id ? setAt(setAt(t, [...path, 'fieldGroup'], id), [...path, 'fields'], undefined) : setAt(setAt(t, [...path, 'fieldGroup'], undefined), [...path, 'fields'], f.fields ?? [])))} />}
      {f.type === 'fieldCollection' && <FromBlock {...parts} own="Choose…" onChoose={(id) => set('fieldGroup', id || undefined)} />}
      {f.type === 'block' && !list && <BlockKinds {...parts} />}
      {list && <p className="hint">A writer can add as many of these as needed, such as links or questions with their answers. In VS Code the list can be sorted, but not filled in. For different kinds in one list, use “Blocks”.</p>}
      {f.type === 'contentRelationship' && <PageChoice {...parts} />}
      {f.type === 'dataFile' && <DataChoice {...parts} />}
      {f.type === 'file' && <FileKinds {...parts} />}
      {f.type === 'json' && <RecordForms {...parts} />}
      {f.type === 'customField' && <Text label="Name in your script" code value={f.customType} disabled={disabled} hint="The name a script of your site gave the field. Without that script, writers get a box for a text." onChange={text('customType')} />}
      <div className="pair">
        {kind === 'string' && (
          <Select
            label="Formatting" value={f.wysiwyg === true ? 'html' : String(f.wysiwyg || '')} disabled={disabled}
            options={[['', 'None, just text'], ['markdown', 'Yes, kept as Markdown'], ['html', 'Yes, kept as HTML']]}
            onChange={(v) => onEdit((t) => (v ? setAt(setAt(t, [...path, 'wysiwyg'], v), [...path, 'single'], undefined) : setAt(t, [...path, 'wysiwyg'], undefined)))}
          />
        )}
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
        {f.type === 'datetime' && <DateFormat {...parts} />}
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
            <Text label="Steps of" type="number" placeholder={f.numberOptions?.isDecimal ? 'Any' : '1'} value={f.numberOptions?.step} disabled={disabled} onChange={(v) => set('numberOptions.step', Number(v) > 0 ? Number(v) : undefined)} />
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

      {WITH_RULES.includes(f.type) && !(f.format && !f.validation) && <RuleEditor key={f.type} {...parts} />}

      <div className="switches">
        {!plain && f.type !== 'boolean' && f.type !== 'draft' && f.type !== 'fields' && <Switch label="Required" checked={!!f.required} disabled={disabled} onChange={flag('required')} />}
        {kind === 'string' && !f.wysiwyg && <Switch label="One line" checked={!!f.single} disabled={disabled} onChange={flag('single')} />}
        {f.type === 'number' && <Switch label="With decimals" checked={!!f.numberOptions?.isDecimal} disabled={disabled} onChange={flag('numberOptions.isDecimal')} />}
        {OWN.singleValueAsString.includes(f.type) && <Switch label="One alone is written without a list" checked={!!f.singleValueAsString} disabled={disabled} onChange={flag('singleValueAsString')} />}
        {f.type === 'slug' && <Switch label="Can be typed too" checked={f.editable !== false} disabled={disabled} onChange={(on) => set('editable', on ? undefined : false)} />}
        {top && kind === 'string' && <Switch label="Emoji as codes in the file" checked={!!f.encodeEmoji} disabled={disabled} onChange={flag('encodeEmoji')} />}
        {f.type === 'datetime' && <Switch label="Start with the current time" checked={f.default === '{{now}}'} disabled={disabled} onChange={(on) => set('default', on ? '{{now}}' : undefined)} />}
        {f.type === 'boolean' && <Switch label="Starts on" checked={f.default === true} disabled={disabled} onChange={flag('default')} />}
        {['choice', 'image', 'contentRelationship', 'dataFile', 'file'].includes(f.type) && <Switch label="More than one" checked={!!f.multiple} disabled={disabled} onChange={flag('multiple')} />}
        {f.type === 'choice' && <Switch label="Also allow something else" checked={!!f.freeform} disabled={disabled} onChange={flag('freeform')} />}
        {f.type === 'choice' && !f.freeform && (f.choices ?? []).length <= MANY && <Switch label="With a box to search" checked={!!f.searchable} disabled={disabled} onChange={flag('searchable')} />}
        {f.type === 'image' && <Switch label="Picture of the page in lists" checked={!!f.isPreviewImage} disabled={disabled} onChange={flag('isPreviewImage')} />}
        {!plain && <Switch label="Hidden in the form" checked={!!f.hidden} disabled={disabled} onChange={flag('hidden')} />}
        {translated && translatable(f.type) && !f.format && <Switch label="Translated with the page" checked={translated.includes(f.name) ? f.translate !== false : !!f.translate} disabled={disabled} onChange={(on) => set('translate', on === translated.includes(f.name) ? undefined : on)} />}
      </div>
      {siblings.some((s) => s.name) && <Condition when={f.when} siblings={siblings} disabled={disabled} onChange={(w) => set('when', w)} />}
      <Extras value={f} known={!list && f.fieldGroup && f.fields?.length ? KNOWN.filter((k) => k !== 'fields') : KNOWN} />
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
  const named = siblings.filter((s) => s.name && s.type !== 'heading' && s.type !== 'divider' && s.type !== 'fields' && s.type !== 'fieldCollection' && s.type !== 'block');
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
      {when && typeof when.value === 'string' && !choices && <Switch label="Capitals matter" checked={when.caseSensitive !== false} disabled={disabled} onChange={(on) => { const { caseSensitive: _, ...rest } = when; onChange(on ? rest : { ...rest, caseSensitive: false }); }} />}
    </div>
  );
}

/** How a date is written in the file, when that is another way than on the rest of the site. */
function DateFormat({ field: f, disabled, set }: { field: Field; disabled: boolean; set: (key: string, value: unknown) => void }) {
  const { site } = useContext(FieldWorldContext);
  const options = { format: f.dateFormat || site?.config.dateFormat || '', timezone: site?.config.timezone ?? 'UTC' };
  let example = '';
  try {
    example = formatDate(new Date(), undefined, options);
  } catch {
    // Not a way to write a date, or not yet.
  }
  return <Text label="Written as" code placeholder={site?.config.dateFormat || 'As on the rest of the site'} value={f.dateFormat} disabled={disabled} hint={example ? `Such as ${example}` : <span className="bad">A date can’t be written like this.</span>} onChange={(v) => set('dateFormat', v || undefined)} />;
}
