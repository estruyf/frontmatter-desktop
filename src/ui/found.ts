// The place in the text that something next to it points at: it stands out until the person
// goes on working.

import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';

export const show = StateEffect.define<{ from: number; to: number }>();
const mark = Decoration.mark({ class: 'cm-found' });

export const found = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(now, tr) {
    const at = tr.effects.find((e) => e.is(show))?.value as { from: number; to: number } | undefined;
    if (at) {
      return at.from < at.to ? Decoration.set(mark.range(at.from, at.to)) : Decoration.none;
    }
    return tr.docChanged || tr.selection ? Decoration.none : now;
  },
  provide: (field) => EditorView.decorations.from(field),
});
