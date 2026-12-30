// Something a writer typed at a field with choices, added to the choices for the next time.

import type { SettingsSource } from './dataForm';
import { addTo } from './jsonc';
import { FIELD_GROUPS, ownGroups } from './settings';
import { placesOf } from './taxonomyForm';
import type { Field } from './types';

type Path = Array<string | number>;
const same = (a: Field, b: Field) => a.type === 'choice' && a.name === b.name && JSON.stringify(a.choices ?? []) === JSON.stringify(b.choices ?? []);

function find(fields: unknown, wanted: Field, path: Path): Path | null {
  for (const [i, f] of (Array.isArray(fields) ? (fields as Field[]) : []).entries()) {
    if (!f || typeof f !== 'object') {
      continue;
    }
    const inside = same(f, wanted) ? [...path, i] : find(f.fields, wanted, [...path, i, 'fields']);
    if (inside) {
      return inside;
    }
  }
  return null;
}

/** The settings file that changes, with its new text. The field can be in the page type, in a
 *  group in there, or in a block that the page type uses. Nothing when it isn't there any more. */
export function addChoice(sources: SettingsSource[], type: string, field: Field, value: string): Array<{ path: string; text: string }> {
  const place = placesOf(sources).find((t) => t.name === type);
  const places: Array<[string, Path | null]> = [
    ...(place ? [[place.path, find(place.fields, field, [...place.at, 'fields'])] as [string, Path | null]] : []),
    ...sources.flatMap((s) => (s.split
      ? [[s.path, /\/config\/taxonomy\/fieldgroups\//i.test(s.path) ? find(s.raw.fields, field, ['fields']) : null] as [string, Path | null]]
      : ownGroups(s.raw).map((g, i): [string, Path | null] => [s.path, find(g?.fields, field, [FIELD_GROUPS, i, 'fields'])]))),
  ];
  const [path, at] = places.find(([, p]) => p) ?? [];
  return path && at ? [{ path, text: addTo(sources.find((s) => s.path === path)!.text, [...at, 'choices'], value) }] : [];
}
