// What is looked for in the text of a page: every place stands out, and the one that is
// selected most of all.

import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { findIn, type Range, type Wanted } from '../core/findText';

/** More than that are not marked: the editor would get slow. */
export const MOST = 5000;
interface Finding {
  wanted: Wanted;
  hits: Range[];
  /** The one that is selected, or -1. */
  at: number;
}
const look = StateEffect.define<Wanted | null>();
const match = Decoration.mark({ class: 'cm-match' });
const current = Decoration.mark({ class: 'cm-match cm-match-now' });

export const finding = StateField.define<Finding | null>({
  create: () => null,
  update(now, tr) {
    const asked = tr.effects.find((e) => e.is(look));
    const wanted = asked ? (asked.value as Wanted | null) : now?.wanted;
    if (!wanted || (now && !asked && !tr.docChanged && !tr.selection)) {
      return wanted ? now : null;
    }
    const hits = now && !asked && !tr.docChanged ? now.hits : findIn(tr.newDoc.toString(), wanted, MOST);
    const { from, to } = tr.newSelection.main;
    return { wanted, hits, at: hits.findIndex((h) => h.from === from && h.to === to) };
  },
  provide: (field) => EditorView.decorations.compute([field], (state) => {
    const now = state.field(field);
    return now ? Decoration.set(now.hits.map((h, i) => (i === now.at ? current : match).range(h.from, h.to))) : Decoration.none;
  }),
});

const select = (view: EditorView, hit: Range) => view.dispatch({ selection: { anchor: hit.from, head: hit.to }, effects: EditorView.scrollIntoView(hit.from, { y: 'center' }) });

/** Look for something else, from a place in the text on. Null: stop looking. */
export function lookFor(view: EditorView, wanted: Wanted | null, from = 0) {
  view.dispatch({ effects: look.of(wanted) });
  const hits = view.state.field(finding)?.hits ?? [];
  const first = hits.find((h) => h.from >= from) ?? hits[0];
  if (first) {
    select(view, first);
  }
}

/** The next one, or the one before. After the last one comes the first. */
export function step(view: EditorView, way: 1 | -1) {
  const now = view.state.field(finding);
  if (!now || now.hits.length === 0) {
    return;
  }
  const { from, to } = view.state.selection.main;
  select(view, way > 0 ? now.hits.find((h) => h.from >= to && h.to > from) ?? now.hits[0] : now.hits.findLast((h) => h.to <= from) ?? now.hits.at(-1)!);
}

/** Change the one that is selected and go to the next. Without one, only go there. */
export function replaceOne(view: EditorView, to: string) {
  const now = view.state.field(finding);
  const hit = now?.hits[now.at];
  if (hit && !view.state.readOnly) {
    view.dispatch({ changes: { ...hit, insert: to }, selection: { anchor: hit.from + to.length }, userEvent: 'input.replace' });
  }
  step(view, 1);
}

/** Gives how many there were. */
export function replaceEvery(view: EditorView, to: string): number {
  const now = view.state.field(finding);
  if (!now || view.state.readOnly) {
    return 0;
  }
  const hits = findIn(view.state.doc.toString(), now.wanted);
  view.dispatch({ changes: hits.map((h) => ({ ...h, insert: to })), userEvent: 'input.replace' });
  return hits.length;
}
