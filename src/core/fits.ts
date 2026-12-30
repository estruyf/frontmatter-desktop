// Whether what is filled in on a page is what its page type asks for. Nothing is changed
// here: a value that is safe to correct comes with the correction, for someone to choose.

import { newFields, scriptsNeeded } from './create';
import { parseDate } from './dates';
import { addressProblem, breaksRule, colorProblem } from './fieldRules';
import { isKeptEntry } from './records';
import { asList, choicesOf, contentTypeFor, fieldsOfItem, isEditableType, isEmpty, isVisible, optionsOf } from './fields';
import { groupFields } from './config';
import type { ContentType, Field, FrontMatterData, SiteConfig } from './types';

export interface Misfit {
  /** What it should be, to be read next to the name of the field. */
  text: string;
  /** What it most likely was meant to be. */
  fix?: { label: string; value: unknown };
}

const plainObject = (v: unknown): v is FrontMatterData => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const shown = (v: unknown) => {
  const s = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 40 ? `${s.slice(0, 40).trimEnd()}…` : s;
};
const same = (a: unknown, b: unknown) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const names = (list: string[]) => list.map((n) => `“${n}”`).join(', ');
const take = (value: unknown): Misfit['fix'] => ({ label: `Use ${shown(value)}`, value });

/** Null when the value is fine, or when there is none: an empty field is something else. */
export function misfitOf(field: Field, value: unknown, config: SiteConfig): Misfit | null {
  if (config.validate === false || isEmpty(value) || field.type === 'json' || field.type === 'customField') {
    return null;
  }
  const alone = Array.isArray(value) && value.length === 1 && typeof value[0] !== 'object' ? value[0] : undefined;
  /** The same check for the one value of a list that should not be a list. */
  const one = (text: string): Misfit => {
    const inner = alone === undefined ? null : misfitOf(field, alone, config);
    return { text, ...(alone !== undefined && !inner ? { fix: take(alone) } : inner?.fix ? { fix: inner.fix } : {}) };
  };
  switch (field.type) {
    case 'string':
    case 'slug':
      if (typeof value === 'object') {
        return Array.isArray(value) ? one('This should be one text, not a list.') : { text: 'This should be a text.' };
      }
      return typeof value === 'boolean' ? { text: 'This should be a text, and now it is a yes or no.', fix: { label: `Use the word “${value}”`, value: String(value) } } : ofFormat(field, String(value)) ?? broken(field, String(value));
    case 'number': {
      if (Array.isArray(value)) {
        return one('This should be one number, not a list.');
      }
      if (typeof value !== 'number') {
        const number = typeof value === 'string' && value.trim() ? Number(value.trim()) : NaN;
        return { text: 'This should be a number.', ...(Number.isFinite(number) ? { fix: take(number) } : {}) };
      }
      const { min, max, isDecimal } = field.numberOptions ?? {};
      if (typeof min === 'number' && value < min) {
        return { text: `This should be ${min} or more.`, fix: take(min) };
      }
      if (typeof max === 'number' && value > max) {
        return { text: `This should be ${max} or less.`, fix: take(max) };
      }
      return isDecimal === false && !Number.isInteger(value) ? { text: 'This should be a whole number.', fix: take(Math.round(value)) } : null;
    }
    case 'draft':
      if (config.draftField.type === 'choice') {
        return ofChoices(value, choicesOf(field, config).map((c) => c.id), false);
      }
      return yesOrNo(value);
    case 'boolean':
      return yesOrNo(value);
    case 'datetime':
      if (Array.isArray(value)) {
        return one('This should be one date, not a list.');
      }
      return parseDate(value, { format: field.dateFormat || config.dateFormat, timezone: config.timezone }) ? null : { text: `“${shown(value)}” is not a date that can be read.` };
    case 'choice':
      return ofChoices(value, field.freeform ? [] : choicesOf(field, config).map((c) => c.id), !!field.multiple);
    case 'tags':
    case 'categories':
    case 'taxonomy': {
      if (plainObject(value) || (Array.isArray(value) && value.some((v) => v && typeof v === 'object'))) {
        return { text: 'This should be a list of names.' };
      }
      const list = asList(value);
      const limit = field.taxonomyLimit ?? 0;
      if (limit > 0 && list.length > limit) {
        return { text: `There are ${list.length}, and at most ${limit} ${limit === 1 ? 'is' : 'are'} allowed.` };
      }
      const options = optionsOf(field, config);
      const other = config.freeform || options.length === 0 ? [] : list.filter((v) => !options.includes(v));
      if (other.length === 0) {
        return null;
      }
      const near = list.map((v) => (options.includes(v) ? v : options.find((o) => same(o, v))));
      return { text: `${names(other)} ${other.length === 1 ? 'is' : 'are'} not in the list of this site.`, ...(near.every((v) => v !== undefined) ? { fix: { label: `Use ${near.filter((v) => !list.includes(v!)).join(', ')}`, value: Array.isArray(value) ? near : near[0] } } : {}) };
    }
    case 'list':
      if (plainObject(value) || (Array.isArray(value) && value.some((v) => v && typeof v === 'object'))) {
        return { text: 'This should be a list of texts.' };
      }
      return asList(value).map((v) => ({ v, wrong: broken(field, v) })).filter(({ wrong }) => wrong).map(({ v, wrong }) => ({ text: `“${shown(v)}”: ${wrong!.text}` }))[0] ?? null;
    case 'image':
    case 'file':
      if (plainObject(value) || typeof value === 'boolean') {
        return { text: field.type === 'image' ? 'This should be the address of a picture.' : 'This should be the address of a file.' };
      }
      return Array.isArray(value) && !field.multiple ? one('Only one can be chosen here, and this is a list.') : null;
    case 'fields':
      return plainObject(value) ? null : { text: 'This should be a group of fields.' };
    case 'block':
      return Array.isArray(value) && value.every(plainObject) ? null : { text: 'This should be a list of groups of fields.' };
    case 'dataFile':
      return [value].flat().every((v) => typeof v !== 'object' || isKeptEntry(field, v)) ? null : { text: 'This should be an entry of the data file.' };
    default:
      return null;
  }
}

/** A web address or a color that can't be one. */
function ofFormat(field: Field, value: string): Misfit | null {
  const wrong = field.format === 'url' ? addressProblem(value) : field.format === 'color' ? colorProblem(value) : null;
  return wrong && { text: wrong.text, ...(wrong.meant ? { fix: take(wrong.meant) } : {}) };
}

/** The site's own rule for a text. */
function broken(field: Field, value: string): Misfit | null {
  const text = breaksRule(field.validation, value);
  return text ? { text } : null;
}

function yesOrNo(value: unknown): Misfit | null {
  if (typeof value === 'boolean' || value === 'true' || value === 'false') {
    return null;
  }
  const word = String(value).trim().toLowerCase();
  const meant = ['yes', 'on', '1', 'true'].includes(word) ? true : ['no', 'off', '0', 'false'].includes(word) ? false : undefined;
  return { text: 'This should be yes or no.', ...(meant !== undefined && !Array.isArray(value) ? { fix: { label: meant ? 'Use yes' : 'Use no', value: meant } } : {}) };
}

function ofChoices(value: unknown, ids: string[], multiple: boolean): Misfit | null {
  const list = Array.isArray(value) ? value : [value];
  if (list.some((v) => v && typeof v === 'object')) {
    return { text: 'This should be one of the choices.' };
  }
  if (ids.length === 0) {
    return null;
  }
  const known = (v: unknown) => ids.some((id) => String(id) === String(v));
  const near = list.map((v) => (known(v) ? v : ids.find((id) => same(id, v))));
  const other = list.filter((v) => !known(v));
  if (other.length > 0) {
    const meant = near.every((v) => v !== undefined) && (multiple || near.length === 1);
    return { text: `${names(other.map(shown))} ${other.length === 1 ? 'is' : 'are'} not one of the choices.`, ...(meant ? { fix: { label: `Use ${near.filter((v) => !list.includes(v)).join(', ')}`, value: multiple ? near : near[0] } } : {}) };
  }
  return Array.isArray(value) && !multiple ? { text: 'Only one can be chosen here, and this is a list.', ...(list.length === 1 ? { fix: take(list[0]) } : {}) } : null;
}

export interface Fit {
  type: ContentType;
  /** The page names a page type that the site doesn't have. */
  unknown?: string;
  /** By the field at the top it is in, so that it can be shown. `title` says the whole way. */
  misfits: Array<Misfit & { field: string; title: string }>;
  /** Fields of the page type that the page doesn't have at all. */
  absent: Field[];
  /** The other way around. */
  extra: string[];
}

export function fitOf(data: FrontMatterData, path: string, config: SiteConfig): Fit {
  const type = contentTypeFor(data, path, config);
  const misfits: Fit['misfits'] = [];
  const look = (fields: Field[], values: FrontMatterData, top: string | null, way: string, depth: number) => {
    for (const f of fields) {
      if (!f.name || f.type === 'divider' || f.type === 'heading' || !isVisible(f, values, fields)) {
        continue;
      }
      const title = `${way}${f.title || f.name}`;
      const found = misfitOf(f, values[f.name], config);
      if (found) {
        misfits.push({ ...found, field: top ?? f.name, title });
      } else if (f.type === 'fields' && plainObject(values[f.name]) && depth < 5) {
        look(groupFields(f, config), values[f.name] as FrontMatterData, top ?? f.name, `${title} → `, depth + 1);
      } else if (f.type === 'block' && Array.isArray(values[f.name]) && depth < 5) {
        (values[f.name] as FrontMatterData[]).forEach((block, i) => look(fieldsOfItem(f, block, config) ?? [], block, top ?? f.name, `${title} ${i + 1} → `, depth + 1));
      }
    }
  };
  look(type.fields, data, null, '', 0);
  const named = data.fmContentType;
  const own = new Set(['fmContentType', config.draftField.name, ...type.fields.map((f) => f.name)]);
  return {
    type,
    ...(named && !config.contentTypes.some((t) => t.name === named) ? { unknown: String(named) } : {}),
    misfits,
    absent: type.fields.filter((f) => f.name && !(f.name in data) && f.type !== 'divider' && f.type !== 'heading' && isEditableType(f) && isVisible(f, data, type.fields)),
    // `type` can be what says which page type it is.
    extra: Object.keys(data).filter((k) => !own.has(k) && !(k === 'type' && !named && data.type === type.name)),
  };
}

/** What a new page would have had in the fields this one doesn't have. Not whether it is a
 *  draft, nor its dates: those would take a page offline, or make an old one new. */
export function usualValues(fit: Fit, title: string, data: FrontMatterData, path: string, config: SiteConfig): FrontMatterData {
  const wanted = fit.absent.filter((f) => !isEmpty(f.default) && f.type !== 'draft' && f.type !== 'datetime' && scriptsNeeded([f], config).length === 0);
  const made = newFields(title, { ...fit.type, fields: wanted, clearEmpty: true }, path, config, data);
  return Object.fromEntries(wanted.flatMap((f) => (isEmpty(made[f.name]) ? [] : [[f.name, made[f.name]]])));
}
