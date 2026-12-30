// The menu that opens with a "/" at the start of a line.

import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';

export interface SlashItem {
  label: string;
  hint?: string;
  run: (view: EditorView) => void;
}

/** Also behind the mark of a list or a quote, but not in the middle of a sentence. */
const START = /^\s*(?:(?:[-*+>]|\d+[.)])\s+)*\/([\p{L}\p{N}]*)$/u;

export const slashMenu = (items: () => SlashItem[]) =>
  autocompletion({
    icons: false,
    override: [
      (context: CompletionContext) => {
        const line = context.state.doc.lineAt(context.pos);
        const typed = START.exec(line.text.slice(0, context.pos - line.from));
        if (!typed || context.state.readOnly) {
          return null;
        }
        for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(context.state).resolveInner(context.pos, -1); node; node = node.parent) {
          if (/Code/.test(node.name)) {
            return null;
          }
        }
        return {
          from: context.pos - typed[1].length,
          options: items().map(({ label, hint, run }, i) => ({
            label,
            detail: hint,
            // The order they are given in, until something is typed.
            boost: -i / 10,
            apply: (view: EditorView, _: unknown, from: number, to: number) => {
              view.dispatch({ changes: { from: from - 1, to } });
              run(view);
            },
          })),
        };
      },
    ],
  });
