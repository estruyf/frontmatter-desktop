// Changes to a table in Markdown: rows and columns that are added, moved, sorted or removed.

export interface TableText {
  /** As they are written, without the spaces around them. The first row is the heading. */
  rows: string[][];
  /** `---`, `:--`, `:-:` or `--:` for every column. */
  rules: string[];
}

/** The cells of a line of a table, without the bars. */
export function cellsOf(line: string): Array<{ from: number; to: number }> {
  const edges = [...line.matchAll(/\\.|\|/g)].filter((m) => m[0] === '|').map((m) => m.index);
  const starts = /^\s*\|/.test(line) ? edges : [-1, ...edges];
  const cells = starts.map((at, i) => ({ from: at + 1, to: starts[i + 1] ?? line.length }));
  return /\|\s*$/.test(line) && cells.length > 1 ? cells.slice(0, -1) : cells;
}
const split = (line: string) => cellsOf(line).map(({ from, to }) => line.slice(from, to).trim());

export function readTable(lines: string[]): TableText {
  const [head, rule = '', ...body] = lines;
  const top = split(head);
  // A cell too many is not shown anywhere, but it is something someone wrote.
  const width = Math.max(top.length, ...body.map((l) => split(l).length));
  const fill = (row: string[], by: string) => Array.from({ length: width }, (_, i) => row[i] || by);
  return { rows: [top, ...body.map(split)].map((r) => fill(r, '')), rules: fill(split(rule), '---') };
}
export const writeTable = ({ rows: [head, ...body], rules }: TableText): string[] => [head, rules, ...body].map((r) => `|${r.map((c) => (c ? ` ${c} ` : '  ')).join('|')}|`);

const put = <T>(list: T[], at: number, item: T) => [...list.slice(0, at), item, ...list.slice(at)];
const without = <T>(list: T[], at: number) => list.filter((_, i) => i !== at);
function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
const columns = (t: TableText, change: <T>(list: T[], empty: T) => T[]): TableText => ({ rows: t.rows.map((r) => change(r, '')), rules: change(t.rules, '---') });

export const addRow = (t: TableText, at: number): TableText => ({ ...t, rows: put(t.rows, Math.max(1, at), t.rules.map(() => '')) });
export const moveRow = (t: TableText, from: number, to: number): TableText => (from < 1 || to < 1 || to >= t.rows.length ? t : { ...t, rows: move(t.rows, from, to) });
export const removeRow = (t: TableText, at: number): TableText => (at < 1 ? t : { ...t, rows: without(t.rows, at) });
export const addColumn = (t: TableText, at: number): TableText => columns(t, (list, empty) => put(list, at, empty));
export const moveColumn = (t: TableText, from: number, to: number): TableText => (to < 0 || to >= t.rules.length ? t : columns(t, (list) => move(list, from, to)));
export const removeColumn = (t: TableText, at: number): TableText => (t.rules.length < 2 ? t : columns(t, (list) => without(list, at)));
export type Side = 'left' | 'center' | 'right';
export const alignColumn = (t: TableText, at: number, side: Side): TableText => ({ ...t, rules: t.rules.map((r, i) => (i === at ? { left: ':--', center: ':-:', right: '--:' }[side] : r)) });
export const sideOf = (rule: string | undefined): Side | null => (!rule ? null : /^:-*:$/.test(rule) ? 'center' : rule.endsWith(':') ? 'right' : rule.startsWith(':') ? 'left' : null);

/** What someone reads in a cell: without the marks around it. */
const words = (cell: string) => cell.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\\(.)/g, '$1').replace(/[*_`~]/g, '').trim();
/** `€ 1,200.50` is a number, `3 eggs` is not. */
function numberIn(cell: string): number | null {
  const text = words(cell).replace(/^[€$£¥]\s*|\s*[€$£¥%]$/g, '').replace(/,(?=\d{3}\b)/g, '');
  return /^[-+]?\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : null;
}
/** Empty cells stay at the end, whichever way it is sorted. */
export function sortRows(t: TableText, column: number, down = false): TableText {
  const [head, ...body] = t.rows;
  const filled = body.filter((r) => words(r[column]));
  const numbers = filled.every((r) => numberIn(r[column]) !== null);
  const compare = (a: string[], b: string[]) => (numbers ? numberIn(a[column])! - numberIn(b[column])! : words(a[column]).localeCompare(words(b[column]), undefined, { numeric: true, sensitivity: 'base' }));
  return { ...t, rows: [head, ...filled.sort((a, b) => (down ? -compare(a, b) : compare(a, b))), ...body.filter((r) => !words(r[column]))] };
}
