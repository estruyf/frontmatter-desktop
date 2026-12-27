// What one file in a save may look like. Checked by every backend before it writes.

import { isMedia, isSafePath, isWritablePath } from './paths';
import type { FileChange } from './types';

export const isChange = (f: FileChange) =>
  !!f &&
  isSafePath(f.path) &&
  (isWritablePath(f.path) || isMedia(f.path) || /\.(json|ya?ml)$/i.test(f.path)) &&
  (f.baseSha === null || /^[0-9a-f]{40}$/.test(f.baseSha)) &&
  (f.remove === true ? f.baseSha !== null && f.content === undefined && f.base64 === undefined : (typeof f.content === 'string') !== (typeof f.base64 === 'string'));

/** A list of files a save may hold: some, not too many, each one once. */
export const isChangeList = (files: unknown): files is FileChange[] =>
  Array.isArray(files) && files.length > 0 && files.length <= 50 && files.every(isChange) && new Set(files.map((f: FileChange) => f.path)).size === files.length;
