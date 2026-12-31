// The text without its Markdown: the marks are there, but not to be seen. The file stays what it
// is, so everything that works on the text goes on working. What is typed around a mark that
// can't be seen has to end up where someone expects it, which is what half of this is about.

import { deleteCharBackward } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, type Extension, Prec, type Range, RangeSet, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, showTooltip, type Tooltip, WidgetType } from '@codemirror/view';
import { wrappedSnippets } from '../core/snippetFind';
import { addColumn, addRow, alignColumn, cellsOf, moveColumn, moveRow, readTable, removeColumn, removeRow, type Side, sideOf, sortRows, type TableText, writeTable } from '../core/table';
import type { Snippet } from '../core/types';
import { LINE_MARK } from './formatting';
import type { Images } from './images';

type SyntaxNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

export interface FormattedHost {
  images: () => Images;
  /** Change the link that the cursor is in. */
  onLink: (view: EditorView) => void;
  /** The snippets of the site, and opening the form of the one at a place. */
  snippets: () => Snippet[];
  onSnippet: (view: EditorView, pos: number) => boolean;
}

const PAIRS: Record<string, string> = { '**': 'StrongEmphasis', _: 'Emphasis', '~~': 'Strikethrough', '`': 'InlineCode' };
const PAIR = /^(StrongEmphasis|Emphasis|Strikethrough|InlineCode)$/;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;

/** Something that is shown as a whole, instead of as text. */
interface Item {
  from: number;
  to: number;
  /** What can be written in it: the description of an image, or a caption. */
  words?: { from: number; to: number };
  url?: { from: number; to: number };
}
interface Pending {
  mark: string;
  /** Where the first mark starts, and where the cursor is: right in front of the last one. */
  from: number;
  at: number;
}
interface Drawn {
  all: DecorationSet;
  /** Where the cursor can't stand. */
  atomic: RangeSet<Decoration>;
  /** Marks inside a line that come in pairs, as places. */
  inline: Array<{ from: number; to: number }>;
  items: Item[];
  /** The one that is shown as Markdown, to change it. */
  raw: { from: number; to: number } | null;
  /** Something is shown as Markdown because the cursor is in the part that is hidden otherwise. */
  writing: boolean;
}

/* ---- Finding things ---- */

/** The parts of something between marks: `**`, the words, `**`. */
function partsOf(node: SyntaxNode) {
  const [first, last] = [node.firstChild!, node.lastChild!];
  return { from: node.from, start: first.to, end: last.from, to: node.to };
}
function around(state: EditorState, name: RegExp, from: number, to = from): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(side === 1 ? from : to, side); n; n = n.parent) {
      if (name.test(n.name) && n.from <= from && n.to >= to) {
        return n;
      }
    }
  }
  return null;
}
const isLink = (n: SyntaxNode) => !!(n.getChild('URL') || n.getChild('LinkLabel'));
export function linkAt(state: EditorState) {
  const { from, to } = state.selection.main;
  const node = around(state, /^Link$/, from, to);
  if (!node || !isLink(node)) {
    return null;
  }
  const marks = node.getChildren('LinkMark');
  const url = node.getChild('URL');
  return { from: node.from, to: node.to, text: state.sliceDoc(marks[0].to, marks[1].from), url: url ? state.sliceDoc(url.from, url.to) : '' };
}

/** Marks with the cursor between them that are no Markdown yet: nothing is in them, or the last
 *  thing typed was a space. */
function pendingAt(state: EditorState): Pending | null {
  const { main } = state.selection;
  if (!main.empty) {
    return null;
  }
  const line = state.doc.lineAt(main.head);
  const [before, after] = [line.text.slice(0, main.head - line.from), line.text.slice(main.head - line.from)];
  for (const mark of ['**', '~~', '`', '_', '*']) {
    if (!after.startsWith(mark)) {
      continue;
    }
    const at = before.lastIndexOf(mark);
    const inner = before.slice(at + mark.length);
    if (at >= 0 && (inner === '' || (mark !== '`' && /^\S.*\s$/.test(inner)))) {
      return { mark, from: line.from + at, at: main.head };
    }
    return null;
  }
  return null;
}

/* ---- What is drawn instead ---- */

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> & { label?: string } = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const { label, ...rest } = props;
  const el = document.createElement(tag);
  Object.assign(el, rest);
  if (label) {
    el.setAttribute('aria-label', label);
  }
  el.append(...children);
  return el;
}
const button = (name: string, run: () => void) => {
  const el = make('button', { type: 'button', className: 'button', textContent: name });
  el.addEventListener('click', run);
  return el;
};

/** The mark of a list. */
class Mark extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: Mark) {
    return other.text === this.text;
  }
  toDOM() {
    return make('span', { className: 'cm-bullet', textContent: this.text });
  }
  ignoreEvent() {
    return false;
  }
}
class Task extends WidgetType {
  constructor(readonly done: boolean) {
    super();
  }
  eq(other: Task) {
    return other.done === this.done;
  }
  toDOM(view: EditorView) {
    const box = make('input', { type: 'checkbox', checked: this.done, disabled: view.state.readOnly, label: 'Done' });
    box.addEventListener('change', () => {
      const from = view.posAtDOM(box);
      const at = from + view.state.doc.lineAt(from).text.slice(from - view.state.doc.lineAt(from).from).indexOf('[') + 1;
      view.dispatch({ changes: { from: at, to: at + 1, insert: box.checked ? 'x' : ' ' }, userEvent: 'input' });
    });
    return make('span', { className: 'cm-bullet cm-task' }, box);
  }
}
class Rule extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    return make('span', { className: 'cm-rule' });
  }
  ignoreEvent() {
    return false;
  }
}

const itemOf = (view: EditorView, dom: HTMLElement) => {
  const at = view.posAtDOM(dom);
  return view.state.field(drawn).items.find((i) => i.from <= at && at <= i.to);
};
const remove = (view: EditorView, dom: HTMLElement) => {
  const item = itemOf(view, dom);
  if (item) {
    view.dispatch({ changes: { from: item.from, to: item.to }, selection: { anchor: item.from }, userEvent: 'delete' });
    view.focus();
  }
};
const showRaw = (view: EditorView, dom: HTMLElement) => {
  const item = itemOf(view, dom);
  if (item) {
    view.dispatch({ effects: openRaw.of({ from: item.from, to: item.to }), selection: { anchor: item.from } });
    view.focus();
  }
};

/** An image, or a block of the site itself such as `{{< caption "…" >}}`. */
class Card extends WidgetType {
  constructor(readonly host: FormattedHost, readonly name: string, readonly url: string | null, readonly about: string, readonly words: string | null, readonly whole: boolean) {
    super();
  }
  eq(o: Card) {
    return o.name === this.name && o.url === this.url && o.about === this.about && o.words === this.words && o.whole === this.whole;
  }
  /** Not drawn again while someone types in it. */
  updateDOM(dom: HTMLElement) {
    const input = dom.querySelector('input');
    if (dom.dataset.kind !== this.kind || !input || this.words === null) {
      return false;
    }
    if (tidy(input.value) !== this.words) {
      input.value = this.words;
    }
    return true;
  }
  get kind() {
    return JSON.stringify([this.name, this.url, this.about, this.whole]);
  }
  toDOM(view: EditorView) {
    const card = make('span', { className: `cm-card${this.whole ? '' : ' cm-chip'}` });
    card.dataset.kind = this.kind;
    if (this.url) {
      const img = make('img', { src: this.url, alt: this.words ?? '' });
      img.addEventListener('load', () => view.requestMeasure());
      card.append(img);
    }
    const bar = make('span', { className: 'cm-card-bar' });
    if (this.name || !this.url) {
      bar.append(make('span', { className: 'cm-card-name', title: this.about, textContent: this.name || 'Image' }));
    }
    if (!this.url) {
      bar.append(make('span', { className: 'cm-card-about', title: this.about, textContent: this.about }));
    }
    if (this.words !== null) {
      const name = this.name ? 'Caption' : 'Describe this image';
      const input = make('input', { value: this.words, label: name, placeholder: `${name}…`, disabled: view.state.readOnly });
      input.addEventListener('input', () => {
        const at = itemOf(view, card)?.words;
        if (at) {
          view.dispatch({ changes: { ...at, insert: this.name ? tidy(input.value).replace(/"/g, '&quot;').replace(/'/g, '&#39;') : tidy(input.value) }, userEvent: 'input.type' });
        }
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          const item = itemOf(view, card);
          view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, item?.to ?? 0) } });
          view.focus();
        }
      });
      bar.append(input);
    }
    if (!view.state.readOnly) {
      if (this.name) {
        bar.append(button('Edit', () => {
          const item = itemOf(view, card);
          // Without a form for it, it is changed as it is written.
          if (item && !this.host.onSnippet(view, item.from + 1)) {
            showRaw(view, card);
          }
        }));
      } else {
        bar.append(button('Replace', () => this.host.images().choose((picked) => {
          const at = itemOf(view, card)?.url;
          if (at) {
            view.dispatch({ changes: { ...at, insert: picked.value.replace(/ /g, '%20') }, userEvent: 'input' });
          }
        })));
      }
      bar.append(button('Remove', () => remove(view, card)));
    }
    card.append(bar);
    return card;
  }
}
/** What can be in a caption: one line, and no mark that ends it. */
const tidy = (text: string) => text.replace(/[[\]\n\\]/g, '');

const cellText = (raw: string) => raw.trim().replace(/\\\|/g, '|');
const cellRaw = (text: string) => ` ${text.trim().replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')} `;

type Choice = [name: string, run: () => void];
/** A button with a menu in the top layer, so that the table does not cut it off. */
const menuButton = (name: string, about: () => string, choices: () => Choice[], onOpen: () => void, onClose: () => void) => {
  const el = button(`${name} ▾`, () => {
    onOpen();
    const box = make('div', { className: 'page-menu', label: about() }, make('p', { className: 'hint', textContent: about() }), ...choices().map(([label, run]) => {
      const item = make('button', { type: 'button', textContent: label });
      item.addEventListener('click', () => (box.hidePopover(), run()));
      return item;
    }));
    box.setAttribute('role', 'group');
    box.popover = 'auto';
    box.addEventListener('toggle', (e) => {
      if ((e as ToggleEvent).newState === 'closed') {
        box.remove();
        onClose();
      }
    });
    el.after(box);
    box.showPopover();
    const place = el.getBoundingClientRect();
    const below = place.bottom + 4 + box.offsetHeight <= innerHeight - 8;
    box.style.top = `${below ? place.bottom + 4 : Math.max(8, place.top - box.offsetHeight - 4)}px`;
    box.style.left = `${Math.max(8, Math.min(place.left, innerWidth - box.offsetWidth - 8))}px`;
    box.querySelector('button')?.focus({ preventScroll: true });
  });
  el.setAttribute('aria-label', name);
  el.setAttribute('aria-haspopup', 'true');
  return el;
};

class Table extends WidgetType {
  readonly rows: string[][];
  /** On which side the words of each column are. */
  readonly sides: Array<Side | null>;
  constructor(readonly source: string) {
    super();
    this.rows = source.split('\n').filter((_, i) => i !== 1).map((line) => cellsOf(line).map(({ from, to }) => cellText(line.slice(from, to))));
    const rule = source.split('\n')[1] ?? '';
    this.sides = cellsOf(rule).map(({ from, to }) => sideOf(rule.slice(from, to).trim()));
  }
  private lineUp(dom: HTMLElement) {
    dom.querySelectorAll('textarea').forEach((cell, i) => (cell.style.textAlign = this.sides[i % this.width] ?? ''));
  }
  eq(other: Table) {
    return other.source === this.source;
  }
  get width() {
    return this.rows[0].length;
  }
  updateDOM(dom: HTMLElement) {
    const cells = [...dom.querySelectorAll('textarea')];
    if (dom.dataset.size !== `${this.rows.length}x${this.width}`) {
      return false;
    }
    cells.forEach((cell, i) => {
      const text = this.rows[Math.floor(i / this.width)][i % this.width] ?? '';
      if (cellText(cellRaw(cell.value)) !== text) {
        cell.value = text;
      }
    });
    this.lineUp(dom);
    return true;
  }
  toDOM(view: EditorView) {
    const { readOnly } = view.state;
    const wrap = make('div', { className: 'cm-card cm-table' });
    /** The cell someone was in last: what the menus of rows and columns are about. */
    let at = { row: this.rows.length - 1, column: this.width - 1 };
    wrap.dataset.size = `${this.rows.length}x${this.width}`;
    const change = (edit: (lines: string[]) => void) => {
      const item = itemOf(view, wrap);
      if (item) {
        const lines = view.state.sliceDoc(item.from, item.to).split('\n');
        const before = lines.join('\n');
        edit(lines);
        const after = lines.join('\n');
        if (before !== after) {
          view.dispatch({ changes: { from: item.from, to: item.to, insert: after }, userEvent: 'input.type' });
        }
      }
    };
    /** Change the shape of the table, and go to a cell of what comes of it. */
    const reshape = (edit: (table: TableText) => TableText, row: number, column: number) => {
      // It is drawn anew, in the same place among the other tables.
      const index = [...view.dom.querySelectorAll('.cm-table')].indexOf(wrap);
      change((lines) => {
        const lead = /^\s*/.exec(lines[1] ?? '')![0];
        lines.splice(0, lines.length, ...writeTable(edit(readTable(lines))).map((l, i) => (i === 0 ? l : lead + l)));
      });
      const now = view.dom.querySelectorAll('.cm-table')[index];
      const last = now?.querySelectorAll('tr').length - 1;
      now?.querySelectorAll('tr')[Math.max(0, Math.min(row, last))]?.querySelectorAll('textarea')[Math.max(0, column)]?.focus();
    };
    const rowMenu = (): Choice[] => {
      const { row, column } = at;
      return [
        ...(row > 0 ? [['Add a row above', () => reshape((t) => addRow(t, row), row, column)] as Choice] : []),
        ['Add a row below', () => reshape((t) => addRow(t, row + 1), row + 1, column)],
        ...(row > 1 ? [['Move up', () => reshape((t) => moveRow(t, row, row - 1), row - 1, column)] as Choice] : []),
        ...(row > 0 && row < this.rows.length - 1 ? [['Move down', () => reshape((t) => moveRow(t, row, row + 1), row + 1, column)] as Choice] : []),
        ...(row > 0 ? [['Remove this row', () => reshape((t) => removeRow(t, row), row, column)] as Choice] : []),
      ];
    };
    const columnMenu = (): Choice[] => {
      const { row, column } = at;
const side = wrap.querySelectorAll('textarea')[column]?.style.textAlign;
      const align = (name: string, to: Side): Choice[] => (side === to ? [] : [[name, () => reshape((t) => alignColumn(t, column, to), row, column)]]);
      return [
        ['Add a column to the left', () => reshape((t) => addColumn(t, column), row, column)],
        ['Add a column to the right', () => reshape((t) => addColumn(t, column + 1), row, column + 1)],
        ...(column > 0 ? [['Move to the left', () => reshape((t) => moveColumn(t, column, column - 1), row, column - 1)] as Choice] : []),
        ...(column < this.width - 1 ? [['Move to the right', () => reshape((t) => moveColumn(t, column, column + 1), row, column + 1)] as Choice] : []),
        ...(this.rows.length > 2 ? [['Sort from low to high', () => reshape((t) => sortRows(t, column), 0, column)], ['Sort from high to low', () => reshape((t) => sortRows(t, column, true), 0, column)]] as Choice[] : []),
        ...align('Align to the left', 'left'), ...align('Align to the middle', 'center'), ...align('Align to the right', 'right'),
        ...(this.width > 1 ? [['Remove this column', () => reshape((t) => removeColumn(t, column), row, column - 1)] as Choice] : []),
      ];
    };
    const mark = (cells: 'row' | 'column' | null) => [...wrap.querySelectorAll('tr')].forEach((tr, r) => [...tr.children].forEach((td, c) => td.classList.toggle('picked', (cells === 'row' && r === at.row) || (cells === 'column' && c === at.column))));
    /** The line of the file: the second one has only dashes. */
    const lineOf = (row: number) => (row === 0 ? 0 : row + 1);
    const cell = (row: number, column: number) => {
      const box = make('textarea', { rows: 1, value: this.rows[row][column] ?? '', disabled: readOnly, label: row === 0 ? `Column ${column + 1}` : `Row ${row}, column ${column + 1}` });
      box.addEventListener('input', () => change((lines) => {
        const line = lines[lineOf(row)];
        const cells = cellsOf(line);
        const at = cells[column];
        // A row can have fewer cells than there are columns.
        lines[lineOf(row)] = at ? line.slice(0, at.from) + cellRaw(box.value) + line.slice(at.to) : `${line.replace(/\|?\s*$/, '')}|${' |'.repeat(column - cells.length)}${cellRaw(box.value)}|`;
      }));
      box.addEventListener('focus', () => (at = { row, column }));
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          wrap.querySelectorAll('textarea')[(row + 1) * this.width + column]?.focus();
        }
      });
      return make(row === 0 ? 'th' : 'td', {}, box);
    };
    const line = (row: number) => make('tr', {}, ...Array.from({ length: this.width }, (_, c) => cell(row, c)));
    wrap.append(make('table', {}, make('thead', {}, line(0)), make('tbody', {}, ...this.rows.slice(1).map((_, i) => line(i + 1)))));
    this.lineUp(wrap);
    if (!readOnly) {
      wrap.append(make('span', { className: 'cm-card-bar' },
        button('Add row', () => reshape((t) => addRow(t, t.rows.length), this.rows.length, 0)),
        button('Add column', () => reshape((t) => addColumn(t, t.rules.length), 0, this.width)),
        menuButton('Row', () => `Row ${at.row === 0 ? 'with the names' : at.row}`, rowMenu, () => mark('row'), () => mark(null)),
        menuButton('Column', () => `Column ${at.column + 1}`, columnMenu, () => mark('column'), () => mark(null)),
        button('Edit as Markdown', () => showRaw(view, wrap)),
        button('Remove', () => remove(view, wrap))));
    }
    return wrap;
  }
}

/* ---- Where it is drawn ---- */

const openRaw = StateEffect.define<{ from: number; to: number }>();
const BLOCK = /\{\{[<%]-?\s*(\/?[\w./-]+)([\s\S]*?)\/?-?[>%]\}\}/g;
const hidden = Decoration.replace({});
const asLine = (name: string) => Decoration.line({ class: name });
const asMark = (name: string) => Decoration.mark({ class: name });

/** The words as someone reads them: `&#39;` is an apostrophe. */
const decode = (text: string) => (text.includes('&') ? (new DOMParser().parseFromString(text, 'text/html').body.textContent ?? text) : text);

function draw(state: EditorState, host: FormattedHost, raw: Drawn['raw']): Drawn {
  const { doc } = state;
  const text = doc.toString();
  const all: Array<Range<Decoration>> = [];
  const atomic: Array<Range<Decoration>> = [];
  const inline: Drawn['inline'] = [];
  const items: Item[] = [];
  const put = (from: number, to: number, what: Decoration) => {
    if (from < to) {
      all.push(what.range(from, to));
      atomic.push(what.range(from, to));
    }
  };
  /** One of two that belong together. */
  const hide = (from: number, to: number) => {
    if (from < to) {
      put(from, to, hidden);
      inline.push({ from, to });
    }
  };
  const lines = (from: number, to: number, name: string) => {
    for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
      all.push(asLine(name).range(doc.line(n).from));
    }
  };
  // Someone types an address between its brackets: hidden from the first letter, the rest would end up behind it.
  let writing = false;
  const isWriting = (from: number, to: number) => {
    const { main } = state.selection;
    const now = main.empty && main.head > from && main.head < to;
    writing ||= now;
    return now;
  };
  /** Nothing else is on its lines. */
  const isAlone = (from: number, to: number) => !text.slice(doc.lineAt(from).from, from).trim() && !text.slice(to, doc.lineAt(to).to).trim();
  const card = (item: Item, widget: Card) => {
    const [from, to] = widget.whole ? [doc.lineAt(item.from).from, doc.lineAt(item.to).to] : [item.from, item.to];
    items.push({ ...item, from, to });
    put(from, to, Decoration.replace({ widget, block: widget.whole }));
  };
  const blank = (from: number) => /[ \t]/.test(text[from] ?? '');
  // All of a long page at once, or its end would show its marks for a moment.
  const tree = ensureSyntaxTree(state, doc.length, 100) ?? syntaxTree(state);
  const isRaw = (from: number, to: number) => !!raw && raw.from < to && raw.to > from;
  if (raw) {
    lines(raw.from, raw.to, 'cm-raw');
  }

  const pending = pendingAt(state);
  if (pending) {
    const { mark, from, at } = pending;
    hide(from, from + mark.length);
    hide(at, at + mark.length);
    if (from + mark.length < at) {
      all.push(asMark(`cm-as-${PAIRS[mark === '*' ? '_' : mark]}`).range(from + mark.length, at));
    }
  }

  // First the blocks of the site itself: what is in them is no Markdown.
  const blocks: Array<{ from: number; to: number }> = [];
  const inCode = (from: number) => {
    for (let n: SyntaxNode | null = tree.resolveInner(from, 1); n; n = n.parent) {
      if (/Code/.test(n.name)) {
        return true;
      }
    }
    return false;
  };
  for (const { from, to, name, found } of text.includes('FM:Snippet:Start') ? wrappedSnippets(text, host.snippets()) : []) {
    if (inCode(from)) {
      continue;
    }
    blocks.push({ from, to });
    if (!isRaw(from, to)) {
      const said = Object.values(found?.values ?? {}).filter((v) => v.trim());
      const image = said.find((v) => IMAGE.test(v));
      card({ from, to }, new Card(host, name, image ? host.images().urlFor(image) : null, said.join(' · ').replace(/\s+/g, ' '), null, isAlone(from, to)));
    }
  }
  for (const m of text.matchAll(BLOCK)) {
    const [from, to] = [m.index, m.index + m[0].length];
    if (inCode(from) || blocks.some((b) => b.from <= from && b.to >= to)) {
      continue;
    }
    blocks.push({ from, to });
    if (isRaw(from, to) || isWriting(from, to)) {
      continue;
    }
    const start = from + m[0].indexOf(m[2], m[0].indexOf(m[1]) + m[1].length);
    // The names in front of a `=` are left out.
    const values = [...m[2].matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"'=]+)(?![^\s"'=]|\s*=)/g)].map((v) => {
      const value = v[1] ?? v[2] ?? v[3];
      const at = start + v.index + (v[3] === undefined ? 1 : 0);
      return { value, quoted: v[3] === undefined, from: at, to: at + value.length };
    });
    const image = values.find((v) => IMAGE.test(v.value) && !v.value.startsWith('data:'));
    const url = image ? host.images().urlFor(image.value) : null;
    const words = image && values.find((v) => v.quoted && v !== image && !v.value.startsWith('data:') && !IMAGE.test(v.value) && /\p{L}/u.test(v.value) && /\s/.test(v.value));
    const whole = isAlone(from, to);
    const about = values.filter((v) => v !== words && !v.value.startsWith('data:')).map((v) => decode(v.value)).join(' · ');
    card({ from, to, words: words && { from: words.from, to: words.to } }, new Card(host, m[1], url, about, words ? decode(words.value) : null, whole));
  }
  const inBlock = (from: number, to: number) => blocks.some((b) => b.from < to && b.to > from);

  tree.iterate({
    enter(ref) {
      const { name, from, to } = ref;
      if (name === 'Document') {
        return;
      }
      if (blocks.some((b) => b.from <= from && b.to >= to) || (raw && raw.from <= from && raw.to >= to)) {
        return false;
      }
      if (pending && /^(HorizontalRule|FencedCode)$/.test(name) && from <= pending.at && to >= pending.from) {
        return false;
      }
      const node = ref.node;
      if (PAIR.test(name)) {
        const p = partsOf(node);
        if (!inBlock(p.from, p.start) && !inBlock(p.end, p.to) && p.start <= p.end && node.firstChild!.from !== node.lastChild!.from) {
          hide(p.from, p.start);
          hide(p.end, p.to);
          all.push(asMark(`cm-as-${name}`).range(p.from, p.to));
        }
        return name === 'InlineCode' ? false : undefined;
      }
      switch (name) {
        case 'HeaderMark': {
          const line = doc.lineAt(from);
          if (/^Setext/.test(node.parent?.name ?? '')) {
            put(from, to, hidden);
          } else if (!line.text.slice(0, from - line.from).trim()) {
            // "#" with nothing after it can still become anything.
            let end = to;
            while (blank(end)) {
              end++;
            }
            put(from, end > to ? end : from, hidden);
          } else {
            put(from - (blank(from - 1) ? 1 : 0), to, hidden);
          }
          return;
        }
        case 'QuoteMark':
          put(from, to + (blank(to) ? 1 : 0), hidden);
          return;
        case 'Blockquote':
          lines(from, to, 'cm-quote');
          return;
        case 'ListMark': {
          if (!blank(to)) {
            return;
          }
          let depth = 0;
          for (let n = node.parent; n; n = n.parent) {
            depth += n.name === 'ListItem' ? 1 : 0;
          }
          const line = doc.lineAt(from);
          const task = node.parent?.getChild('Task')?.getChild('TaskMarker');
          const mark = text.slice(from, to);
          const what = task ? new Task(/x/i.test(text.slice(task.from, task.to))) : new Mark(/\d/.test(mark) ? mark : '•');
          all.push(asLine(`cm-item cm-item-${Math.min(depth, 6)}`).range(line.from));
          if (!line.text.slice(0, from - line.from).trim()) {
            put(line.from, from, hidden);
          }
          const end = task ? task.to : to;
          put(from, end + (blank(end) ? 1 : 0), Decoration.replace({ widget: what }));
          return;
        }
        case 'HorizontalRule':
          put(from, to, Decoration.replace({ widget: new Rule() }));
          return;
        case 'Escape':
          hide(from, from + 1);
          return;
        case 'HardBreak':
          if (text[from] === '\\') {
            put(from, from + 1, hidden);
          }
          return;
        case 'FencedCode': {
          lines(from, to, 'cm-code');
          const marks = node.getChildren('CodeMark');
          const info = node.getChild('CodeInfo');
          put(marks[0].from, marks[0].to, hidden);
          if (info) {
            all.push(asMark('cm-code-name').range(info.from, info.to));
          }
          if (marks.length > 1) {
            put(marks[1].from, marks[1].to, hidden);
          }
          return false;
        }
        case 'Autolink':
          node.getChildren('LinkMark').forEach((m) => hide(m.from, m.to));
          return false;
        case 'Link': {
          const marks = node.getChildren('LinkMark');
          // Words between brackets are not always a link.
          if (isLink(node) && marks.length > 1 && !isWriting(marks[1].from, to)) {
            hide(marks[0].from, marks[0].to);
            hide(marks[1].from, to);
            all.push(asMark('cm-as-Link').range(from, to));
          }
          return;
        }
        case 'LinkMark': case 'URL': case 'LinkTitle': case 'LinkLabel':
          return false;
        case 'Image': {
          const [marks, url] = [node.getChildren('LinkMark'), node.getChild('URL')];
          if (url && marks.length > 1 && doc.lineAt(from).number === doc.lineAt(to).number && !isWriting(from, to)) {
            const src = text.slice(url.from, url.to);
            let path = src;
            try {
              path = decodeURI(src);
            } catch {
              // Shown the way it is written.
            }
            card({ from, to, words: { from: marks[0].to, to: marks[1].from }, url: { from: url.from, to: url.to } }, new Card(host, '', host.images().urlFor(src) ?? host.images().urlFor(path), path, text.slice(marks[0].to, marks[1].from), isAlone(from, to)));
          }
          return false;
        }
        case 'Table': {
          const [first, last] = [doc.lineAt(from), doc.lineAt(to)];
          // One in a list or a quote has marks in front of it.
          if (first.from === from && node.parent?.name === 'Document' && !inBlock(from, to) && last.number > first.number) {
            items.push({ from, to: last.to });
            put(from, last.to, Decoration.replace({ widget: new Table(text.slice(from, last.to)), block: true }));
            return false;
          }
          return;
        }
      }
    },
  });
  return { all: Decoration.set(all, true), atomic: RangeSet.of(atomic, true), inline: inline.sort((a, b) => a.from - b.from), items, raw, writing };
}

const settings = StateField.define<FormattedHost | null>({ create: () => null, update: (now) => now });
const drawn = StateField.define<Drawn>({
  create: (state) => draw(state, state.field(settings)!, null),
  update(now, tr) {
    const opened = tr.effects.find((e) => e.is(openRaw))?.value as Drawn['raw'] | undefined;
    let raw = opened ?? (now.raw && { from: tr.changes.mapPos(now.raw.from, -1), to: tr.changes.mapPos(now.raw.to, 1) });
    const { head } = tr.newSelection.main;
    if (raw && (head < raw.from || head > raw.to)) {
      raw = null;
    }
    const same = !tr.docChanged && !opened && !!raw === !!now.raw && syntaxTree(tr.state) === syntaxTree(tr.startState);
    if (same && (!tr.selection || (!now.writing && !pendingAt(tr.state) && !pendingAt(tr.startState)))) {
      return now;
    }
    return draw(tr.state, tr.state.field(settings)!, raw);
  },
  provide: (field) => [
    EditorView.decorations.from(field, (d) => d.all),
    EditorView.atomicRanges.of((view) => view.state.field(field, false)?.atomic ?? RangeSet.empty),
  ],
});
export const isFormatted = (state: EditorState) => !!state.field(drawn, false);

/* ---- Writing in it ---- */

/** Bold and the like for what is selected: on, off, or off for a part of it. */
export function toggleMark(view: EditorView, wanted: string) {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const pending = pendingAt(state);
  const name = new RegExp(`^${PAIRS[wanted]}$`);
  const word = (at: number) => /[\p{L}\p{N}]/u.test(state.sliceDoc(at, at + 1));
  const node = around(state, name, from, to);
  if (empty && pending && PAIRS[pending.mark === '*' ? '_' : pending.mark] === PAIRS[wanted]) {
    view.dispatch({ selection: { anchor: pending.at + pending.mark.length } });
  } else if (node && node.firstChild) {
    const p = partsOf(node);
    const [open, close] = [state.sliceDoc(p.from, p.start), state.sliceDoc(p.end, p.to)];
    if (empty && from >= p.end) {
      view.dispatch({ selection: { anchor: p.to } });
    } else {
      const [a, b] = empty ? [p.start, p.end] : [Math.max(from, p.start), Math.min(to, p.end)];
      const [before, after] = [state.sliceDoc(p.start, a), state.sliceDoc(b, p.end)];
      const changes = state.changes([
        before.trim() ? { from: p.start + before.trimEnd().length, insert: close } : { from: p.from, to: p.start },
        after.trim() ? { from: p.end - after.trimStart().length, insert: open } : { from: p.end, to: p.to },
      ]);
      view.dispatch({ changes, selection: empty ? { anchor: changes.mapPos(from) } : { anchor: changes.mapPos(a, 1), head: changes.mapPos(b, -1) }, userEvent: 'input' });
    }
  } else if (empty) {
    // Inside a word only "*" works.
    const mark = wanted === '_' && (word(from - 1) || word(from)) ? '*' : wanted;
    view.dispatch({ changes: { from, insert: mark + mark }, selection: { anchor: from + mark.length }, userEvent: 'input' });
  } else {
    const changes: Array<{ from: number; to?: number; insert?: string }> = [];
    let [start, end] = [to, from];
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
      const line = state.doc.line(n);
      let [a, b] = [Math.max(from, line.from + (LINE_MARK.exec(line.text)?.[0].length ?? 0)), Math.min(to, line.to)];
      syntaxTree(state).iterate({
        from: a, to: Math.max(a, b),
        enter: (r) => {
          if (name.test(r.name) && r.from < b && r.to > a && r.from >= line.from && r.to <= line.to) {
            const p = partsOf(r.node);
            changes.push({ from: p.from, to: p.start }, { from: p.end, to: p.to });
            [a, b] = [Math.min(a, p.from), Math.max(b, p.to)];
          }
        },
      });
      const part = state.sliceDoc(a, b);
      if (!part.trim()) {
        continue;
      }
      [a, b] = [a + part.length - part.trimStart().length, a + part.trimEnd().length];
      const mark = wanted === '_' && (word(a - 1) || word(b)) ? '*' : wanted;
      changes.push({ from: a, insert: mark }, { from: b, insert: mark });
      [start, end] = [Math.min(start, a), Math.max(end, b)];
    }
    if (changes.length > 0) {
      const set = state.changes(changes);
      view.dispatch({ changes: set, selection: { anchor: set.mapPos(start, 1), head: set.mapPos(end, -1) }, userEvent: 'input' });
    }
  }
  view.focus();
}

/** Step over marks that can't be seen, and let the key do its work from there. */
const stepOver = (by: -1 | 1) => (view: EditorView) => {
  const { main } = view.state.selection;
  if (!main.empty || view.state.readOnly) {
    return false;
  }
  const { inline } = view.state.field(drawn);
  let at = main.head;
  for (let next = inline.find((r) => (by < 0 ? r.to : r.from) === at); next; next = inline.find((r) => (by < 0 ? r.to : r.from) === at)) {
    at = by < 0 ? next.from : next.to;
  }
  // Between two marks with nothing in them, both go.
  const pending = pendingAt(view.state);
  if (pending && pending.from + pending.mark.length === pending.at) {
    view.dispatch({ changes: { from: pending.from, to: pending.at + pending.mark.length }, userEvent: 'delete' });
    return true;
  }
  // With its last letter, what was bold is gone.
  const node = around(view.state, PAIR, at);
  const p = node?.firstChild && partsOf(node);
  if (p && at === (by < 0 ? p.end : p.start) && [...view.state.sliceDoc(p.start, p.end)].length === 1) {
    view.dispatch({ changes: { from: p.from, to: p.to }, userEvent: 'delete' });
    return true;
  }
  if (at !== main.head) {
    view.dispatch({ selection: { anchor: at } });
  }
  return false;
};

/** Together with the empty line that Enter made. */
function joinParagraph(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  if (!main.empty || state.readOnly || main.head !== line.from || line.number < 3 || LINE_MARK.test(line.text) || state.doc.line(line.number - 1).text.trim()) {
    return false;
  }
  const above = state.doc.line(line.number - 2);
  const special = around(state, /^(FencedCode|CodeBlock|HTMLBlock|Table|HorizontalRule)$/, above.to) || around(state, /^(FencedCode|CodeBlock|HTMLBlock|Table)$/, line.from) || state.field(drawn).items.some((i) => i.to === above.to || i.from === line.from);
  if (!above.text.trim() || special) {
    return false;
  }
  view.dispatch({ changes: { from: above.to, to: line.from }, selection: { anchor: above.to }, scrollIntoView: true, userEvent: 'delete.backward' });
  return true;
}

/** Where a line can be broken from here: behind a link, and with bold closed and opened again. */
function breakAt(state: EditorState, head: number): { at: number; close: string; open: string } {
  let [at, close, open] = [head, '', ''];
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(at, -1); n; n = n.parent) {
    if (n.name === 'Link' && isLink(n) && n.from < at && n.to > at) {
      at = n.to;
      [close, open] = ['', ''];
    } else if (PAIR.test(n.name) && n.firstChild) {
      const p = partsOf(n);
      if (at >= p.end && at < p.to) {
        at = p.to;
      } else if (at > p.from && at <= p.start) {
        at = p.from;
      } else if (at > p.start && at < p.end) {
        close += state.sliceDoc(p.end, p.to);
        open = state.sliceDoc(p.from, p.start) + open;
      }
    }
  }
  return { at, close, open };
}
const asWritten = (state: EditorState, at: number) => !!around(state, /^(FencedCode|CodeBlock|Table|HTMLBlock)$/, at) || !!state.field(drawn).raw;

/** Enter starts a paragraph, which in Markdown takes an empty line. Bold goes on in the next one. */
function newParagraph(view: EditorView): boolean {
  if (!view.state.selection.main.empty || view.state.readOnly) {
    return false;
  }
  const pending = pendingAt(view.state);
  if (pending) {
    view.dispatch({ selection: { anchor: pending.at + pending.mark.length } });
  }
  const { state } = view;
  const { head } = state.selection.main;
  if (!state.doc.lineAt(head).text.trim() || asWritten(state, head)) {
    return false;
  }
  const { at, close, open } = breakAt(state, head);
  if (around(state, /^(ListItem|Blockquote)$/, head)) {
    // The next item or line of the quote is made after this, from where the cursor is then.
    if (at !== head || close) {
      view.dispatch({ changes: { from: at, insert: close + open }, selection: { anchor: at + close.length }, userEvent: 'input' });
    }
    return false;
  }
  const insert = `${close}\n\n${open}`;
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, scrollIntoView: true, userEvent: 'input' });
  return true;
}
/** Shift and Enter: a new line in the same paragraph. */
function newLine(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  if (state.readOnly || around(state, /Code|Table/, main.head)) {
    return false;
  }
  if (main.empty && !asWritten(state, main.head)) {
    view.dispatch({ selection: { anchor: breakAt(state, main.head).at } });
  }
  view.dispatch(view.state.replaceSelection('  \n'), { scrollIntoView: true, userEvent: 'input' });
  return true;
}

const keys = keymap.of([
  { key: 'Enter', run: newParagraph, shift: newLine },
  { key: 'Backspace', run: (view) => stepOver(-1)(view) || joinParagraph(view) || deleteCharBackward(view) },
  { key: 'Delete', run: stepOver(1) },
  ...['Alt-Backspace', 'Mod-Backspace'].map((key) => ({ key, run: stepOver(-1) })),
  ...['Alt-Delete', 'Mod-Delete'].map((key) => ({ key, run: stepOver(1) })),
]);

/** Away from marks that are no Markdown yet: the space at the end goes behind them, and empty ones go. */
const settle = EditorState.transactionFilter.of((tr) => {
  if (tr.docChanged || !tr.selection) {
    return tr;
  }
  const pending = pendingAt(tr.startState);
  const { main } = tr.newSelection;
  if (!pending || (main.empty && main.head === pending.at)) {
    return tr;
  }
  const { mark, from, at } = pending;
  const inner = tr.startState.sliceDoc(from + mark.length, at);
  const end = { from: at, to: at + mark.length };
  return [tr, { changes: inner ? [{ from: from + mark.length + inner.trimEnd().length, insert: mark }, end] : [{ from, to: from + mark.length }, end] }];
});

/** Taking away a piece with one of two marks in it leaves that mark, or the other would show. */
const keepPairs = EditorState.transactionFilter.of((tr) => {
  const { main } = tr.startState.selection;
  if (!tr.docChanged || main.empty || !(tr.isUserEvent('delete') || tr.isUserEvent('input.type') || tr.isUserEvent('input.paste'))) {
    return tr;
  }
  let [changes, insert] = [0, ''];
  tr.changes.iterChanges((from, to, _a, _b, text) => {
    changes += from === main.from && to === main.to ? 1 : 2;
    insert = text.toString();
  });
  if (changes !== 1) {
    return tr;
  }
  const stay: Array<{ from: number; to: number }> = [];
  syntaxTree(tr.startState).iterate({
    from: main.from, to: main.to,
    enter: ({ name, node }) => {
      const marks = name === 'Link' && isLink(node) ? node.getChildren('LinkMark') : [];
      if (!PAIR.test(name) && marks.length < 2) {
        return;
      }
      const [first, last] = marks.length > 1 ? [{ from: node.from, to: marks[0].to }, { from: marks[1].from, to: node.to }] : [{ from: node.from, to: node.firstChild!.to }, { from: node.lastChild!.from, to: node.to }];
      const inside = (r: { from: number; to: number }) => main.from <= r.from && main.to >= r.to;
      if (inside(first) !== inside(last)) {
        stay.push(inside(first) ? first : last);
      }
    },
  });
  if (stay.length === 0) {
    return tr;
  }
  stay.sort((a, b) => a.from - b.from);
  const edges = [main.from, ...stay.flatMap((r) => [r.from, r.to]), main.to];
  const gone = Array.from({ length: edges.length / 2 }, (_, i) => ({ from: edges[i * 2], to: edges[i * 2 + 1] })).filter((r) => r.from < r.to);
  return { changes: [{ from: main.from, insert }, ...gone], selection: EditorSelection.cursor(main.from + insert.length), scrollIntoView: true, userEvent: 'delete' };
});

/** Under a link with the cursor in it: where it goes, and what can be done with it. */
const linkBox = showTooltip.compute(['doc', 'selection', drawn], (state): Tooltip | null => {
  // Not while its address is typed.
  const link = state.selection.main.empty && !state.field(drawn).writing ? linkAt(state) : null;
  return link && {
    pos: link.from,
    create(view) {
      const dom = make('div', { className: 'cm-link-box', label: 'Link' }, make('span', { className: 'page-path', textContent: link.url || 'Elsewhere in the text', title: link.url }));
      dom.setAttribute('role', 'group');
      if (!state.readOnly) {
        dom.append(
          button('Change', () => state.field(settings)!.onLink(view)),
          button('Remove link', () => {
            const at = linkAt(view.state);
            if (at) {
              view.dispatch({ changes: { from: at.from, to: at.to, insert: at.text }, selection: { anchor: at.from + at.text.length }, userEvent: 'input' });
              view.focus();
            }
          }),
        );
      }
      // The text keeps its cursor.
      dom.addEventListener('mousedown', (e) => e.preventDefault());
      return { dom };
    },
  };
});

export const formatted = (host: FormattedHost): Extension => [
  settings.init(() => host),
  drawn,
  Prec.high(keys),
  settle,
  keepPairs,
  linkBox,
  EditorView.editorAttributes.of({ class: 'cm-formatted' }),
];
