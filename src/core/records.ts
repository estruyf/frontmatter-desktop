// Values that come out of the site's data: records with the form of a data type (`json` with a
// `dataType`), and entries of a data file kept with more than their key.

import type { DataType, Field, SiteConfig } from './types';

type Entry = Record<string, unknown>;
const isEntry = (v: unknown): v is Entry => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

/** The data types a field names, as far as they are in the settings. */
export const dataTypesOf = (field: Field, config: SiteConfig): DataType[] => {
  const ids = [field.dataType ?? []].flat();
  return config.dataTypes.filter((t) => ids.includes(t.id));
};

/** The records of a field, or null when there is no form for what is in it. */
export function recordsOf(field: Field, value: unknown, config: SiteConfig): Entry[] | null {
  if (dataTypesOf(field, config).length === 0) {
    return null;
  }
  return value === undefined || value === null || value === '' ? [] : Array.isArray(value) && value.every(isEntry) ? value : null;
}

/** Which form a record has. One without a type gets the only one there is. */
export function typeOfRecord(record: Entry, field: Field, config: SiteConfig): DataType | undefined {
  const types = dataTypesOf(field, config);
  return record.dataType === undefined ? (types.length === 1 ? types[0] : undefined) : config.dataTypes.find((t) => t.id === record.dataType);
}

/** Whether a page has the whole entry of a data file, or a part of it, instead of only its key. */
export const isKeptEntry = (field: Field, value: unknown): value is Entry => isEntry(value) && !!field.dataFileKey && !isEntry(value[field.dataFileKey]) && value[field.dataFileKey] !== undefined;

/** What says which entry a value of a page is. */
export const entryKey = (field: Field, value: unknown): string => String(isKeptEntry(field, value) ? value[field.dataFileKey!] : value);

/** What a page gets for an entry: its key, or a group with the key and the other fields asked for. */
export function keptOf(field: Field, entry: Entry): unknown {
  const key = field.dataFileKey ?? '';
  const more = field.dataFileAdditionalFields ?? [];
  return more.length === 0 ? entry[key] : Object.fromEntries([key, ...more].filter((k) => entry[k] !== undefined).map((k) => [k, entry[k]]));
}
