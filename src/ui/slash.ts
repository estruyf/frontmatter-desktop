// The menu that opens with a "/" at the start of a line. Behind words there is only AI in it,
// for that line. With "/ai" and a wish behind it, Enter does it without the menu.

import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { type EditorView, keymap } from '@codemirror/view';
import { LINE_MARK } from './formatting';

export interface SlashItem {
  label: string;
  hint?: string;
  run: (view: EditorView) => void;
}

/** Also behind the mark of a list or a quote, but not in the middle of a sentence. */
const START = /^\s*(?:(?:[-*+>]|\d+[.)])\s+)*\/([\p{L}\p{N}]*)$/u;

const BEHIND = /\s\/([\p{L}\p{N}]*)$/u;
/** The command with a wish, which can have spaces in it. */
const COMMAND = /(?:^|\s)(\/ai(?:\s+(.*))?)$/iu;
const SHOWN = 50;

interface Range {
  from: number;
  to: number;
}
export interface SlashAi {
  /** With a wish it is asked at once, without one the person is asked for it. */
  change: (view: EditorView, line: Range, wish?: string) => void;
  /** Goes to the chat with this line. */
  about: (view: EditorView, line: Range) => void;
}

function inCode(state: EditorState, pos: number): boolean {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (/Code/.test(node.name)) {
      return true;
    }
  }
  return false;
}

/** Takes what was typed for the menu out of the line, and gives the line that is left. */
function takeOut(view: EditorView, from: number, to: number): Range {
  const line = view.state.doc.lineAt(from);
  const [before, after] = [line.text.slice(0, from - line.from), line.text.slice(to - line.from)];
  // The space in front of it was typed for it too, unless it belongs to the mark of a list.
  const words = before.slice(LINE_MARK.exec(before)?.[0].length ?? 0).trim();
  const start = words && /^(\s|$)/.test(after) ? line.from + before.trimEnd().length : from;
  view.dispatch({ changes: { from: start, to }, selection: { anchor: start }, userEvent: 'delete' });
  return view.state.doc.lineAt(start);
}

const hasWords = (text: string) => !!text.replace(LINE_MARK, '').trim();

export const slashMenu = (items: () => SlashItem[], ai: () => SlashAi | undefined) => [
  autocompletion({
    icons: false,
    override: [
      (context: CompletionContext): CompletionResult | null => {
        const { state, pos } = context;
        const line = state.doc.lineAt(pos);
        const before = line.text.slice(0, pos - line.from);
        const start = START.exec(before);
        const command = COMMAND.exec(before);
        const typed = start ?? BEHIND.exec(before);
        if ((!typed && !command) || state.readOnly || inCode(state, pos)) {
          return null;
        }
        const tool = ai();
        const option = (label: string, detail: string | undefined, apply: (view: EditorView, line: Range) => void, slash: number): Completion => ({
          label,
          detail,
          apply: (view, _, from, to) => apply(view, takeOut(view, from - slash, to)),
        });
        if (command && !typed) {
          const from = pos - command[1].length;
          const wish = command[2]?.trim() ?? '';
          const filled = hasWords(line.text.slice(0, from - line.from) + line.text.slice(pos - line.from));
          return tool ? { from, filter: false, options: [option(filled ? 'Change this line with AI' : 'Write with AI', wish ? (wish.length > SHOWN ? `${wish.slice(0, SHOWN)}…` : wish) : 'say what should happen', (view, at) => tool.change(view, at, wish), 0)] } : null;
        }
        const word = typed![1];
        const filled = hasWords(before.slice(0, -word.length - 1) + line.text.slice(pos - line.from));
        const options = [
          ...(tool ? [option(filled ? 'Change this line with AI' : 'Write with AI', 'or type /ai and your wish', tool.change, 1)] : []),
          ...(tool && filled ? [option('Ask AI about this line', 'in the chat', tool.about, 1)] : []),
          ...(start ? items().map(({ label, hint, run }) => option(label, hint, run, 1)) : []),
        ];
        // The order they are given in, until something is typed.
        return options.length > 0 ? { from: pos - word.length, options: options.map((o, i) => ({ ...o, boost: -i / 10 })) } : null;
      },
    ],
  }),
  // Also when Enter comes before the menu does.
  keymap.of([{
    key: 'Enter',
    run: (view) => {
      const { state } = view;
      const { main, ranges } = state.selection;
      const line = state.doc.lineAt(main.head);
      const command = main.empty && ranges.length === 1 ? COMMAND.exec(line.text.slice(0, main.head - line.from)) : null;
      const tool = command && ai();
      if (!tool || state.readOnly || inCode(state, main.head)) {
        return false;
      }
      tool.change(view, takeOut(view, main.head - command[1].length, main.head), command[2]?.trim());
      return true;
    },
  }]),
];
