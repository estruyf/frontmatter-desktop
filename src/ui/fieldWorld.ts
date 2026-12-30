// What a field in the settings can point at: blocks, page types and data files, also those that
// were just made and are not saved yet.

import { createContext } from 'react';
import type { JSONPath } from 'jsonc-parser';
import { FIELD_GROUPS, ownGroups, ownTypes, type Raw, TYPES } from '../core/settings';
import type { Field, Site } from '../core/types';

/** A list of fields that a field can be copied to. */
export interface FieldList {
  title: string;
  kind: 'type' | 'group';
  file: string;
  path: JSONPath;
  fields: Field[];
}
export interface FieldWorld {
  site: Site | null;
  groups: Array<{ id: string; title: string }>;
  types: string[];
  lists: FieldList[];
  /** Change another file, or another place, than the one that is open. */
  edit: (change: (text: string) => string, file: string) => void;
  /** To the screen with the blocks. */
  toBlocks?: () => void;
}
export const FieldWorldContext = createContext<FieldWorld>({ site: null, groups: [], types: [], lists: [], edit: () => {} });

export function worldOf(site: Site, sources: Array<{ path: string; raw: Raw }>): Pick<FieldWorld, 'site' | 'groups' | 'types' | 'lists'> {
  const fieldsOf = (v: unknown) => (Array.isArray(v) ? (v as Field[]) : []);
  const lists = sources.flatMap((s): FieldList[] => [
    ...ownTypes(s.raw).map((t, i): FieldList => ({ title: t.name, kind: 'type', file: s.path, path: [TYPES, i, 'fields'], fields: fieldsOf(t.fields) })),
    ...ownGroups(s.raw).map((g, i): FieldList => ({ title: g.title || g.id, kind: 'group', file: s.path, path: [FIELD_GROUPS, i, 'fields'], fields: fieldsOf(g.fields) })),
  ]).filter((l) => l.title);
  const groups = new Map<string, string>();
  // What is saved, for the files that are not among the sources, and over that what is changed here.
  site.config.fieldGroups.forEach((g) => g?.id && groups.set(g.id, g.title || g.id));
  const own = sources.flatMap((s) => ownGroups(s.raw));
  own.forEach((g) => g?.id && groups.set(g.id, g.title || g.id));
  return { site, lists, groups: [...groups].map(([id, title]) => ({ id, title })), types: [...new Set([...sources.flatMap((s) => ownTypes(s.raw).map((t) => t.name)), ...site.config.contentTypes.map((t) => t.name)])].filter(Boolean) };
}
