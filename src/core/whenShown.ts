// A field that is only shown when another one says so. As in the extension, what was in it goes
// away with it, or the site would still use something nobody can see any more.

import { isEmpty, isVisible } from './fields';
import type { Field, FrontMatterData } from './types';

/** What else changes with a change: fields that are no longer shown are emptied, and one that is
 *  back gets what it had (`kept`, which this fills). A value that was already out of sight before
 *  this change is left alone. */
export function alsoChanges(fields: Field[], before: FrontMatterData, name: string, value: unknown, kept: Map<string, unknown>): FrontMatterData {
  const after = { ...before, [name]: value };
  const also: FrontMatterData = {};
  const shown = (f: Field, data: FrontMatterData) => isVisible({ ...f, hidden: false }, data, fields);
  // One field can hang on another that hangs on this one.
  for (let round = 0; round < 5; round++) {
    let done = true;
    for (const f of fields) {
      if (!f.when || !f.name || f.name === name) {
        continue;
      }
      if (shown(f, before) && !shown(f, after) && !isEmpty(after[f.name])) {
        kept.set(f.name, after[f.name]);
        also[f.name] = after[f.name] = undefined;
        done = false;
      } else if (!shown(f, before) && shown(f, after) && isEmpty(after[f.name]) && kept.has(f.name)) {
        also[f.name] = after[f.name] = kept.get(f.name);
        kept.delete(f.name);
        done = false;
      }
    }
    if (done) {
      break;
    }
  }
  return also;
}
