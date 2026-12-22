// Moving unsaved edits onto a version of the file someone else saved in the meantime.

import { parseFile, sameValue } from './frontmatter';
import type { FrontMatterData } from './types';

export interface Rebased {
  /** The body to continue with. */
  body: string;
  /** What both sides changed differently: field names, and `null` for the text. */
  clashes: Array<string | null>;
}

export function rebase(original: string, theirs: string, changes: FrontMatterData, body: string): Rebased {
  const before = parseFile(original);
  const after = parseFile(theirs);
  const clashes: Array<string | null> = Object.keys(changes).filter(
    (k) => !sameValue(before.data[k], after.data[k]) && !sameValue(changes[k], after.data[k]),
  );
  if (body === before.body) {
    return { body: after.body, clashes };
  }
  if (after.body !== before.body && after.body !== body) {
    clashes.push(null);
  }
  return { body, clashes };
}
