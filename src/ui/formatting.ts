// What the buttons above the text and the "/" menu do.

import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** What a line starts with when it is a list item, a quote or a heading. */
export const LINE_MARK = /^\s*(?:(?:[-*+](?:[ \t]+\[[ xX]\])?|\d+[.)]|>|#{1,6})[ \t]+)+/;

/** Put marks around the selection, or take them away when they are already there. */
export function wrap(view: EditorView, before: string, after = before) {
  view.dispatch(
    view.state.changeByRange((given) => {
      const { doc } = view.state;
      // The mark of a list, a quote or a heading stays in front: around it, it would not work any more.
      const line = doc.lineAt(given.from);
      const marker = LINE_MARK.exec(line.text)?.[0].length ?? 0;
      const start = given.empty ? given.from : Math.min(given.to, Math.max(given.from, line.from + marker));
      const r = EditorSelection.range(start, given.to);
      if (doc.sliceString(r.from - before.length, r.from) === before && doc.sliceString(r.to, r.to + after.length) === after) {
        return {
          changes: [{ from: r.from - before.length, to: r.from }, { from: r.to, to: r.to + after.length }],
          range: EditorSelection.range(r.from - before.length, r.to - before.length),
        };
      }
      return { changes: [{ from: r.from, insert: before }, { from: r.to, insert: after }], range: EditorSelection.range(r.from + before.length, r.to + before.length) };
    }),
  );
  view.focus();
}

/** The lines that are selected, or the one with the cursor. */
function linesOf(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const { doc } = view.state;
  const last = doc.lineAt(to > from ? to - 1 : to).number;
  return Array.from({ length: last - doc.lineAt(from).number + 1 }, (_, i) => doc.line(doc.lineAt(from).number + i));
}

export function prefixLines(view: EditorView, prefix: string) {
  const lines = linesOf(view).map(({ from, text }) => {
    const marker = prefix.startsWith('#') ? text.match(/^#{1,6}(?:[ \t]+|$)/)?.[0] : undefined;
    return { from, marker, matches: marker ? marker.trimEnd() === prefix.trimEnd() : text.startsWith(prefix) };
  });
  const remove = lines.every((l) => l.matches);
  const changes = view.state.changes(lines.map(({ from, marker }) => ({
    from, to: from + (marker?.length ?? (remove ? prefix.length : 0)), insert: remove ? '' : prefix,
  })));
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1) });
  view.focus();
}

const ITEM = /^([ \t]*)([-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)/;
const KINDS = { bullet: /^[-*+][ \t]+(?!\[[ xX]\][ \t])/, number: /^\d/, task: /^[-*+][ \t]+\[/ };

/** Make a list of the lines, change it into another kind of list, or back into text. */
export function toList(view: EditorView, kind: keyof typeof KINDS) {
  const all = linesOf(view);
  // Empty lines between the ones selected stay empty.
  const lines = all.length > 1 ? all.filter((l) => l.text.trim()) : all;
  const remove = lines.length > 0 && lines.every((l) => KINDS[kind].test(l.text.trimStart()) && ITEM.test(l.text));
  let number = 0;
  const changes = view.state.changes(lines.map(({ from, text }) => {
    const [, indent, marker] = ITEM.exec(text) ?? [null, /^[ \t]*/.exec(text)![0], ''];
    const at = from + indent.length;
    return { from: at, to: at + marker.length, insert: remove ? '' : kind === 'number' ? `${++number}. ` : kind === 'task' ? '- [ ] ' : '- ' };
  }));
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1) });
  view.focus();
}

/** Enter on a task without text ends the list. For the editor its box is text, so it would go on. */
export function endTasks(view: EditorView): boolean {
  const { main, ranges } = view.state.selection;
  const line = view.state.doc.lineAt(main.from);
  if (ranges.length > 1 || !main.empty || main.from < line.from + line.text.trimEnd().length || !/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]*$/.test(line.text)) {
    return false;
  }
  view.dispatch({ changes: { from: line.from, to: line.to }, scrollIntoView: true, userEvent: 'input' });
  return true;
}

/** Put something on lines of its own, with an empty line around it. `select` is what to go on typing over. */
function insertBlock(view: EditorView, text: string, select: [from: number, to: number]) {
  const { doc } = view.state;
  const line = doc.lineAt(view.state.selection.main.to);
  const empty = !line.text.trim();
  const above = line.number > 1 && doc.line(line.number - 1).text.trim() !== '';
  const below = line.number < doc.lines && doc.line(line.number + 1).text.trim() !== '';
  const lead = empty ? (above ? '\n' : '') : '\n\n';
  const from = empty ? line.from : line.to;
  view.dispatch({
    changes: { from, to: line.to, insert: lead + text + (below ? '\n' : '') },
    selection: { anchor: from + lead.length + select[0], head: from + lead.length + select[1] },
    scrollIntoView: true,
  });
  view.focus();
}

export function insertTable(view: EditorView) {
  insertBlock(view, '| Name | Description |\n| --- | --- |\n|  |  |\n|  |  |', [2, 6]);
}

export const insertRule = (view: EditorView) => insertBlock(view, '---\n', [4, 4]);

/** A block of code around the selected lines, or an empty one. */
export function codeBlock(view: EditorView) {
  const { from, to } = view.state.selection.main;
  if (from === to) {
    insertBlock(view, '```\n\n```', [4, 4]);
    return;
  }
  const lines = linesOf(view);
  const [start, end] = [lines[0].from, lines.at(-1)!.to];
  // More marks than there are in the text itself, or it would end there.
  const fence = '`'.repeat(Math.max(3, ...(view.state.sliceDoc(start, end).match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
  view.dispatch({ changes: [{ from: start, insert: `${fence}\n` }, { from: end, insert: `\n${fence}` }], selection: { anchor: start + fence.length } });
  view.focus();
}

/** Put blocks of text in the place of the selection, with an empty line around them. */
export function insertBlocks(view: EditorView, text: string) {
  const { doc, selection: { main } } = view.state;
  const [first, last] = [doc.lineAt(main.from), doc.lineAt(main.to)];
  // An empty item of a list, or an empty heading, was only waiting for something.
  const from = main.empty && LINE_MARK.exec(first.text)?.[0] === first.text ? first.from : main.from;
  const before = doc.sliceString(first.from, from).trim() ? '\n\n' : first.number > 1 && doc.line(first.number - 1).text.trim() ? '\n' : '';
  const after = doc.sliceString(main.to, last.to).trim() ? '\n\n' : last.number < doc.lines && doc.line(last.number + 1).text.trim() ? '\n' : '';
  view.dispatch({ changes: { from, to: main.to, insert: before + text + after }, selection: { anchor: from + before.length + text.length }, scrollIntoView: true, userEvent: 'input.paste' });
  view.focus();
}

export function insert(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true });
  view.focus();
}
