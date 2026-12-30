// What is copied from Word, Google Docs or a web page comes with its looks as HTML. Here that
// becomes Markdown. What says nothing about the text, such as colours and fonts, is left out.

interface Look {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  href?: string;
  /** Kept as it is, such as an image that is Markdown already. */
  ready?: boolean;
}
interface Run extends Look {
  text: string;
}

const SKIP = /^(script|style|head|title|meta|link|template|noscript|svg|button|input|select|textarea|iframe|object)$/;
const BLOCK = /^(address|article|aside|blockquote|body|center|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
const nameOf = (node: Node) => (node.nodeType === 1 ? (node as Element).localName : '');
const isBlock = (node: Node) => BLOCK.test(nameOf(node));
const styleOf = (el: Element) => (el.getAttribute('style') ?? '').toLowerCase();
export const isHidden = (el: Element) => SKIP.test(el.localName) || /display:\s*none|mso-list:\s*ignore/.test(styleOf(el));

/** An address a visitor can go to. Word and Docs also link to places inside the document. */
export function addressOf(given: string | null): string | undefined {
  if (!given || !/^(https?:|mailto:|tel:)/i.test(given) || !URL.canParse(given)) {
    return undefined;
  }
  const url = new URL(given);
  // Google Docs sends visitors past Google first.
  const behind = /(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname === '/url' ? url.searchParams.get('q') : null;
  return linkTarget(behind && /^https?:/i.test(behind) ? behind : given);
}
/** An address that does not end the link it is in. */
export const linkTarget = (url: string) => url.trim().replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function lookOf(el: Element, look: Look): Look {
  const [name, style] = [el.localName, styleOf(el)];
  const next = { ...look };
  const weight = /font-weight:\s*(\w+)/.exec(style)?.[1];
  // Google Docs puts all of it in a <b> that is not bold.
  if (weight ? /^(bold|bolder|[6-9]00)$/.test(weight) : /^(b|strong)$/.test(name)) {
    next.bold = true;
  } else if (weight) {
    next.bold = false;
  }
  const slant = /font-style:\s*(\w+)/.exec(style)?.[1];
  if (slant ? slant === 'italic' : /^(i|em)$/.test(name)) {
    next.italic = true;
  } else if (slant) {
    next.italic = false;
  }
  if (/^(s|del|strike)$/.test(name) || /text-decoration[^;]*line-through/.test(style)) {
    next.strike = true;
  }
  if (/^(code|kbd|samp|tt)$/.test(name)) {
    next.code = true;
  }
  if (name === 'a') {
    next.href = addressOf(el.getAttribute('href')) ?? look.href;
  }
  return next;
}

const imageOf = (el: Element) => {
  const src = addressOf(el.getAttribute('src'));
  // An image that is inside the document itself can't be taken along.
  return src ? `![${(el.getAttribute('alt') ?? '').replace(/\s+/g, ' ').replace(/[[\]]/g, '')}](${src})` : '';
};

function runsOf(node: Node, look: Look, mdx: boolean): Run[] {
  if (node.nodeType === 3) {
    const text = (node.nodeValue ?? '').replace(/[^\S\u00a0]+/g, ' ').replace(/\u00a0/g, ' ');
    return text ? [{ ...look, text }] : [];
  }
  if (node.nodeType !== 1 || isHidden(node as Element)) {
    return [];
  }
  const el = node as Element;
  if (el.localName === 'br') {
    return [{ text: '\n', ready: true }];
  }
  if (el.localName === 'img') {
    const image = imageOf(el);
    return image ? [{ text: image, ready: true }] : [];
  }
  const next = lookOf(el, look);
  return [...el.childNodes].flatMap((child, i) => [...(isBlock(child) && i > 0 ? [{ text: ' ' }] : []), ...runsOf(child, next, mdx)]);
}

/** Characters that would be Markdown, while they were only text. */
const plain = (text: string, mdx: boolean) => text
  .replace(/[\\*`]/g, '\\$&')
  .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
  .replace(mdx ? /[<{]/g : /<(?=[a-z/!?])/gi, '\\$&');

const sameLook = (a: Run, b: Run) => !a.ready && !b.ready && (['bold', 'italic', 'strike', 'code', 'href'] as const).every((k) => (a[k] || undefined) === (b[k] || undefined));

function inline(runs: Run[], mdx: boolean, heading = false): string {
  const joined: Run[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (last && sameLook(last, run)) {
      last.text += run.text;
    } else {
      joined.push({ ...run });
    }
  }
  return joined.map((run) => {
    if (run.ready) {
      return run.text === '\n' ? (heading ? ' ' : '  \n') : run.text;
    }
    // Marks only work right against a word.
    const [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text)!;
    if (!text) {
      return run.text;
    }
    let out = run.code ? (text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``) : plain(text, mdx);
    if (run.href) {
      out = text === run.href && !mdx ? `<${run.href}>` : `[${out.replace(/[[\]]/g, '\\$&')}](${run.href})`;
    }
    out = run.strike ? `~~${out}~~` : out;
    out = run.italic ? `_${out}_` : out;
    out = run.bold && !heading ? `**${out}**` : out;
    return before + out + after;
  }).join('').replace(/ {2,}(?!\n)/g, ' ').replace(/^[ \n]+|[ \n]+$/g, '').replace(/\n +/g, '\n');
}

/** Text at the start of a line that would make it a list, a heading or a quote. */
const asText = (line: string) => line.replace(/^([-+>]|#{1,6})(?=\s)/, '\\$1').replace(/^(\d+)([.)])(?=\s)/, '$1\\$2');
const indented = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);

interface Making {
  mdx: boolean;
  /** Headings go down this many levels: the title of the page is the one of level 1. */
  down: number;
}

function listOf(list: Element, making: Making, depth: number): string {
  const ordered = list.localName === 'ol';
  let number = Number(list.getAttribute('start')) || 1;
  const lines: string[] = [];
  for (const child of list.children) {
    if (isHidden(child)) {
      continue;
    }
    // Google Docs puts a list right inside a list, instead of in the item above it.
    if (/^(ul|ol)$/.test(child.localName)) {
      lines.push(indented(`${ordered ? '   ' : '  '}${listOf(child, making, depth + 1)}`, ordered ? '   ' : '  '));
      continue;
    }
    const mark = ordered ? `${number++}. ` : '- ';
    const box = child.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"], :scope > label > input[type="checkbox"]');
    const inside = blocksOf(child, making, depth + 1);
    // Close together, unless an item has several paragraphs.
    const text = inside.reduce((all, b, i) => all + (i === 0 ? '' : /^\s*([-*+]|\d+\.) /.test(b) ? '\n' : '\n\n') + b, '');
    if (text) {
      lines.push(mark + (box ? (box.hasAttribute('checked') ? '[x] ' : '[ ] ') : '') + indented(text, ' '.repeat(mark.length)));
    }
  }
  return lines.join('\n');
}

function tableOf(table: Element, making: Making): string {
  const rows = [...table.querySelectorAll('tr')].filter((r) => r.closest('table') === table).map((r) => [...r.children].filter((c) => /^t[dh]$/.test(c.localName)).map((c) => inline(runsOf(c, {}, making.mdx), making.mdx).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|')));
  const width = Math.max(0, ...rows.map((r) => r.length));
  // One cell is a table that was only there for the looks.
  if (width === 0 || (rows.length === 1 && width === 1)) {
    return '';
  }
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const [head, ...rest] = rows;
  return [line(head), line(Array<string>(width).fill('---')), ...rest.map(line)].join('\n');
}

/** Word has no lists in its HTML: only paragraphs that say how deep they are. */
const wordList = (el: Element) => (el.localName === 'p' ? /mso-list:\s*l\d+ level(\d+)/.exec(styleOf(el)) : null);
const wordMark = (el: Element) => ([...el.querySelectorAll('span')].find((s) => /mso-list:\s*ignore/.test(styleOf(s)))?.textContent ?? '').trim();

function blocksOf(parent: Node, making: Making, depth = 0): string[] {
  const out: string[] = [];
  let line: Run[] = [];
  const flush = () => {
    const text = inline(line, making.mdx);
    line = [];
    if (text) {
      out.push(asText(text));
    }
  };
  /** The items of a list in Word, that follow each other. */
  let items: string[] = [];
  const endItems = () => {
    if (items.length > 0) {
      out.push(items.join('\n'));
      items = [];
    }
  };
  for (const node of parent.childNodes) {
    // A <b> around everything, as Google Docs has, is not a line of text.
    const around = node.nodeType === 1 && !isBlock(node) && !isHidden(node as Element) && [...node.childNodes].some((c) => isBlock(c) || nameOf(c) === 'b');
    if (!isBlock(node) && !(around && (node as Element).querySelector('p, div, ul, ol, table, h1, h2, h3, h4, h5, h6, blockquote, pre'))) {
      if (node.nodeType === 3 && !node.nodeValue!.trim() && line.length === 0) {
        continue;
      }
      endItems();
      line.push(...runsOf(node, {}, making.mdx));
      continue;
    }
    flush();
    const el = node as Element;
    if (isHidden(el)) {
      continue;
    }
    const level = wordList(el);
    if (level) {
      const text = inline(runsOf(el, {}, making.mdx), making.mdx);
      if (text) {
        items.push(`${'   '.repeat(Number(level[1]) - 1)}${/^\(?[\da-z]{1,4}[.)]/i.test(wordMark(el)) ? '1.' : '-'} ${text}`);
      }
      continue;
    }
    endItems();
    const heading = /^h([1-6])$/.exec(el.localName);
    if (heading) {
      const text = inline(runsOf(el, {}, making.mdx), making.mdx, true).replace(/\s+/g, ' ');
      if (text) {
        out.push(`${'#'.repeat(Math.min(6, Number(heading[1]) + making.down))} ${text}`);
      }
    } else if (el.localName === 'ul' || el.localName === 'ol') {
      out.push(...[listOf(el, making, depth)].filter(Boolean));
    } else if (el.localName === 'table') {
      const table = tableOf(el, making);
      out.push(...(table ? [table] : [...el.querySelectorAll('td, th')].flatMap((c) => blocksOf(c, making, depth))));
    } else if (el.localName === 'blockquote') {
      const text = blocksOf(el, making, depth).join('\n\n');
      out.push(...(text ? [text.replace(/^/gm, '> ').replace(/^> $/gm, '>')] : []));
    } else if (el.localName === 'pre') {
      const text = (el.textContent ?? '').replace(/\n$/, '');
      const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
      const language = /\blang(?:uage)?-([\w+#-]+)/.exec(`${el.className} ${el.querySelector('code')?.className ?? ''}`)?.[1] ?? '';
      out.push(...(text.trim() ? [`${fence}${language}\n${text}\n${fence}`] : []));
    } else if (el.localName === 'hr') {
      out.push('---');
    } else {
      out.push(...blocksOf(el, making, depth));
    }
  }
  flush();
  endItems();
  return out;
}

/** The Markdown of copied HTML. Null when the plain text that comes with it says as much. */
export function markdownFrom(html: string, mdx = false): string | null {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const shown = body.textContent?.trim();
  // Only an image, which is there as a file too, or code from an editor.
  if (!shown || (body.querySelector('pre') && body.querySelector('pre')!.textContent!.trim() === shown)) {
    return null;
  }
  const blocks = blocksOf(body, { mdx, down: body.querySelector('h1') ? 1 : 0 });
  const looks = body.querySelector('h1, h2, h3, h4, h5, h6, li, table, blockquote, pre, hr, a[href], b, strong, i, em, s, del, code, img, [style*="font-weight" i], [style*="font-style" i], [style*="mso-list" i]');
  return blocks.length > 0 && (looks || body.querySelectorAll('p').length > 1) ? blocks.join('\n\n') : null;
}
