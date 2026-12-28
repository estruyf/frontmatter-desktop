// From the site in the app to its folder on this computer.

import { FolderOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Platform, Site } from '../core/types';
import { openTerminal, showInFolder, startWith } from './api';

/** What the system calls the program that shows folders. */
export const filesIn = (platform?: Platform) => ({ macos: 'Finder', windows: 'File Explorer', linux: 'the file manager' })[platform ?? 'linux'];

/** The ways out to the folder, for the menu and for the list of commands. */
export const waysOut = (site: Site) => [
  { label: `Show in ${filesIn(site.local?.platform)}`, run: () => showInFolder(site) },
  ...(site.local?.terminals ?? []).map((t) => ({ label: `Open in ${t.name}`, run: () => openTerminal(site, t.id) })),
];

export function FolderMenu({ site }: { site: Site }) {
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState(!!site.local?.first);
  useEffect(() => setFirst(!!site.local?.first), [site.local?.first]);
  useEffect(() => {
    const box = ref.current!;
    const place = (e: Event) => {
      setOpen((e as ToggleEvent).newState === 'open');
      if ((e as ToggleEvent).newState === 'open') {
        const at = button.current!.getBoundingClientRect();
        box.style.top = `${at.bottom + 4}px`;
        box.style.right = `${Math.max(8, innerWidth - at.right)}px`;
        setError('');
      }
    };
    box.addEventListener('beforetoggle', place);
    return () => box.removeEventListener('beforetoggle', place);
  }, []);
  return (
    <>
      <button ref={button} className="ghost" popoverTarget="folder-menu" aria-label="Folder of this site" title="Open the folder of this site, or a terminal in it"><FolderOpen size={17} /></button>
      <div ref={ref} id="folder-menu" popover="auto" className="page-menu" role="group" aria-label="Folder of this site">
        {open && <p className="page-path">{site.local!.folder}</p>}
        {open && waysOut(site).map((w) => (
          <button key={w.label} onClick={() => void w.run().then(() => ref.current?.hidePopover(), (e: Error) => setError(e.message))}>{w.label}</button>
        ))}
        {open && (
          <>
            <hr />
            <label className="row menu-check"><input type="checkbox" checked={first} onChange={(e) => {
              const on = e.target.checked;
              setFirst(on);
              startWith(on ? site.repo : null).catch((x: Error) => (setFirst(!on), setError(x.message)));
            }} /> Open this site when the app starts</label>
          </>
        )}
        {error && <p className="notice bad" role="alert">{error}</p>}
      </div>
    </>
  );
}
