// Tab puts an item of a list a level deeper, Shift and Tab bring it back. What is under the item
// goes with it, and the numbers are made right again.

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { type ChangeSpec, type EditorState, type Extension, type TransactionSpec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

interface Item {
  node: SyntaxNode;
  depth: number;
  /** Where its mark starts, seen from the text of the item it is in. */
  inset: number;
  /** The mark, such as `-` or `2.`, and the spaces behind it. */
  mark: string;
  gap: number;
  /** Where its own text starts, counted from the start of the line. */
  column: number;
}
interface Line {
  item: Item;
  first: boolean;
  /** Where the white space at its start is, and how wide that is. */
  from: number;
  to: number;
  column: number;
}

const width = (space: string) => [...space].reduce((at, c) => (c === '\t' ? at + 4 - (at % 4) : at + 1), 0);
const isNumber = (mark: string) => /\d/.test(mark);
/** Marks that make one list together: `1.` and `2.`, but not `-` and `*`. */
const kind = (mark: string) => mark.replace(/\d+/, '1');

/** The item each one is in, by its depth. */
function parentsOf(items: Item[], depth: (item: Item) => number): Map<Item, Item | undefined> {
  const [open, parents]: [Item[], Map<Item, Item | undefined>] = [[], new Map()];
  for (const item of items) {
    open.length = depth(item);
    parents.set(item, open.at(-1));
    open.push(item);
  }
  return parents;
}

/** The items that are numbered together. */
function runsOf(items: Item[], parents: Map<Item, Item | undefined>, mark: (item: Item) => string): Item[][] {
  const last = new Map<Item | undefined, Item[]>();
  const runs: Item[][] = [];
  for (const item of items) {
    const parent = parents.get(item);
    const run = last.get(parent);
    if (run && kind(mark(run[0])) === kind(mark(item))) {
      run.push(item);
    } else {
      runs.push([item]);
      last.set(parent, runs.at(-1)!);
    }
  }
  return runs;
}

/** What is in these lists, or null for one that is written in a way this can't move. */
function read(state: EditorState, lists: SyntaxNode[]): { items: Item[]; lines: Line[] } | null {
  let quotes = 0;
  for (let n = lists[0].parent; n; n = n.parent) {
    if (n.name === 'ListItem') {
      return null;
    }
    quotes += n.name === 'Blockquote' ? 1 : 0;
  }
  const { doc } = state;
  const items: Item[] = [];
  const starts = new Map<number, Item>();
  const parents = new Map<Item, Item | undefined>();
  const collect = (list: SyntaxNode, parent?: Item): boolean => list.getChildren('ListItem').every((node) => {
    const mark = node.getChild('ListMark');
    const line = mark && doc.lineAt(mark.from);
    if (!line || starts.has(line.number)) {
      return false;
    }
    const item: Item = { node, depth: parent ? parent.depth + 1 : 0, inset: 0, mark: state.sliceDoc(mark.from, mark.to), gap: 1, column: 0 };
    items.push(item);
    starts.set(line.number, item);
    parents.set(item, parent);
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (/^(Bullet|Ordered)List$/.test(n.name) && !collect(n, item)) {
        return false;
      }
    }
    return true;
  });
  if (!lists.every((list) => collect(list))) {
    return null;
  }
  const lines: Line[] = [];
  const quote = new RegExp(`^(?: {0,3}> ?){0,${quotes}}`);
  let current: Item | undefined;
  for (let n = doc.lineAt(lists[0].from).number; n <= doc.lineAt(lists.at(-1)!.to).number; n++) {
    const line = doc.line(n);
    const start = starts.get(n);
    current = start ?? current;
    while (!start && current && current.node.to < line.from && parents.get(current)) {
      current = parents.get(current);
    }
    const from = line.from + quote.exec(line.text)![0].length;
    const rest = state.sliceDoc(from, line.to);
    const space = /^\s*/.exec(rest)![0];
    if (!current || (!start && space === rest)) {
      continue;
    }
    const column = width(space);
    if (start) {
      const behind = rest.slice(space.length + start.mark.length);
      const gap = width(/^\s*/.exec(behind)![0]);
      // Without text, or with code right behind the mark, the text starts after one space.
      start.gap = !behind.trim() || gap > 4 ? 1 : gap;
      start.inset = column - (parents.get(start)?.column ?? 0);
      start.column = column + start.mark.length + start.gap;
    }
    lines.push({ item: current, first: !!start, from, to: from + space.length, column });
  }
  return { items, lines };
}

function move(state: EditorState, lists: SyntaxNode[], by: 1 | -1, chosen: (line: Line) => boolean): ChangeSpec[] {
  const found = read(state, lists);
  if (!found) {
    return [];
  }
  const { items, lines } = found;
  const before = parentsOf(items, (i) => i.depth);
  const touched = new Set(lines.filter(chosen).map((l) => l.item));
  const moved = new Set<Item>();
  const above = new Map<Item | undefined, Item>();
  for (const item of items) {
    const parent = before.get(item);
    const previous = above.get(parent);
    above.set(parent, item);
    // Items that are chosen together stay next to each other.
    const can = by < 0 ? item.depth > 0 : !!previous && (!touched.has(previous) || moved.has(previous));
    let inside = parent;
    while (inside && !touched.has(inside)) {
      inside = before.get(inside);
    }
    if (inside ? moved.has(inside) : touched.has(item) && can) {
      moved.add(item);
    }
  }
  if (moved.size === 0) {
    return [];
  }

  const after = parentsOf(items, (i) => i.depth + (moved.has(i) ? by : 0));
  const marks = new Map(items.map((i) => [i, i.mark]));
  const insets = new Map(items.map((i) => [i, i.inset]));
  above.clear();
  for (const item of items) {
    const parent = after.get(item);
    const previous = above.get(parent);
    above.set(parent, item);
    if (parent !== before.get(item)) {
      // In its new place it looks like the one before it.
      insets.set(item, previous ? insets.get(previous)! : 0);
      if (previous && kind(marks.get(previous)!) !== kind(item.mark)) {
        marks.set(item, marks.get(previous)!);
      }
    }
  }
  const old = runsOf(items, before, (i) => i.mark);
  for (const run of runsOf(items, after, (i) => marks.get(i)!)) {
    const [first] = run;
    const same = old.find((r) => r[0] === first && before.get(first) === after.get(first));
    if (!isNumber(marks.get(first)!) || (same && same.length === run.length && same.every((item, i) => item === run[i]))) {
      continue;
    }
    const start = same ? parseInt(first.mark, 10) : 1;
    // Some people write `1.` for every item.
    const step = same && same.length > 1 && parseInt(same[1].mark, 10) === start ? 0 : 1;
    run.forEach((item, i) => marks.set(item, marks.get(item)!.replace(/\d+/, String(start + i * step))));
  }

  const columns = new Map<Item, number>();
  const changes: ChangeSpec[] = [];
  for (const { item, first, from, to, column } of lines) {
    const mark = marks.get(item)!;
    let next = column;
    if (first) {
      const parent = after.get(item);
      next = (parent ? columns.get(parent)! : 0) + insets.get(item)!;
      columns.set(item, next + mark.length + item.gap);
    } else if (column >= item.column) {
      next = column - item.column + columns.get(item)!;
    }
    if (next !== column) {
      changes.push({ from, to, insert: ' '.repeat(next) });
    }
    if (first && mark !== item.mark) {
      changes.push({ from: to, to: to + item.mark.length, insert: mark });
    }
  }
  return changes;
}

/** Move the items with the cursor or the selection in them. Null when that is not in a list. */
export function moveItems(state: EditorState, by: 1 | -1): TransactionSpec | null {
  const { main } = state.selection;
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const from = state.doc.lineAt(main.from).from;
  const end = state.doc.lineAt(main.to);
  // A selection up to the start of a line has nothing of that line.
  const to = !main.empty && main.to === end.from ? main.to - 1 : end.to;
  const groups: SyntaxNode[][] = [];
  let code = false;
  tree.iterate({
    from, to,
    enter: ({ name, node }) => {
      code ||= /^(FencedCode|CodeBlock)$/.test(name) && node.from <= main.from && node.to >= main.to;
      if (!/^(Bullet|Ordered)List$/.test(name) || node.parent?.name === 'ListItem' || groups.some((g) => g.some((l) => l.from === node.from))) {
        return;
      }
      // A list with numbers right under one with dots is another list, but reads as one.
      const lists = [node];
      for (let n = node.prevSibling; n && /List$/.test(n.name); n = n.prevSibling) {
        lists.unshift(n);
      }
      for (let n = node.nextSibling; n && /List$/.test(n.name); n = n.nextSibling) {
        lists.push(n);
      }
      groups.push(lists);
    },
  });
  if (code || groups.length === 0) {
    return null;
  }
  const changes = state.changes(groups.flatMap((lists) => move(state, lists, by, (line) => line.to >= from && line.from <= to)));
  return changes.empty ? {} : { changes, selection: state.selection.map(changes, 1), scrollIntoView: true, userEvent: 'input.indent' };
}

/** Outside a list, Tab goes to the next button or field, as everywhere. In one, that is Escape and then Tab. */
const key = (by: 1 | -1) => ({ state, dispatch }: { state: EditorState; dispatch: (tr: ReturnType<EditorState['update']>) => void }) => {
  const spec = state.readOnly ? null : moveItems(state, by);
  if (spec?.changes) {
    dispatch(state.update(spec));
  }
  return !!spec;
};
export const listLevels: Extension = [
  keymap.of([{ key: 'Tab', run: key(1), shift: key(-1) }]),
  EditorView.domEventObservers({
    // The editor does this too, but not right after a letter: then the "/" menu, still looking
    // whether it should open, takes the Escape. One that closes something you see is only for that.
    keydown: (e, view) => {
      if (e.key === 'Escape' && !view.dom.ownerDocument.querySelector('.cm-tooltip-autocomplete, .cm-proof-card')) {
        view.setTabFocusMode(2000);
      }
    },
  }),
];
