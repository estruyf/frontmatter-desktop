import { Suggest } from './ai';
import { CustomField } from './extensibility';
import { BlockField, changed, DataFileField, FieldSiteContext, FileField, JsonField, ListField, RecordsField, RelationshipField } from './MoreFields';
import { Combo, MANY } from './Combo';
import { HtmlField, MarkdownField } from './RichText';
import { AddressField, ColorField } from './TextFields';
import { ImageOff, ImagePlus, Play, RefreshCw, X } from 'lucide-react';
import { type ReactNode, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { stringify } from 'yaml';
import { fieldActions, groupFields } from '../core/config';
import { formatDate, fromInput, isDateOnly, parseDate, toInput } from '../core/dates';
import { decodeEmoji, encodeEmoji } from '../core/emoji';
import { asList, choicesOf, isEditableType, isEmpty, isVisible, optionsOf } from '../core/fields';
import { misfitOf } from '../core/fits';
import { isKeptEntry, recordsOf } from '../core/records';
import { alsoChanges } from '../core/whenShown';
import { hasSize, type ImageSize, imageSize, sizeText } from '../core/imageRules';
import type { SuggestInput } from '../core/ai';
import type { Field, FrontMatterData, SiteConfig } from '../core/types';
import { useImages } from './images';

interface GroupProps {
  fields: Field[];
  data: FrontMatterData;
  config: SiteConfig;
  disabled: boolean;
  /** What changed, by name. `undefined` removes the field from the file. */
  onChange: (changes: FrontMatterData) => void;
  onGenerateSlug?: (name: string) => void;
  depth?: number;
  /** All fields next to these, when they are not shown together: what one says can depend on another. */
  among?: Field[];
}

export function Fields({ fields, data, config, disabled, onChange, onGenerateSlug, depth = 0, among = fields }: GroupProps) {
  /** What was in the fields that went away here, for when they are back. */
  const kept = useRef(new Map<string, unknown>());
  const change = (name: string, value: unknown) => onChange({ [name]: value, ...alsoChanges(among, data, name, value, kept.current) });
  return fields
    .filter((f) => isVisible(f, data, among))
    .map((field, i) => (
      <FieldRow key={`${field.name}-${i}`} field={field} value={data[field.name]} config={config} disabled={disabled} onChange={(v) => change(field.name, v)} onGenerateSlug={onGenerateSlug} depth={depth} page={depth === 0 ? data : undefined} />
    ));
}

interface RowProps {
  field: Field;
  value: unknown;
  config: SiteConfig;
  disabled: boolean;
  onChange: (value: unknown) => void;
  onGenerateSlug?: (name: string) => void;
  depth: number;
  /** The front matter of the whole page, for a field at the top. */
  page?: FrontMatterData;
}

function FieldRow(props: RowProps) {
  const { field, value, config, disabled, onChange, depth } = props;
  const id = useId();
  const label = field.title || field.name;
  const at = useContext(FieldSiteContext);
  /** To find it again on the screen. */
  const known = depth === 0 ? field.name : undefined;
  /** A button that asks the person's AI tool for values for this field. */
  const suggest = (kind: SuggestInput['kind'], what: string, onPick: (value: string) => void, more: Partial<SuggestInput> = {}) =>
    at && props.page && (
      <Suggest
        site={at.site}
        what={what}
        many={kind !== 'title' && kind !== 'description'}
        own={buttons}
        disabled={disabled}
        onPick={onPick}
        input={() => ({ kind, title: String(props.page?.[config.seo.titleField] ?? props.page?.title ?? ''), description: typeof props.page?.[config.seo.descriptionField] === 'string' ? String(props.page[config.seo.descriptionField]) : undefined, body: at.body?.() ?? '', ...more })}
      />
    );

  if (field.type === 'divider') {
    return <hr />;
  }
  if (field.type === 'heading') {
    return <div><h3>{label}</h3>{field.description && <p className="hint">{field.description}</p>}</div>;
  }

  const name = <>{label}{field.required && <span className="required" title="Required"> *</span>}</>;
  const misfit = misfitOf(field, value, config);
  const wrong = misfit && (
    <p className="misfit"><span>{misfit.text}</span>{misfit.fix && !disabled && <button type="button" className="link" onClick={() => onChange(misfit.fix!.value)}>{misfit.fix.label}</button>}</p>
  );
  const hint = <>{wrong}{field.description && <p className="hint">{field.description}</p>}</>;
  /** The site's own scripts for this field. They get the whole page, so only at the top. */
  const own = props.page && at?.onAction ? fieldActions(field) : [];
  const buttons = own.length > 0 && own.map((s, i) => <button key={`${s.title} ${i}`} type="button" className="ghost hint" disabled={disabled} onClick={() => at!.onAction!(s, field.name)}><Play size={13} aria-hidden /> {s.title}</button>);
  const actions = buttons && <div className="row wrap field-actions">{buttons}</div>;
  /** `below`: what comes under the control, when that is more than these buttons. */
  const frame = (control: ReactNode, extra?: ReactNode, below: ReactNode = actions) => (
    <div className="field" data-field={known}>
      <div className="row"><label htmlFor={id} className="grow">{name}</label>{extra}</div>
      {control}
      {below}
      {hint}
    </div>
  );
  // A <label> would replace the name of the button inside, or point at nothing.
  const group = (control: ReactNode, extra?: ReactNode, below: ReactNode = actions) => (
    <div className="field" role="group" aria-labelledby={id} data-field={known}>
      {extra ? <div className="row"><span id={id} className="label grow">{name}</span>{extra}</div> : <span id={id} className="label">{name}</span>}
      {control}
      {below}
      {hint}
    </div>
  );
  const choice = () => (field.multiple && !isLong(field, config) ? group : frame)(<ChoiceInput {...props} id={id} />);

  if (!isEditableType(field) || (field.type !== 'fields' && isUnexpected(field, value))) {
    return group(
      <div className="locked">
        {isEmpty(value) ? <span className="muted">Empty</span> : <pre>{typeof value === 'string' ? value : stringify(value).trim()}</pre>}
        <p className="hint">{!isEditableType(field) ? 'This field can only be edited in VS Code for now.' : 'It is left as it is. To change it, use the raw view of the page.'}</p>
      </div>,
    );
  }

  switch (field.type) {
    case 'fields': {
      const inner = groupFields(field, config);
      if (depth > 5 || (!isEmpty(value) && (typeof value !== 'object' || Array.isArray(value)))) {
        return null;
      }
      const object = (value as FrontMatterData) ?? {};
      return (
        <fieldset data-field={known}>
          <legend>{label}</legend>
          {field.description && <p className="hint">{field.description}</p>}
          <Fields
            fields={inner}
            data={object}
            config={config}
            disabled={disabled}
            depth={depth + 1}
            onChange={(changes) => {
              const next = changed(object, changes);
              onChange(Object.keys(next).length > 0 ? next : undefined);
            }}
          />
        </fieldset>
      );
    }
    case 'json': {
      const records = recordsOf(field, value, config);
      return records ? <RecordsField {...props} records={records} label={label} known={known} /> : frame(<JsonField {...props} id={id} />);
    }
    case 'file':
      return frame(<FileField {...props} id={id} />);
    case 'dataFile':
      return frame(<DataFileField {...props} id={id} />);
    case 'contentRelationship':
      return frame(<RelationshipField {...props} id={id} />);
    case 'block':
      return depth > 5 ? null : (
        <BlockField {...props} label={label} known={known} render={(fields, data, change) => <Fields fields={fields} data={data} config={config} disabled={disabled} depth={depth + 1} onChange={change} />} />
      );
    case 'customField':
      // Drawn by a script of the site; without it, the value can still be read and typed.
      return frame(<CustomField type={field.customType} value={value} onChange={onChange} fallback={<input id={id} value={typeof value === 'string' || typeof value === 'number' ? String(value) : value === undefined ? '' : JSON.stringify(value)} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)} />} />);
    case 'boolean':
    case 'draft':
      if (field.type === 'draft' && config.draftField.type === 'choice') {
        return choice();
      }
      return (
        <div className="field" data-field={known}>
          <label className="switch">
            <input type="checkbox" role="switch" checked={value === true || value === 'true'} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
            <span>{label}</span>
          </label>
          {actions}
          {hint}
        </div>
      );
    case 'number':
      return frame(
        <input
          id={id}
          type="number"
          value={typeof value === 'number' ? value : ''}
          min={field.numberOptions?.min}
          max={field.numberOptions?.max}
          step={field.numberOptions?.step ?? (field.numberOptions?.isDecimal ? 'any' : 1)}
          disabled={disabled}
          onChange={(e) => onChange(Number.isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber)}
        />,
      );
    case 'datetime':
      return <DateField {...props} id={id} frame={frame} />;
    case 'choice':
      return choice();
    case 'tags':
    case 'categories':
    case 'taxonomy':
      return frame(
        <TagInput {...props} id={id} options={optionsOf(field, config)} free={config.freeform} limit={field.taxonomyLimit} />,
        undefined,
        (depth === 0 && suggest(field.type, field.type === 'taxonomy' ? label : field.type, (v) => !asList(value).includes(v) && onChange([...asList(value), v]), { known: optionsOf(field, config), current: asList(value), name: label })) || actions,
      );
    case 'list':
      return frame(<ListField {...props} id={id} />);
    case 'image':
      return group(<ImageInput {...props} />);
    default: {
      const codes = !!field.encodeEmoji && depth === 0;
      const plain = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
      const text = codes ? decodeEmoji(plain) : plain;
      const slug = field.type === 'slug' || (field.type === 'string' && field.name === 'slug');
      const limit = depth > 0 ? 0 : field.name === config.seo.titleField ? config.seo.title : field.name === config.seo.descriptionField ? config.seo.description : 0;
      const change = (v: string) => onChange(codes ? encodeEmoji(v) : v);
      const counter = limit > 0 && text && <span className={text.length > limit ? 'count over' : 'count'} title={`Search engines show about ${limit} characters`}>{text.length}/{limit}</span>;
      const asks: 'title' | 'description' | null = depth > 0 ? null : field.name === config.seo.titleField ? 'title' : field.name === config.seo.descriptionField ? 'description' : null;
      const below = (asks && suggest(asks, `${asks}s`, change, { limit: limit || undefined })) || actions;
      if (field.type === 'string' && asks !== 'title' && field.format) {
        const Input = field.format === 'color' ? ColorField : AddressField;
        return frame(<Input id={id} value={text} disabled={disabled} onChange={change} />);
      }
      if (field.type === 'string' && asks !== 'title' && field.wysiwyg) {
        return <RichText id={id} markdown={field.wysiwyg === 'markdown'} value={text} disabled={disabled} onChange={change} frame={(control, extra) => group(control, extra, below)} />;
      }
      return frame(
        depth === 0 && field.name === config.seo.titleField ? (
          <TitleInput id={id} value={text} disabled={disabled} onChange={change} />
        ) : field.single || field.type === 'slug' || (slug && !text.includes('\n')) ? (
          // One that only comes from the title still has its button.
          <input id={id} value={text} disabled={disabled || (field.type === 'slug' && field.editable === false)} onChange={(e) => change(e.target.value)} />
        ) : (
          <textarea id={id} rows={2} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} />
        ),
        slug && depth === 0 ? (
          <button type="button" className="ghost hint" disabled={disabled || !props.onGenerateSlug} onClick={() => props.onGenerateSlug?.(field.name)}>
            <RefreshCw size={14} /> {text ? 'Update slug' : 'Generate slug'}
          </button>
        ) : counter,
        below,
      );
    }
  }
}

/** A text with formatting, with a button to see how it is written in the file. */
function RichText({ id, markdown, value, disabled, onChange, frame }: { id: string; markdown: boolean; value: string; disabled: boolean; onChange: (value: string) => void; frame: (control: ReactNode, extra: ReactNode) => ReactNode }) {
  const [source, setSource] = useState(false);
  const Text = markdown ? MarkdownField : HtmlField;
  const kind = markdown ? 'Markdown' : 'HTML';
  return frame(
    <Text labelledBy={id} value={value} disabled={disabled} source={source} onChange={onChange} />,
    <button type="button" className="ghost markdown-toggle" aria-pressed={source} title={source ? 'See the text as it reads' : `Show the ${kind} the text is written in`} onClick={() => setSource(!source)}>{kind}</button>,
  );
}

/** A title is one line in the file, but can need more on the screen. */
function TitleInput({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    // Not every browser lets the box follow its text by itself.
    const el = input.current;
    if (el && !CSS.supports('field-sizing', 'content')) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [value]);
  const oneLine = !value.includes('\n');
  return (
    <textarea ref={input} id={id} className="title-input" rows={1} value={value} disabled={disabled} onKeyDown={(e) => oneLine && e.key === 'Enter' && e.preventDefault()} onChange={(e) => onChange(oneLine ? e.target.value.replace(/\s*\n\s*/g, ' ') : e.target.value)} />
  );
}

/** A value the control can't show faithfully. Editing it would destroy something. */
function isUnexpected(field: Field, value: unknown): boolean {
  if (isEmpty(value)) {
    return false;
  }
  const simple = (v: unknown) => typeof v !== 'object';
  switch (field.type) {
    case 'string':
    case 'slug':
      return !simple(value) || typeof value === 'boolean';
    case 'number':
      return typeof value !== 'number';
    case 'boolean':
      return typeof value !== 'boolean' && value !== 'true' && value !== 'false';
    case 'json':
    case 'customField':
      return false;
    case 'block':
      return !Array.isArray(value) || !value.every((v) => v && typeof v === 'object' && !Array.isArray(v));
    case 'dataFile':
      return ![value].flat().every((v) => simple(v) || isKeptEntry(field, v));
    default:
      return Array.isArray(value) ? !value.every(simple) : !simple(value);
  }
}

/** Too many to see at once, or more is possible than what is in the list. */
const isLong = (field: Field, config: SiteConfig) => field.type === 'choice' && (!!field.searchable || !!field.freeform || choicesOf(field, config).length > MANY);

function ChoiceInput({ field, value, config, disabled, onChange, id }: RowProps & { id: string }) {
  const choices = choicesOf(field, config);
  const selected = asRaw(value);
  const all = [...choices, ...selected.filter((s) => !choices.some((c) => String(c.id) === s)).map((s) => ({ id: s, title: s }))];
  const at = useContext(FieldSiteContext);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  if (isLong(field, config)) {
    const pick = (id: string) => all.find((c) => String(c.id) === id)?.id ?? id;
    const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next.map(pick) : pick(next[0]));
    const options = choices.map((c) => ({ value: String(c.id), label: c.title || String(c.id) }));
    const put = (v: string) => (setProblem(''), store(field.multiple ? [...selected.filter((s) => s !== v), v] : [v]));
    const others = field.freeform ? selected.filter((s) => !options.some((o) => o.value === s)) : [];
    const remember = async (v: string) => {
      setBusy(v);
      setProblem('');
      try {
        await at!.onAddChoice!(field, v);
      } catch (e) {
        setProblem((e as Error).message);
      }
      setBusy('');
    };
    return (
      <div className="stack tight">
        {field.multiple && selected.length > 0 && (
          <div className="tags">
            {selected.map((s) => (
              <span key={s} className="tag">
                {all.find((c) => String(c.id) === s)?.title || s}
                <button type="button" aria-label={`Remove ${all.find((c) => String(c.id) === s)?.title || s}`} disabled={disabled} onClick={() => store(selected.filter((x) => x !== s))}><X size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <Combo
          id={id} disabled={disabled} value={field.multiple ? undefined : selected[0]} empty={field.multiple && selected.length > 0 ? 'Add another' : 'Choose…'}
          options={field.multiple ? options.filter((o) => !selected.includes(o.value)) : options}
          onChoose={put} onClear={field.multiple ? undefined : () => store([])} onOther={field.freeform ? put : undefined}
        />
        {at?.onAddChoice && !disabled && others.map((v) => (
          <p key={v} className="hint">“{v}” is not in the list. <button type="button" className="link" disabled={!!busy} onClick={() => void remember(v)}>{busy === v ? 'Adding…' : 'Add it for next time'}</button></p>
        ))}
        {problem && <p className="hint bad" role="alert">{problem}</p>}
      </div>
    );
  }
  if (field.multiple) {
    return (
      <div className="checks">
        {all.map((c) => (
          <label key={c.id}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={selected.includes(String(c.id))}
              onChange={(e) => {
                const next = all.filter((x) => (x.id === c.id ? e.target.checked : selected.includes(String(x.id)))).map((x) => x.id);
                onChange(next.length ? next : undefined);
              }}
            />
            {c.title}
          </label>
        ))}
      </div>
    );
  }
  return (
    <select id={id} value={selected[0] ?? ''} disabled={disabled} onChange={(e) => onChange(all.find((c) => String(c.id) === e.target.value)?.id)}>
      <option value="">None</option>
      {all.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
    </select>
  );
}
const asRaw = (v: unknown) => (isEmpty(v) ? [] : (Array.isArray(v) ? v : [v]).map(String));

function DateField({ field, value, config, disabled, onChange, id, frame }: RowProps & { id: string; frame: (c: ReactNode, extra?: ReactNode) => ReactNode }) {
  const options = { format: field.dateFormat || config.dateFormat, timezone: config.timezone };
  const date = parseDate(value, options);
  // Fixed while editing, or clearing a date-only value would turn it into a date with a time.
  const [previous] = useState(value);
  if (!isEmpty(value) && !date) {
    return frame(<input id={id} value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value || undefined)} />);
  }
  const day = isDateOnly(previous, options.format);
  return frame(
    <div className="row">
      <input
        id={id}
        type={day ? 'date' : 'datetime-local'}
        value={date ? toInput(date, day, options.timezone) : ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? fromInput(e.target.value, previous, options) : undefined)}
      />
      <button className="button" disabled={disabled} onClick={() => onChange(formatDate(new Date(), previous, options))}>Now</button>
    </div>,
    !day && <span className="count">{options.timezone}</span>,
  );
}

export function TagInput({ field, value, disabled, onChange, id, options, free, limit }: RowProps & { id: string; options: string[]; free: boolean; limit?: number }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const list = asList(value);
  const full = !!limit && limit > 0 && list.length >= limit;

  const store = (next: string[]) => {
    const single = next.length === 1 && (field.singleValueAsString || (typeof value === 'string' && value !== ''));
    onChange(next.length === 0 ? undefined : single ? next[0] : next);
  };
  const add = (entry: string) => {
    const wanted = entry.trim();
    const known = options.find((o) => o.toLowerCase() === wanted.toLowerCase());
    if (!wanted) {
      return;
    }
    if (!known && !free) {
      setProblem(`“${wanted}” is not in the list for this site.`);
      return;
    }
    setProblem('');
    setText('');
    if (!list.includes(known ?? wanted)) {
      store([...list, known ?? wanted]);
    }
  };
  return (
    <div>
      <div className="tags">
        {list.map((item, i) => (
          <span key={`${item}-${i}`} className="tag">
            {item}
            <button aria-label={`Remove ${item}`} disabled={disabled} onClick={() => store(list.filter((_, n) => n !== i))}><X size={12} /></button>
          </span>
        ))}
        {!full && (
          <input
            id={id}
            value={text}
            list={`${id}-options`}
            disabled={disabled}
            placeholder={list.length ? '' : 'Type and press Enter'}
            onChange={(e) => {
              // Picking from the suggestions fires a change with the whole value at once.
              const v = e.target.value;
              if (options.includes(v) && v.length - text.length > 1) {
                add(v);
              } else {
                setText(v);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                add(text);
              } else if (e.key === 'Backspace' && !text && list.length) {
                store(list.slice(0, -1));
              }
            }}
            onBlur={() => text && add(text)}
          />
        )}
        <datalist id={`${id}-options`}>{options.filter((o) => !list.includes(o)).map((o) => <option key={o} value={o} />)}</datalist>
      </div>
      {problem && <p className="hint bad" role="alert">{problem}</p>}
    </div>
  );
}

const isVector = (value: string) => /\.svg([?#]|$)/i.test(value);

/** An image, and a word about it when it has another size than the field asks for. */
function SizedImage({ url, size }: { url: string; size?: ImageSize }) {
  const [is, setIs] = useState<{ width: number; height: number } | null>(null);
  return (
    <>
      <img src={url} alt="" onLoad={(e) => setIs({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />
      {size && is && !hasSize(is.width, is.height, size) && <p className="hint image-size">This image is {sizeText(is)}. This field asks for {sizeText(size)}.</p>}
    </>
  );
}

function ImageInput({ field, value, disabled, onChange }: RowProps) {
  const images = useImages();
  const list = asRaw(value);
  const size = imageSize(field.imageSize);
  const store = (next: string[]) => onChange(next.length === 0 ? undefined : field.multiple ? next : next[0]);
  return (
    <div className="images">
      {list.map((v, i) => {
        const url = images.urlFor(v);
        return (
          <figure key={`${v}-${i}`}>
            {url ? <SizedImage key={url} url={url} size={isVector(v) ? undefined : size} /> : <div className="missing"><ImageOff size={20} /> Image not found</div>}
            <figcaption title={v}>{v}</figcaption>
            <button className="ghost" aria-label={`Remove ${v}`} disabled={disabled} onClick={() => store(list.filter((_, n) => n !== i))}><X size={14} /></button>
          </figure>
        );
      })}
      <button className="button" disabled={disabled} onClick={() => images.choose(({ value: v }) => store(field.multiple ? [...list, v] : [v]), false, size)}>
        <ImagePlus size={16} /> {list.length === 0 ? 'Choose an image' : field.multiple ? 'Add another' : 'Replace'}
      </button>
      {size && list.length === 0 && <p className="hint">Size: {sizeText(size)}</p>}
    </div>
  );
}
