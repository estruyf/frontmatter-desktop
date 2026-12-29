// What a card under Pages shows: the extension's `frontMatter.dashboard.content.card*` settings.
// A part that a script of the site draws is in the `extensibility.scripts`, see `CARD_PARTS`.

import type { CardLook, Field, FrontMatterData, SiteConfig } from './types';

export const CARD = {
  title: 'dashboard.content.card.fields.title',
  description: 'dashboard.content.card.fields.description',
  date: 'dashboard.content.card.fields.date',
  state: 'dashboard.content.card.fields.state',
  tags: 'dashboard.content.cardTags',
  /** Only of this app: which of the site's scripts have a button on every card, by id or title. */
  scripts: 'dashboard.content.card.scripts',
} as const;
export const EXTENSIONS = 'frontMatter.extensibility.scripts';

const fieldName = (v: unknown): string | null => (v === null ? null : typeof v === 'string' ? v.trim() : '');

/** `get` reads a setting by its name without `frontMatter.`. */
export function readCards(get: (name: string) => unknown): CardLook {
  const scripts = get(CARD.scripts);
  return {
    title: fieldName(get(CARD.title)),
    description: fieldName(get(CARD.description)),
    date: get(CARD.date) !== false,
    state: get(CARD.state) !== false,
    tags: get(CARD.tags) === undefined ? 'tags' : fieldName(get(CARD.tags)) || null,
    scripts: Array.isArray(scripts) ? scripts.filter((s): s is string => typeof s === 'string') : [],
  };
}

/** Whether a script has a button on the cards. */
export const hasButton = (look: CardLook, s: { id?: string; title: string }) => (!!s.id && look.scripts.includes(s.id)) || look.scripts.includes(s.title);

interface Page {
  title: string;
  description: string;
  tags: string[];
  categories: string[];
  data: FrontMatterData;
}

/** A value in words. Empty for what can't be put in a line. */
const inWords = (v: unknown): string => (Array.isArray(v) ? v.map(inWords).filter(Boolean).join(', ') : ['string', 'number', 'boolean'].includes(typeof v) ? String(v) : '');

/** The words on the card of a page. A page without the chosen field shows the usual one. */
export function cardWords(p: Page, look: CardLook): { title: string; description: string; tags: string[] } {
  const own = (name: string | null, usual: string) => (name === null ? '' : name === 'title' ? p.title : name === 'description' ? p.description : (name && inWords(p.data[name])) || usual);
  const list = look.tags === null ? [] : look.tags === 'tags' ? p.tags : look.tags === 'categories' ? p.categories : p.data[look.tags];
  return {
    title: own(look.title, p.title),
    description: own(look.description, p.description),
    tags: (Array.isArray(list) ? list : [list]).map(inWords).filter(Boolean),
  };
}

const WORDS = new Set(['string', 'slug', 'number', 'choice', 'datetime', 'taxonomy', 'tags', 'categories', 'list']);
const LISTS = new Set(['tags', 'categories', 'taxonomy', 'list', 'choice']);
/** The fields a part of the card can come from, of all page types together. */
export function cardFields(config: Pick<SiteConfig, 'contentTypes'>, lists = false): Array<[name: string, title: string]> {
  const found = new Map<string, string>();
  const fits = (f: Field) => (lists ? LISTS : WORDS).has(f.type) && !!f.name;
  config.contentTypes.flatMap((t) => t.fields ?? []).filter(fits).forEach((f) => !found.has(f.name) && found.set(f.name, f.title || f.name));
  return [...found];
}

/** The parts of a card that a script can draw, with a first version of each. */
export const CARD_PARTS = {
  Footer: { label: 'A line under the card', html: '<span>${safe(data.slug)}</span>' },
  Image: { label: 'The picture', html: '<div style="display: grid; place-items: center; aspect-ratio: 16 / 9; padding: 16px; font-size: 1.2rem; font-weight: 600; text-align: center; background: #0f131e; color: #fff">${safe(data.title)}</div>' },
  Title: { label: 'The title', html: '<strong>${safe(data.title)}</strong>' },
  Description: { label: 'The description', html: '<em>${safe(data.description)}</em>' },
  Tags: { label: 'The tags', html: '<span>${safe((data.fmTags ?? []).map((tag) => `#${tag}`).join(\' \'))}</span>' },
  Status: { label: 'The status', html: '<strong>${data.draft ? \'Still writing\' : \'Done\'}</strong>' },
  Date: { label: 'The date', html: '<span>${safe(String(data.date).slice(0, 10))}</span>' },
} as const;
export type CardPart = keyof typeof CARD_PARTS;

/** Whether a script draws this part already, by itself or with the extension's own package. */
export const drawsPart = (text: string, part: CardPart) => new RegExp(`\\b(getCard|registerCard)${part}\\b`).test(text.replace(/^\s*\/\/.*$/gm, ''));

const INTRO = `// Draws parts of the cards under Pages, in Front Matter on this computer and in VS Code.
// Give back HTML, or nothing to keep the usual. \`data\` has the front matter of the page, and
// title, description, date, slug, type, fmTags and fmFilePath.
`;
const SAFE = "const safe = (value) => String(value ?? '').replace(/[&<>\"]/g, (c) => `&#${c.charCodeAt(0)};`);\n";

/** A script with one more part of the card in it. An empty text becomes a new script. */
export function withPart(text: string, part: CardPart): string {
  if (drawsPart(text, part)) {
    return text;
  }
  const start = text.trim() ? `${text.replace(/\s*$/, '')}\n` : INTRO;
  const code = `(window.fmExternal ??= {}).getCard${part} = async (path, data) => {\n  return \`${CARD_PARTS[part].html}\`;\n};\n`;
  return `${start}${/\bsafe\s*=/.test(text) ? '' : `\n// So that a < in a title is not read as HTML.\n${SAFE}`}\n// ${CARD_PARTS[part].label}.\n${code}`;
}
