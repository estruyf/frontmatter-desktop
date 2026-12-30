// What is in frontmatter.json, what is wrong with it, and what may be changed from here.
// Changes are made in its text (see jsonc.ts), so comments and order stay as they are.

import { align } from './diff';
import { findNodeAtLocation, parse, type ParseError, parseTree, printParseErrorCode } from 'jsonc-parser';
import { ruleProblem } from './fieldRules';
import { isOwnList } from './fields';
import { readJsonc, setAt } from './jsonc';
import { renderSnippet } from './snippets';
import type { ContentType, Field, Snippet } from './types';

export type Raw = Record<string, unknown>;

export const TYPES = 'frontMatter.taxonomy.contentTypes';
export const FOLDERS = 'frontMatter.content.pageFolders';
export const FIELD_GROUPS = 'frontMatter.taxonomy.fieldGroups';
export const SNIPPETS = 'frontMatter.content.snippets';
export const SCRIPTS = 'frontMatter.custom.scripts';
export const MEDIA_TYPES = 'frontMatter.media.contentTypes';
export const SCHEMA = 'https://frontmatter.codes/frontmatter.schema.json';

/** null when the text is not a JSON object. */
export function readSettings(text: string): Raw | null {
  const value = readJsonc(text);
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

const WRONG: Record<string, string> = {
  PropertyNameExpected: 'a name between double quotes should be here',
  ValueExpected: 'a value should be here',
  ColonExpected: 'a colon is missing',
  CommaExpected: 'a comma is missing',
  CloseBraceExpected: 'a } is missing',
  CloseBracketExpected: 'a ] is missing',
  EndOfFileExpected: 'there is something after the end',
  UnexpectedEndOfString: 'a double quote is missing',
  UnexpectedEndOfComment: 'the comment has no end',
};
/** The first thing that makes the text no settings file, in words. */
export function whatIsBroken(text: string): { line: number; offset: number; text: string } | null {
  if (readSettings(text)) {
    return null;
  }
  const errors: ParseError[] = [];
  parse(text, errors, { allowTrailingComma: true });
  const first = errors.sort((a, b) => a.offset - b.offset)[0];
  const offset = Math.min(first?.offset ?? 0, text.length);
  return { line: text.slice(0, offset).split('\n').length, offset, text: first ? (WRONG[printParseErrorCode(first.error)] ?? 'this is not JSON') : 'the settings should be between { and }' };
}
/** Where a setting begins in the text. */
export function placeOf(text: string, key: string): number | undefined {
  const root = parseTree(text, [], { allowTrailingComma: true });
  return root && findNodeAtLocation(root, [key])?.parent?.offset;
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
export const ownTypes = (raw: Raw) => list<ContentType>(raw[TYPES]);
export const ownFolders = (raw: Raw) => list<Raw>(raw[FOLDERS]);
export interface FieldGroup {
  id: string;
  title?: string;
  description?: string;
  fields: Field[];
}
export const ownGroups = (raw: Raw) => list<FieldGroup>(raw[FIELD_GROUPS]);
export const ownScripts = (raw: Raw) => list<Raw>(raw[SCRIPTS]).filter((s) => s && typeof s === 'object');
/** The file a setting is in: the main one first, then the last one it extends that has it. */
export function originOf<T extends { raw: Raw }>([main, ...extended]: T[], key: string): T | undefined {
  return main && main.raw[key] !== undefined ? main : [...extended].reverse().find((s) => s.raw[key] !== undefined);
}
/** What to write for a setting: nothing when it is what it would be anyway. What another file says
 *  about it would show again when this one says nothing, so then it is written all the same. */
export const unlessUsual = (sources: Array<{ raw: Raw }>, key: string, value: unknown, usual: unknown) =>
  value === usual && sources.filter((s) => s.raw[key] !== undefined).length < 2 ? undefined : value;

/** A setting that is on or off, and off when nobody says anything. `saved`: the files as they were
 *  read, and `now`: what the site does with those. When none of them has it, it can still be on
 *  because of something else, such as a script that makes the settings. */
export function flagOf(sources: Array<{ raw: Raw }>, saved: string[], key: string, now: boolean | undefined) {
  const elsewhere = !!now && !saved.some((text) => readSettings(text)?.[key] !== undefined);
  return { on: !!(originOf(sources, key)?.raw[key] ?? elsewhere), write: (on: boolean) => (elsewhere ? on : unlessUsual(sources, key, on, false)) };
}
export const ownSnippets = (raw: Raw) => (raw[SNIPPETS] && typeof raw[SNIPPETS] === 'object' ? (raw[SNIPPETS] as Record<string, Partial<Snippet>>) : {});

export function snippetFrom(raw: Raw, name: string): Snippet {
  const s = ownSnippets(raw)[name] ?? {};
  const body: unknown = s.body;
  return { ...s, title: s.title || name, body: Array.isArray(body) ? body.join('\n') : typeof body === 'string' ? body : '', fields: list<Field>(s.fields) };
}

/** The places in the folders that name a content type. None when another one has that name. */
export function usesOfType(raw: Raw, index: number): Array<[folder: number, at: number]> {
  const types = ownTypes(raw);
  const name = types[index]?.name;
  if (!name || types.some((t, i) => i !== index && t.name === name)) {
    return [];
  }
  return ownFolders(raw).flatMap((f, i) => list<string>(f.contentTypes).flatMap((n, j): Array<[number, number]> => (n === name ? [[i, j]] : [])));
}

/** Rename a content type, also in the folders that use it. `uses` are those from before the
 *  first letter was typed: on its way, a name can be that of another content type. */
export function renameType(text: string, index: number, to: string, uses = usesOfType(readSettings(text) ?? {}, index)): string {
  let next = setAt(text, [TYPES, index, 'name'], to);
  uses.forEach(([i, j]) => (next = setAt(next, [FOLDERS, i, 'contentTypes', j], to)));
  return next;
}

/** Delete a content type, also from the folders that use it. */
export function removeType(text: string, index: number): string {
  const raw = readSettings(text) ?? {};
  const name = ownTypes(raw)[index]?.name;
  let next = setAt(text, [TYPES, index], undefined);
  ownFolders(raw).forEach((f, i) => {
    const names = list<string>(f.contentTypes);
    if (names.includes(name)) {
      const left = names.filter((n) => n !== name);
      next = setAt(next, [FOLDERS, i, 'contentTypes'], left.length > 0 ? left : undefined);
    }
  });
  return next;
}

type Path = Array<string | number>;
/** Every field in the settings that names a field group, and where it says so. */
export function usesOfGroup(raw: Raw, id: string): Path[] {
  const out: Path[] = [];
  const look = (fields: Field[], path: Path) => fields.forEach((f, i) => {
    if (!f || typeof f !== 'object') {
      return;
    }
    if (Array.isArray(f.fieldGroup)) {
      f.fieldGroup.forEach((g, n) => g === id && out.push([...path, i, 'fieldGroup', n]));
    } else if (f.fieldGroup === id) {
      out.push([...path, i, 'fieldGroup']);
    }
    look(list(f.fields), [...path, i, 'fields']);
  });
  if (id) {
    ownTypes(raw).forEach((t, i) => look(list(t?.fields), [TYPES, i, 'fields']));
    ownGroups(raw).forEach((g, i) => look(list(g?.fields), [FIELD_GROUPS, i, 'fields']));
  }
  return out;
}
/** Take a field group out of the fields that name it. */
export function forgetGroup(text: string, id: string): string {
  // The last first, so that the places of the others stay right.
  return usesOfGroup(readSettings(text) ?? {}, id).reverse().reduce((t, path) => setAt(t, path, undefined), text);
}

export interface Problem {
  text: string;
  /** Front Matter can't work with this, so it must be fixed before saving. */
  serious: boolean;
  /** Something is not filled in yet, as in everything that was just added. Only worth
   *  saying to who wants to save it like that. */
  unfinished?: true;
}

/** What is wrong in the settings, in words. `known` are the content types from other files,
 *  `exists` tells whether a folder (from the site's own folder) has files. */
export function findProblems(raw: Raw, known: string[], exists: (folder: string) => boolean): Problem[] {
  const out: Problem[] = [];
  const add = (serious: boolean, text: string) => out.push({ serious, text });
  const missing = (text: string, serious = true) => out.push({ serious, text, unfinished: true });
  const types = ownTypes(raw);
  const names = types.map((t) => t.name);
  const twice = (all: string[]) => [...new Set(all.filter((n, i) => n && all.indexOf(n) !== i))];
  const checkFields = (fields: Field[], where: string) => {
    const real = fields.filter((f) => f.type !== 'divider' && f.type !== 'heading');
    if (real.some((f) => !f.name?.trim())) {
      missing(`${where} has a field without a name.`);
    }
    twice(real.map((f) => f.name)).forEach((n) => add(true, `${where} has two fields named “${n}”.`));
    for (const f of real) {
      if (f.type === 'choice' && list(f.choices).length === 0) {
        missing(`“${f.title || f.name}” in ${where} has no choices yet.`, false);
      }
      if (f.type === 'fields' || isOwnList(f)) {
        checkFields(list(f.fields), `${where} → ${f.title || f.name}`);
      }
      if (isOwnList(f) && list(f.fields).length === 0) {
        missing(`“${f.title || f.name}” in ${where} has no fields yet.`, false);
      } else if (f.type === 'block' && !isOwnList(f) && list([f.fieldGroup ?? []].flat()).length === 0) {
        missing(`“${f.title || f.name}” in ${where} has no kinds of blocks yet.`, false);
      }
      if (f.type === 'dataFile' && !(f.dataFileId && f.dataFileKey)) {
        missing(`“${f.title || f.name}” in ${where} does not say which data it takes.`, false);
      }
      const rule = ruleProblem(f);
      if (rule) {
        add(false, `“${f.title || f.name}” in ${where} ${rule}.`);
      }
      if (f.when && !fields.some((x) => x.name === f.when!.fieldRef)) {
        add(false, `“${f.title || f.name}” in ${where} depends on “${f.when.fieldRef}”, which isn’t there.`);
      }
    }
    for (const [flag, label] of [['isPublishDate', 'publishing date'], ['isModifiedDate', 'date of the last change'], ['isPreviewImage', 'preview image']] as const) {
      if (real.filter((f) => f[flag]).length > 1) {
        add(false, `${where} has more than one ${label}; the first one counts.`);
      }
    }
  };
  if (names.some((n) => !n?.trim())) {
    missing('A page type has no name.');
  }
  twice(names).forEach((n) => add(true, `There are two page types named “${n}”.`));
  types.forEach((t) => checkFields(list(t.fields), `“${t.name}”`));
  const groups = ownGroups(raw);
  if (groups.some((g) => !g?.id?.trim())) {
    missing('A block has no name.');
  }
  twice(groups.map((g) => g?.id)).forEach((n) => add(true, `There are two blocks named “${n}”.`));
  groups.forEach((g) => checkFields(list(g?.fields), `the block “${g?.title || g?.id}”`));
  for (const name of Object.keys(ownSnippets(raw))) {
    try {
      renderSnippet(snippetFrom(raw, name), {});
    } catch {
      add(true, `The text of the snippet “${name}” has a placeholder that is not closed.`);
    }
  }
  for (const t of list<Raw>(raw[MEDIA_TYPES])) {
    const fields = list<Field>(t?.fields);
    if (fields.some((f) => !f?.name?.trim())) {
      missing(`“${String(t.name || 'Media')}” has a detail without a name.`);
    }
    twice(fields.map((f) => f?.name)).forEach((n) => add(true, `“${String(t.name || 'Media')}” has two details named “${n}”.`));
  }
  ownScripts(raw).forEach((s) => {
    const [title, script] = [String(s.title ?? '').trim(), String(s.script ?? '').trim()];
    if (!title && !script) {
      missing('A script has no name and no file yet.');
    } else if (!title || !script) {
      missing(title ? `The script “${title}” has no file.` : `The script “${script}” has no name.`);
    }
  });
  for (const f of ownFolders(raw)) {
    const title = String(f.title || f.path || 'without a name');
    const path = plainPath(f.path);
    if (typeof f.path !== 'string' || !f.path.trim()) {
      missing(f.title ? `The folder “${title}” has no path.` : 'A folder has no path yet.');
    } else if (!path.includes('*') && !path.includes('{{') && !exists(path)) {
      add(false, `The folder “${title}” (${path || '/'}) has no content yet.`);
    }
    list<string>(f.contentTypes)
      .filter((n) => ![...names, ...known, 'default'].includes(n))
      .forEach((n) => add(false, `The folder “${title}” uses the page type “${n}”, which doesn’t exist.`));
  }
  return out;
}

/** A path as people write it: from the site's own folder, without `[[workspace]]`. */
export const plainPath = (path: unknown) => String(path ?? '').replace('[[workspace]]', '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
export const workspacePath = (path: string) => `[[workspace]]/${plainPath(path)}`;

/** Lines that were removed and added, with where they are. */
export function changedLines(before: string, after: string): Array<{ sign: '-' | '+' | ' '; text: string }> {
  const [a, b] = [before ? before.split('\n') : [], after.split('\n')];
  const steps = align(a, b) ?? [...a.map((text) => ({ sign: '-' as const, text })), ...b.map((text) => ({ sign: '+' as const, text }))];
  const [first, last] = [steps.findIndex((s) => s.sign !== ' '), steps.findLastIndex((s) => s.sign !== ' ')];
  return first < 0 ? [] : steps.slice(first, last + 1);
}
