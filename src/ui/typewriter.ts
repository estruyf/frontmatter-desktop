// Writing as on a typewriter: the line you are on stays in the middle, and the paragraph
// around it is the only one that stands out.

import { EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

const now = Decoration.line({ class: 'cm-now' });

/** The first and last line of what is worked on: the paragraph, or all that is selected. */
export function paragraphAt(state: EditorState): [from: number, to: number] {
  const { from, to } = state.selection.main;
  const { doc } = state;
  const blank = (n: number) => !doc.line(n).text.trim();
  let [first, last] = [doc.lineAt(from).number, doc.lineAt(to).number];
  while (!blank(first) && first > 1 && !blank(first - 1)) {
    first--;
  }
  while (!blank(last) && last < doc.lines && !blank(last + 1)) {
    last++;
  }
  return [first, last];
}

export const centre = (view: EditorView) => EditorView.scrollIntoView(view.state.selection.main.head, { y: 'center' });

export const typewriter: Extension = [
  EditorView.editorAttributes.of({ class: 'cm-typewriter' }),
  EditorView.decorations.compute(['doc', 'selection'], (state) => {
    const [first, last] = paragraphAt(state);
    return Decoration.set(Array.from({ length: last - first + 1 }, (_, i) => now.range(state.doc.line(first + i).from)));
  }),
  EditorState.transactionExtender.of((tr) =>
    // Not for the mouse: the text would jump away from under it.
    (tr.docChanged || tr.selection) && !tr.isUserEvent('select.pointer') ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) } : null,
  ),
];
