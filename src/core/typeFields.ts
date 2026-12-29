// Fields that pages have already, added to their page type: in the settings file it is in.

import { DEFAULT_CONTENT_TYPE } from './config';
import type { SettingsSource } from './dataForm';
import { addTo } from './jsonc';
import { originOf, TYPES } from './settings';
import { placesOf } from './taxonomyForm';
import type { Field } from './types';

/** The settings files that change, with their new text. Without a page type of this name, the
 *  standard one is written down first, because that is the one such a page has. */
export function addToType(sources: SettingsSource[], type: string, fields: Field[]): Array<{ path: string; text: string }> {
  const place = placesOf(sources).find((t) => t.name === type);
  if (!place) {
    const files = sources.filter((s) => !s.split);
    const home = originOf(files, TYPES) ?? files[0];
    const known = DEFAULT_CONTENT_TYPE.fields.map((f) => f.name);
    return [{ path: home.path, text: addTo(home.text, [TYPES], { ...DEFAULT_CONTENT_TYPE, fields: [...DEFAULT_CONTENT_TYPE.fields, ...fields.filter((f) => !known.includes(f.name))] }) }];
  }
  const added = fields.filter((f) => !place.fields.some((x) => x?.name === f.name));
  const before = sources.find((s) => s.path === place.path)!.text;
  return added.length === 0 ? [] : [{ path: place.path, text: added.reduce((t, f) => addTo(t, [...place.at, 'fields'], f), before) }];
}
