// What is new in a version, as short plain text. GitHub gives it as HTML.

const LIMIT = 3000;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–' };

const decode = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) {
      return ENTITIES[name.toLowerCase()] ?? all;
    }
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
  });

const fromHtml = (html: string) =>
  decode(
    html
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<h[1-6]\b[^>]*>/gi, '\n\n')
      .replace(/<\/(h[1-6]|p|ul|ol|div|blockquote|pre)>/gi, '\n\n')
      .replace(/<[^>]*>/g, ''),
  );

const fromMarkdown = (text: string) =>
  text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/^[ \t]*[*+][ \t]+/gm, '- ');

/** Null for anything that can't be read: bad notes must not be in the way of an update. */
export function cleanNotes(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const text = fromMarkdown(/<[a-z][\s\S]*>/i.test(raw) ? fromHtml(raw) : raw)
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ +$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length <= LIMIT) {
    return text || null;
  }
  const cut = text.slice(0, LIMIT);
  const line = cut.lastIndexOf('\n');
  return `${(line > LIMIT * 0.6 ? cut.slice(0, line) : cut).trimEnd()}\n…`;
}
