// The computer's own dialog to choose a file or folder of the site, next to a field with a path.
// Only in the desktop app: a site on GitHub is not on this computer.

import { FolderOpen } from 'lucide-react';
import { createContext, useContext, useState } from 'react';
import { isInside, relative } from '../core/paths';
import { choosePath, type Ref } from './api';

export interface PickOptions {
  kind: 'file' | 'folder';
  /** The kinds of file that fit, such as `mjs`. */
  extensions?: string[];
}

/** The site the dialog is for, and the folder in it that its paths start from. */
export const PickContext = createContext<{ site: Ref; root: string } | null>(null);

export function usePick(at: { site: Ref; root: string } | null) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async ({ kind, extensions }: PickOptions, from: string, onPick: (path: string) => void) => {
    if (!at || busy) {
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { path } = await choosePath(at.site, kind, [at.root, from].filter(Boolean).join('/'), extensions);
      if (path !== null) {
        if (isInside(at.root, path)) {
          onPick(at.root ? relative(at.root, path) : path);
        } else {
          setError(`Choose a ${kind} in “${at.root}”, where the settings of this site are.`);
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { pick, error, busy };
}

/** The button and what went wrong. `from`: the path that is there now, where the dialog opens. */
export function usePickButton({ kind, extensions }: PickOptions, from: string, onPick: (path: string) => void, disabled?: boolean) {
  const at = useContext(PickContext);
  const { pick, error, busy } = usePick(at);
  return {
    button: at && <button type="button" className="button" title={`Choose a ${kind}`} disabled={disabled || busy} onClick={() => void pick({ kind, extensions }, from, onPick)}><FolderOpen size={16} /> Choose…</button>,
    problem: error && <p className="hint bad" role="alert">{error}</p>,
  };
}
