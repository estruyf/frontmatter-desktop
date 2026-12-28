// The menu of a right-click. Electron has none by itself, and without it nobody finds the
// spelling suggestions.
import { clipboard, type ContextMenuParams, type MenuItemConstructorOptions, shell, type WebContents } from 'electron';

const web = (url: string) => /^https?:\/\//i.test(url);

/** What fits what was clicked. `more` is what the page itself adds. `own` says whether an address is a part of this app. */
export function contextItems(at: ContextMenuParams, page: WebContents, own: (url: string) => boolean, more: MenuItemConstructorOptions[] = []): MenuItemConstructorOptions[] {
  const groups: MenuItemConstructorOptions[][] = [];
  if (at.isEditable && at.misspelledWord) {
    groups.push(
      at.dictionarySuggestions.length > 0
        ? at.dictionarySuggestions.map((word) => ({ label: word, click: () => page.replaceMisspelling(word) }))
        : [{ label: 'No suggestions', enabled: false }],
      [{ label: 'Add to dictionary', click: () => page.session.addWordToSpellCheckerDictionary(at.misspelledWord) }],
    );
  }
  if (more.length > 0) {
    groups.push(more);
  }
  if (web(at.linkURL) && !own(at.linkURL)) {
    groups.push([
      { label: 'Open link in browser', click: () => void shell.openExternal(at.linkURL) },
      { label: 'Copy link', click: () => clipboard.writeText(at.linkURL) },
    ]);
  }
  if (at.mediaType === 'image' && at.hasImageContents) {
    groups.push([{ label: 'Copy image', click: () => page.copyImageAt(at.x, at.y) }]);
  }
  const { canCut, canCopy, canPaste, canSelectAll } = at.editFlags;
  if (at.isEditable) {
    groups.push([
      { role: 'cut', enabled: canCut },
      { role: 'copy', enabled: canCopy },
      { role: 'paste', enabled: canPaste },
      { role: 'pasteAndMatchStyle', label: 'Paste without formatting', enabled: canPaste },
      { type: 'separator' },
      { role: 'selectAll', enabled: canSelectAll },
    ]);
  } else if (at.selectionText.trim()) {
    groups.push([{ role: 'copy', enabled: canCopy }]);
  }
  return groups.flatMap((group, i) => (i > 0 ? [{ type: 'separator' as const }, ...group] : group));
}
