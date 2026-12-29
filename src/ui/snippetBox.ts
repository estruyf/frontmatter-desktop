// Under a snippet with the cursor in it: which one it is, and the way to its form.

import { type EditorState, type Extension } from '@codemirror/state';
import { EditorView, showTooltip, type Tooltip } from '@codemirror/view';
import { type FoundSnippet, snippetAt } from '../core/snippetFind';
import type { Snippet } from '../core/types';

/** Change a snippet that is in the text. `replace` gives false when the text is another one by now. */
export type ChangeSnippet = (found: FoundSnippet, replace: (text: string) => boolean) => void;
interface Host {
  snippets: () => Snippet[];
  onChange: () => ChangeSnippet | undefined;
}

/** Open the form of the snippet at this place. False when there is none. */
export function openSnippet(view: EditorView, pos: number, host: Host): boolean {
  const change = host.onChange();
  const found = change && !view.state.readOnly ? snippetAt(view.state.doc.toString(), pos, host.snippets()) : null;
  if (!found) {
    return false;
  }
  const { from, to } = found;
  const before = view.state.sliceDoc(from, to);
  change!(found, (text) => {
    if (view.state.sliceDoc(from, to) !== before) {
      return false;
    }
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true, userEvent: 'input' });
    view.focus();
    return true;
  });
  return true;
}

export const snippetBox = (host: Host): Extension => showTooltip.compute(['doc', 'selection'], (state: EditorState): Tooltip | null => {
  const { main } = state.selection;
  const found = main.empty && !state.readOnly && host.onChange() ? snippetAt(state.doc.toString(), main.head, host.snippets()) : null;
  return found && {
    pos: found.from,
    create(view) {
      const dom = document.createElement('div');
      dom.className = 'cm-link-box';
      dom.setAttribute('role', 'group');
      dom.setAttribute('aria-label', 'Snippet');
      const name = document.createElement('span');
      name.textContent = `Snippet: ${found.snippet.title}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button';
      button.textContent = 'Change';
      button.addEventListener('click', () => openSnippet(view, view.state.selection.main.head, host));
      dom.append(name, button);
      // The text keeps its cursor.
      dom.addEventListener('mousedown', (e) => e.preventDefault());
      return { dom };
    },
  };
});
