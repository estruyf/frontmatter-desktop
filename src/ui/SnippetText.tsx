// The text of a snippet, in which what there is to fill in is a label and not a code.

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Annotation, EditorState, type Range, StateEffect } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, placeholder, ViewPlugin, WidgetType } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { BLANK, CLOSE, OPEN, piecesOf, type Piece, readTag } from '../core/snippetForm';

export type LabelOf = (name: string) => string;
/** What a mark in the text says. */
export function sayOf({ name = '', part }: Pick<Piece, 'name' | 'part'>, labelOf: LabelOf): string {
  const label = labelOf(name) || 'No name yet';
  return part === 'if' ? `Only with ${label}:` : part === 'unless' ? `Only without ${label}:` : part === 'end' ? 'until here' : part === 'code' ? name : label;
}

class Chip extends WidgetType {
  constructor(readonly name: string, readonly label: string, readonly part: boolean) {
    super();
  }
  override eq(other: Chip) {
    return other.name === this.name && other.label === this.label && other.part === this.part;
  }
  override toDOM() {
    const chip = document.createElement('span');
    chip.className = this.part ? 'blank part' : 'blank';
    chip.textContent = this.label;
    chip.dataset.blank = this.part ? '' : this.name;
    return chip;
  }
  override ignoreEvent() {
    return false;
  }
}

const relabel = StateEffect.define<null>();
const fromOutside = Annotation.define<boolean>();
/** For who knows how it is written: `[[name]]` becomes a label once it is closed. */
const TYPED = /\[\[(\s*[&#^/]?\s*[\w.-]+\s*)\]\]/g;

interface Props {
  value: string;
  disabled: boolean;
  nonce: string;
  labelOf: LabelOf;
  onChange: (value: string) => void;
  /** A label was clicked. */
  onBlank: (name: string) => void;
  onView: (view: EditorView | null) => void;
}

export function SnippetText({ value, disabled, nonce, labelOf, onChange, onBlank, onView }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef({ labelOf, onChange, onBlank });
  latest.current = { labelOf, onChange, onBlank };
  const initial = useRef({ value, nonce, onView });

  useEffect(() => {
    const { value: doc, nonce: cspNonce, onView: tell } = initial.current;
    const draw = (v: EditorView): DecorationSet => {
      const marks: Array<Range<Decoration>> = [];
      for (const m of v.state.doc.toString().matchAll(BLANK)) {
        const tag = readTag(m[1]);
        marks.push(Decoration.replace({ widget: new Chip(tag.name ?? '', sayOf(tag, latest.current.labelOf), !!tag.part) }).range(m.index, m.index + m[0].length));
      }
      return Decoration.set(marks);
    };
    const chips = ViewPlugin.define((v) => ({
      marks: draw(v),
      update(u) {
        if (u.docChanged || u.transactions.some((t) => t.effects.some((e) => e.is(relabel)))) {
          this.marks = draw(u.view);
        }
      },
    }), {
      decorations: (p) => p.marks,
      // The cursor goes over a label in one step, and Backspace takes all of it.
      provide: (p) => EditorView.atomicRanges.of((v) => v.plugin(p)?.marks ?? Decoration.none),
    });
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [
          EditorView.cspNonce.of(cspNonce),
          history(), drawSelection(), chips,
          placeholder('Type the text here'),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Text', 'aria-multiline': 'true' }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          // Copied to somewhere else, it is written as everywhere else.
          EditorView.clipboardOutputFilter.of((text) => text.replaceAll(OPEN, '[[').replaceAll(CLOSE, ']]')),
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged || tr.annotation(fromOutside) || !tr.isUserEvent('input')) {
              return tr;
            }
            const changes: Array<{ from: number; to: number; insert: string }> = [];
            for (const m of tr.newDoc.toString().matchAll(TYPED)) {
              if (tr.changes.touchesRange(tr.changes.invertedDesc.mapPos(m.index, -1), tr.changes.invertedDesc.mapPos(m.index + m[0].length, 1))) {
                changes.push({ from: m.index, to: m.index + m[0].length, insert: `${OPEN}${m[1]}${CLOSE}` });
              }
            }
            return changes.length > 0 ? [tr, { changes, sequential: true }] : tr;
          }),
          EditorView.domEventHandlers({
            click: (e) => {
              const name = (e.target as HTMLElement).closest<HTMLElement>('[data-blank]')?.dataset.blank;
              if (name) {
                latest.current.onBlank(name);
              }
            },
          }),
          EditorView.updateListener.of((u) => u.docChanged && !u.transactions.some((t) => t.annotation(fromOutside)) && latest.current.onChange(u.state.doc.toString())),
        ],
      }),
    });
    view.current = editor;
    tell(editor);
    return () => {
      tell(null);
      editor.destroy();
    };
  }, []);

  // Changed from outside, such as by deleting what there is to fill in.
  useEffect(() => {
    const editor = view.current!;
    if (editor.state.doc.toString() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value }, annotations: fromOutside.of(true) });
    }
  }, [value]);
  const labels = piecesOf(value).map((p) => (p.name ? sayOf(p, labelOf) : '')).join('\n');
  useEffect(() => view.current!.dispatch({ effects: relabel.of(null) }), [labels]);

  return <div ref={host} className="snippet-text" inert={disabled} />;
}
