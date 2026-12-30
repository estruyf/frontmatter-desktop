import type { Choice, ContentType, Field, FrontMatterData, SiteConfig, WhenClause } from './types';
import { DEFAULT_CONTENT_TYPE, expandFields, folderFor } from './config';

/** Field types with an editor here. Anything else is shown read-only and left untouched. */
const EDITABLE = new Set([
  'string', 'number', 'datetime', 'boolean', 'image', 'choice', 'tags', 'categories',
  'draft', 'taxonomy', 'fields', 'list', 'slug', 'json', 'block', 'file', 'dataFile', 'contentRelationship', 'customField',
]);
export const isEditableType = (f: Field) => EDITABLE.has(f.type);

/** A list of groups that all have the same fields, which are in the field itself. */
export const isOwnList = (f: Field) => f.type === 'block' && Array.isArray(f.fields) && [f.fieldGroup ?? []].flat().length === 0;

/** The fields of one thing in a list of blocks or groups. Undefined when the settings don't say. */
export function fieldsOfItem(field: Field, item: FrontMatterData, config: SiteConfig): Field[] | undefined {
  const group = config.fieldGroups.find((g) => g.id === item.fieldGroup);
  const fields = group ? group.fields : isOwnList(field) ? field.fields : undefined;
  return fields && expandFields(fields, config);
}

/** Same order of precedence as ArticleHelper.getContentType in the extension. */
export function contentTypeFor(data: FrontMatterData, path: string, config: SiteConfig): ContentType {
  const byName = (name: unknown) => config.contentTypes.find((c) => c.name === name);
  let found: ContentType | undefined;
  if (data.fmContentType) {
    found = byName(data.fmContentType);
  } else if (data.type) {
    found = byName(data.type);
  } else {
    const allowed = folderFor(path, config)?.contentTypes;
    found = allowed?.length === 1 ? byName(allowed[0]) : undefined;
  }
  const type = found ?? byName('default') ?? DEFAULT_CONTENT_TYPE;
  return { ...type, fields: expandFields(type.fields ?? DEFAULT_CONTENT_TYPE.fields, config) };
}

export function isVisible(field: Field, data: FrontMatterData, siblings: Field[], seen: Field[] = []): boolean {
  if (field.hidden || seen.includes(field)) {
    return false;
  }
  const when = field.when;
  if (!when) {
    return true;
  }
  const ref = siblings.find((f) => f.name === when.fieldRef);
  if (ref?.when && !isVisible({ ...ref, hidden: false }, data, siblings, [...seen, field])) {
    return false;
  }
  return matches(when, data[when.fieldRef] ?? ref?.default);
}

function matches(when: WhenClause, actual: unknown): boolean {
  const fold = (v: unknown): unknown =>
    when.caseSensitive !== false ? v : typeof v === 'string' ? v.toLowerCase() : Array.isArray(v) ? v.map(fold) : v;
  const a = fold(actual);
  const b = fold(when.value);
  const has = typeof a === 'string' ? a.includes(String(b)) : Array.isArray(a) ? a.includes(b) : undefined;
  const num = typeof a === 'number' && typeof b === 'number';
  // Like the extension, a comparison that doesn't apply to the value leaves the field visible.
  switch (when.operator) {
    case 'eq': return a === b;
    case 'neq': return a !== b;
    case 'contains': return has ?? true;
    case 'notContains': return !(has ?? false);
    case 'startsWith': return typeof a !== 'string' || a.startsWith(String(b));
    case 'endsWith': return typeof a !== 'string' || a.endsWith(String(b));
    case 'gt': return !num || a > b;
    case 'gte': return !num || a >= b;
    case 'lt': return !num || a < b;
    case 'lte': return !num || a <= b;
    default: return true;
  }
}

export function choicesOf(field: Field, config: SiteConfig): Choice[] {
  const list = field.type === 'draft' ? (config.draftField.choices ?? []) : (field.choices ?? []);
  return list.filter(Boolean).map((c) => (typeof c === 'string' ? { id: c, title: c } : c));
}

export function optionsOf(field: Field, config: SiteConfig): string[] {
  if (field.type === 'tags') {
    return config.tags;
  }
  return field.type === 'categories' ? config.categories : (config.customTaxonomy.find((t) => t.id === field.taxonomyId)?.options ?? []);
}

/** The field that says when a page is published. */
export const dateFieldOf = (type: ContentType): Field | undefined => type.fields.find((f) => f.isPublishDate) ?? type.fields.find((f) => f.type === 'datetime');

export const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function asList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((v) => v !== null && v !== undefined).map(String);
  }
  if (typeof value === 'number') {
    return [String(value)];
  }
  return typeof value === 'string' && value ? value.split(',').map((v) => v.trim()).filter(Boolean) : [];
}

/** Titles of required fields that are visible and empty. */
export function missingRequired(fields: Field[], data: FrontMatterData): string[] {
  const title = (f: Field) => f.title || f.name;
  return fields.flatMap((f) => {
    if (!isVisible(f, data, fields) || !isEditableType(f)) {
      return [];
    }
    if (f.type === 'fields') {
      return missingRequired(f.fields ?? [], (data[f.name] as FrontMatterData) ?? {});
    }
    if (isOwnList(f) && Array.isArray(data[f.name]) && !isEmpty(data[f.name])) {
      return (data[f.name] as unknown[]).flatMap((item, i) => (item && typeof item === 'object' ? missingRequired(f.fields!, item as FrontMatterData).map((t) => `${title(f)} ${i + 1} → ${t}`) : []));
    }
    return f.required && f.type !== 'boolean' && isEmpty(data[f.name]) ? [title(f)] : [];
  });
}

export function draftState(data: FrontMatterData, config: SiteConfig): string | undefined {
  const { name, type, invert } = config.draftField;
  const value = data[name];
  if (type === 'choice') {
    return typeof value === 'string' ? value : undefined;
  }
  const on = value === true || value === 'true';
  return (invert ? value !== undefined && !on : on) ? 'Draft' : undefined;
}
