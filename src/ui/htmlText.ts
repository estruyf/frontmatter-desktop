// A text that is kept as HTML, as something to type in, and back. The page can hold more than an
// editor for texts knows: attributes, a video, a table, a comment. All of that has to come out
// as it went in, so what is not a text stays as one thing that can only be moved or removed.

import { addressOf, isHidden, lookOf } from './pasteHtml';

/** What can be typed in. */
const TEXT = /^(p|div|h[1-6]|blockquote|pre|ul|ol|li|strong|b|em|i|u|s|strike|del|ins|mark|small|sub|sup|code|a|span|br|hr)$/;
const BLOCK = /^(p|div|h[1-6]|blockquote|pre|ul|ol|li|hr|table|figure|video|iframe|form|section|article|aside|header|footer|details|dl|style|script)$/;
const VOID = /^(br|hr)$/;
const NAMES: Record<string, string> = { img: 'Image', picture: 'Image', table: 'Table', figure: 'Picture', video: 'Video', audio: 'Sound', iframe: 'Something of another site', svg: 'Drawing', script: 'Script', style: 'Style', form: 'Form' };

const nameOf = (n: Node) => (n.nodeType === 1 ? (n as Element).localName : '');
const isBlock = (n: Node) => BLOCK.test(nameOf(n)) || (n as HTMLElement).dataset?.block !== undefined;
const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
const quoted = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\u00a0/g, '&nbsp;');
// In the body from the start, or a style or a comment at the beginning would end up above it.
const parsed = (html: string) => new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html').body;

/** Something that stays as it is. */
function kept(node: Element | Comment, urlFor?: (src: string) => string | null): HTMLElement {
  const name = nameOf(node);
  const box = document.createElement(BLOCK.test(name) ? 'div' : 'span');
  box.dataset.kept = name ? (node as Element).outerHTML : `<!--${node.nodeValue}-->`;
  // A comment is nobody's paragraph.
  if (!name || BLOCK.test(name)) {
    box.dataset.block = '';
  }
  box.contentEditable = 'false';
  box.className = 'html-kept';
  box.title = 'This stays as it is. Change it under HTML.';
  const url = name === 'img' ? urlFor?.((node as Element).getAttribute('src') ?? '') : null;
  if (url) {
    const image = document.createElement('img');
    image.src = url;
    image.alt = (node as Element).getAttribute('alt') ?? '';
    box.append(image);
    return box;
  }
  const words = name ? /^(script|style)$/.test(name) ? '' : ((node as Element).getAttribute('alt') || node.textContent || '').replace(/\s+/g, ' ').trim() : (node.nodeValue ?? '').trim();
  const label = document.createElement('strong');
  label.textContent = name ? NAMES[name] ?? `<${name}>` : 'Comment';
  box.append(label, words ? ` ${words.length > 60 ? `${words.slice(0, 60).trimEnd()}…` : words}` : '');
  return box;
}

function view(node: Node, urlFor?: (src: string) => string | null): Node {
  if (node.nodeType === 3) {
    return document.createTextNode(node.nodeValue ?? '');
  }
  if (node.nodeType !== 1 || !TEXT.test(nameOf(node))) {
    return kept(node as Element, urlFor);
  }
  const el = node as Element;
  const next = document.createElement(el.localName);
  // Its own classes and styles would mean something else here. They wait for when it goes back.
  next.dataset.own = JSON.stringify([...el.attributes].map((a) => [a.name, a.value]));
  const href = el.localName === 'a' && el.getAttribute('href');
  if (href) {
    next.setAttribute('href', href);
  }
  next.append(...[...el.childNodes].map((c) => view(c, urlFor)));
  return next;
}

/** The HTML as something to type in. `whole`: with a paragraph around loose words, and room to type after the last thing. */
export function toView(html: string, urlFor?: (src: string) => string | null, whole = true): DocumentFragment {
  const out = document.createDocumentFragment();
  out.append(...[...parsed(html).childNodes].map((n) => view(n, urlFor)));
  if (!whole) {
    return out;
  }
  let loose: HTMLElement | null = null;
  for (const n of [...out.childNodes]) {
    if (isBlock(n) || (!loose && n.nodeType === 3 && !n.nodeValue!.trim())) {
      loose = null;
      continue;
    }
    if (!loose) {
      loose = document.createElement('p');
      n.before(loose);
    }
    loose.append(n);
  }
  if (!out.lastElementChild || out.lastElementChild.hasAttribute('data-kept')) {
    const line = document.createElement('p');
    line.append(document.createElement('br'));
    out.append(line);
  }
  return out;
}

/** What the browser made while typing, by the names people expect in HTML. */
const NEW: Record<string, string> = { b: 'strong', i: 'em', strike: 's' };

function back(node: Node, root: Node): string {
  if (node.nodeType === 3) {
    return escaped(node.nodeValue ?? '');
  }
  if (node.nodeType !== 1) {
    return '';
  }
  const el = node as HTMLElement;
  if (el.dataset.kept !== undefined) {
    return el.dataset.kept;
  }
  const inside = () => [...el.childNodes].map((c) => back(c, root)).join('');
  if (el.dataset.own !== undefined) {
    const own = JSON.parse(el.dataset.own) as Array<[string, string]>;
    const href = el.getAttribute('href');
    const all = el.localName === 'a' ? (own.some(([n]) => n === 'href') ? own.map(([n, v]): [string, string] => [n, n === 'href' ? href ?? v : v]) : href ? [...own, ['href', href] as [string, string]] : own) : own;
    const start = `<${el.localName}${all.map(([n, v]) => ` ${n}="${quoted(v)}"`).join('')}>`;
    return VOID.test(el.localName) ? start : `${start}${inside()}</${el.localName}>`;
  }
  if (el.localName === 'br') {
    // At the end of a line the browser needs one to show it, and nobody else does.
    return el.nextSibling || el.parentNode === root || !el.parentNode?.textContent?.trim() ? '<br>' : '';
  }
  if (el.localName === 'hr') {
    return '<hr>';
  }
  const text = inside();
  const name = el.localName === 'div' ? (el.parentNode === root ? 'p' : '') : NEW[el.localName] ?? el.localName;
  if (!name || name === 'span' || name === 'font' || !TEXT.test(name) || (name === 'p' && [...el.children].some((c) => isBlock(c)))) {
    return text;
  }
  if (!text && !BLOCK.test(name)) {
    return '';
  }
  const href = name === 'a' ? el.getAttribute('href') : null;
  return `<${name}${href ? ` href="${quoted(href)}"` : ''}>${text}</${name}>`;
}

/** The HTML of what is typed. Empty when there is nothing in it. */
export function fromView(root: Node): string {
  const parts = [...root.childNodes].map((n) => back(n, root));
  while (parts.length > 0 && /^(<p><\/p>|<p[^>]*><br><\/p>|<br>|)$/.test(parts.at(-1)!)) {
    parts.pop();
  }
  return parts.join('');
}

/** Ways to write the same thing. */
const alike = (html: string) => html.replace(/\s*\/>/g, '>').replace(/=""/g, '').replace(/&nbsp;|&#160;/g, '\u00a0').replace(/&quot;|&#39;|&apos;|'/g, '"').replace(/&amp;/g, '&').replace(/&gt;/g, '>').trim();
/** Whether it comes out as it went in. A component, or a tag that is never closed, does not. */
export const survives = (html: string) => alike(fromView(toView(html, undefined, false))) === alike(html);

/** Copied from elsewhere: its paragraphs, lists, links and the looks that mean something. */
export function pasted(html: string): string {
  const read = (node: Node): string => {
    if (node.nodeType === 3) {
      return escaped((node.nodeValue ?? '').replace(/[^\S\u00a0]+/g, ' '));
    }
    if (node.nodeType !== 1 || isHidden(node as Element)) {
      return '';
    }
    const el = node as Element;
    const name = el.localName;
    if (VOID.test(name)) {
      return `<${name}>`;
    }
    const inside = [...el.childNodes].map(read).join('');
    if (/^(p|h[1-6]|ul|ol|li|blockquote|pre)$/.test(name)) {
      return inside.trim() ? `<${name}>${inside}</${name}>` : '';
    }
    if (/^(div|section|article|main|aside|header|footer|figure|td|th|dd|dt|table|tbody|thead|tr)$/.test(name)) {
      return [...el.childNodes].some(isBlock) || /^t(able|body|head|r)$/.test(name) || !inside.trim() ? inside : `<p>${inside}</p>`;
    }
    const look = lookOf(el, {});
    const href = name === 'a' ? addressOf(el.getAttribute('href')) : undefined;
    return ([['s', look.strike], ['em', look.italic], ['strong', look.bold], ['code', look.code]] as const)
      .reduce((text, [tag, on]) => (on && text.trim() ? `<${tag}>${text}</${tag}>` : text), href && inside.trim() ? `<a href="${quoted(href)}">${inside}</a>` : inside);
  };
  return [...parsed(html).childNodes].map(read).join('').trim();
}
