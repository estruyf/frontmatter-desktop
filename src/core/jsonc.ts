// Changes to a JSON file with comments that touch only their own lines. jsonc-parser reads
// the file; its own way of editing formats everything around a change, and lets a comment
// behind a line end up behind another one.

import { findNodeAtLocation, type JSONPath, type Node, parse, type ParseError, parseTree } from 'jsonc-parser';

/** The longest line that is kept on one line when something is added to it. */
const LINE = 160;

const tree = (text: string) => parseTree(text, [], { allowTrailingComma: true });
const end = (n: Node) => n.offset + n.length;
const oneLine = (text: string, n: Node) => !text.slice(n.offset, end(n)).includes('\n');
const splice = (text: string, from: number, to: number, by: string) => text.slice(0, from) + by + text.slice(to);

/** The value of JSON with comments and trailing commas, as the extension reads its files.
 *  Undefined when it is something else. */
export function readJsonc(text: string): unknown {
  const errors: ParseError[] = [];
  const value: unknown = parse(text, errors, { allowTrailingComma: true });
  return errors.length === 0 ? value : undefined;
}

/** A value as it is written in the file, with its comments. Starts at the margin. */
export function textAt(text: string, path: JSONPath): string | undefined {
  const root = tree(text);
  const node = root && findNodeAtLocation(root, path);
  return node && text.slice(node.offset, end(node)).replace(/\r\n/g, '\n').replaceAll(`\n${indentAt(text, node.offset)}`, '\n');
}

/** Set a value to what someone wrote, comments included. */
export function setTextAt(text: string, path: JSONPath, written: string): string {
  const value = tree(written);
  if (!value) {
    return text;
  }
  const next = setAt(text, path, valueOf(value));
  const root = tree(next);
  const node = root && findNodeAtLocation(root, path);
  // Around the value there can be comments too: a line of those would swallow what follows it.
  return node ? splice(next, node.offset, end(node), written.slice(value.offset, end(value)).replace(/\r?\n/g, eolOf(text) + indentAt(next, node.offset))) : next;
}

/** Set a value; `undefined` removes it. Objects on the way are made when they are missing. */
export function setAt(text: string, path: JSONPath, value: unknown): string {
  const root = tree(text);
  if (!root) {
    return text;
  }
  const node = findNodeAtLocation(root, path);
  if (value === undefined) {
    return node ? remove(text, node) : text;
  }
  if (node) {
    const compact = !!node.children?.length && oneLine(text, node) && inline(value).length <= LINE;
    return splice(text, node.offset, end(node), compact || insideLine(text, node) ? inline(value) : render(text, value, indentAt(text, node.offset)));
  }
  let depth = path.length - 1;
  while (depth > 0 && !findNodeAtLocation(root, path.slice(0, depth))) {
    depth--;
  }
  const holder = findNodeAtLocation(root, path.slice(0, depth));
  if (!holder || (holder.type !== 'object' && holder.type !== 'array')) {
    // Something else is in the way, such as a text where an object should be.
    return holder && depth > 0 ? setAt(text, path.slice(0, depth), nest(path.slice(depth), value)) : text;
  }
  return append(text, holder, nest(path.slice(depth + 1), value), holder.type === 'object' ? String(path[depth]) : undefined);
}

/** Add to the end of a list, which is made when it isn't there. */
export function addTo(text: string, path: JSONPath, value: unknown): string {
  const root = tree(text);
  const list = root && findNodeAtLocation(root, path);
  return list?.type === 'array' ? append(text, list, value) : setAt(text, path, [value]);
}

/** Change a value into another one, and only where they differ, so that comments and the way
 *  it was written stay. An object whose keys get another order is written anew. */
export function patchAt(text: string, path: JSONPath, before: unknown, after: unknown): string {
  if (JSON.stringify(before) === JSON.stringify(after)) {
    return text;
  }
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(before) || !plain(after)) {
    return setAt(text, path, after);
  }
  const [old, next] = [Object.keys(before), Object.keys(after)];
  const kept = old.filter((k) => k in after);
  if (kept.length === 0 || kept.some((k, i) => next[i] !== k)) {
    return setAt(text, path, after);
  }
  const without = old.filter((k) => !(k in after)).reduce((t, k) => setAt(t, [...path, k], undefined), text);
  return next.reduce((t, k) => (k in before ? patchAt(t, [...path, k], before[k], after[k]) : setAt(t, [...path, k], after[k])), without);
}

/** Let an item of a list change places with the next one. Comments stay where they are. */
export function swapWithNext(text: string, path: JSONPath, index: number): string {
  const root = tree(text);
  const items = root && findNodeAtLocation(root, path)?.children;
  const [a, b] = [items?.[index], items?.[index + 1]];
  if (!a || !b) {
    return text;
  }
  const cut = (n: Node) => text.slice(n.offset, end(n));
  return text.slice(0, a.offset) + cut(b) + text.slice(end(a), b.offset) + cut(a) + text.slice(end(b));
}

/** Put an item of a list in another place. Comments stay where they are, as when it goes step by step. */
export function moveItem(text: string, path: JSONPath, from: number, to: number): string {
  let next = text;
  for (let i = from; i < to; i++) {
    next = swapWithNext(next, path, i);
  }
  for (let i = from; i > to; i--) {
    next = swapWithNext(next, path, i - 1);
  }
  return next;
}

/** Give a key of an object another name, in place. */
export function renameKey(text: string, path: JSONPath, to: string): string {
  const root = tree(text);
  const key = root && findNodeAtLocation(root, path)?.parent?.children?.[0];
  return key ? splice(text, key.offset, end(key), JSON.stringify(to)) : text;
}

const nest = (path: JSONPath, value: unknown): unknown => path.reduceRight<unknown>((v, key) => (typeof key === 'number' ? [v] : { [key]: v }), value);

/** The white space a line starts with. */
const indentAt = (text: string, offset: number) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1))![0];
const stepOf = (text: string) => /^([ \t]+)"/m.exec(text)?.[1] ?? '  ';
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
const render = (text: string, value: unknown, indent: string) => JSON.stringify(value, null, stepOf(text)).replace(/\n/g, eolOf(text) + indent);
/** `{ "a": 1, "b": ["x"] }` */
const inline = (value: unknown): string =>
  JSON.stringify(value).replace(/"(?:[^"\\]|\\.)*"|\{\}|[{},:]/g, (t) => (t === '{' ? '{ ' : t === '}' ? ' }' : t === ',' || t === ':' ? `${t} ` : t));

/** Whether it is part of an object or list that is written on one line. */
function insideLine(text: string, node: Node): boolean {
  const holder = node.parent?.type === 'property' ? node.parent.parent : node.parent;
  return !!holder?.parent && oneLine(text, holder);
}

/** What comes after an item: the comma, if any, and where its line ends when only comments follow. */
function after(text: string, from: number): { comma: number | null; lineEnd: number | null } {
  const gap = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/;
  const at = from + gap.exec(text.slice(from))![0].length;
  const comma = text[at] === ',' ? at : null;
  const rest = /^(?:[ \t]|\/\*(?:(?!\*\/)[^\n])*\*\/)*(?:\/\/[^\r\n]*)?(?=\r?\n|$)/.exec(text.slice(comma === null ? from : comma + 1));
  return { comma, lineEnd: rest ? (comma === null ? from : comma + 1) + rest[0].length : null };
}

function append(text: string, holder: Node, value: unknown, key?: string): string {
  const name = key === undefined ? '' : `${JSON.stringify(key)}: `;
  const last = holder.children?.at(-1);
  const compact = holder.parent && oneLine(text, holder);
  if (!last) {
    const comments = text.slice(holder.offset + 1, end(holder) - 1).trimEnd();
    if (!comments && insideLine(text, holder)) {
      return splice(text, holder.offset, end(holder), inline(key === undefined ? [value] : { [key]: value }));
    }
    const [indent, eol] = [indentAt(text, holder.offset), eolOf(text)];
    const inner = indent + stepOf(text);
    return splice(text, holder.offset + 1, end(holder) - 1, `${comments}${eol}${inner}${name}${render(text, value, inner)}${eol}${indent}`);
  }
  if (compact) {
    const added = `, ${name}${inline(value)}`;
    const start = text.lastIndexOf('\n', holder.offset) + 1;
    const stop = text.indexOf('\n', end(holder));
    if ((stop < 0 ? text.length : stop) - start + added.length <= LINE || text.slice(holder.offset, end(holder)).includes('/*')) {
      return splice(text, end(last), end(last), added);
    }
    // Too long for one line: from here on it has several.
    const current = valueOf(holder);
    const next = Array.isArray(current) ? [...current, value] : { ...(current as object), [key!]: value };
    return splice(text, holder.offset, end(holder), insideLine(text, holder) ? inline(next) : render(text, next, indentAt(text, holder.offset)));
  }
  const indent = indentAt(text, last.offset);
  // Written like the item above it.
  const short = last.type === 'object' && !!last.children?.length && oneLine(text, last) && inline(value).length + indent.length <= LINE;
  const item = `${eolOf(text)}${indent}${name}${short ? inline(value) : render(text, value, indent)}`;
  const { comma, lineEnd } = after(text, end(last));
  if (comma !== null) {
    return splice(text, lineEnd ?? comma + 1, lineEnd ?? comma + 1, `${item},`);
  }
  const at = lineEnd ?? end(last);
  return `${text.slice(0, end(last))},${text.slice(end(last), at)}${item}${text.slice(at)}`;
}

function valueOf(n: Node): unknown {
  if (n.type === 'array') {
    return (n.children ?? []).map(valueOf);
  }
  return n.type === 'object' ? Object.fromEntries((n.children ?? []).map((p) => [p.children![0].value, valueOf(p.children![1])])) : n.value;
}

function remove(text: string, node: Node): string {
  const item = node.parent?.type === 'property' ? node.parent : node;
  const holder = item.parent;
  if (!holder) {
    return text;
  }
  const all = holder.children!;
  const i = all.indexOf(item);
  const [previous, next] = [all[i - 1], all[i + 1]];
  const { comma, lineEnd } = after(text, end(item));
  const lineStart = text.lastIndexOf('\n', item.offset - 1) + 1;
  const ownLines = lineStart > holder.offset && !text.slice(lineStart, item.offset).trim() && lineEnd !== null && lineEnd < end(holder);

  if (!previous && !next) {
    const left = splice(text, item.offset, comma === null ? end(item) : comma + 1, '').slice(holder.offset + 1, end(holder) - 1 - ((comma === null ? end(item) : comma + 1) - item.offset));
    return splice(text, holder.offset + 1, end(holder) - 1, left.trim() ? left : '');
  }
  let result = text;
  if (ownLines) {
    result = splice(text, lineStart, lineEnd + (/^\r?\n/.exec(text.slice(lineEnd))?.[0].length ?? 0), '');
  } else if (next) {
    return splice(text, item.offset, next.offset, '');
  } else {
    // Up to its own comma, so that a comma at the end stays one.
    const from = end(previous);
    const gap = text.slice(from, item.offset);
    const at = after(text, from).comma! - from;
    return text.slice(0, from) + (comma === null ? gap.slice(0, at) + gap.slice(at + 1).trimEnd() : gap.trimEnd()) + text.slice(comma === null ? end(item) : comma + 1);
  }
  // It was the last one, without a comma behind it: the one before it now is.
  if (!next && comma === null) {
    const at = after(text, end(previous)).comma!;
    result = splice(result, at, at + 1, '');
  }
  return result;
}
