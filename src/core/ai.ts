// What is asked of an AI tool for a page, and how its answer is read. The tool is a
// command-line program of the person's own; nothing here knows which one.

const MAX_BODY = 12_000;
const clip = (text: string) => (text.length > MAX_BODY ? `${text.slice(0, MAX_BODY)}\n[…]` : text);
const RULES = 'Do not use any tools and do not read or change any files. Answer with a JSON array of strings and nothing else: no explanation, no code fence.';

export type SuggestKind = 'title' | 'description' | 'tags' | 'categories' | 'taxonomy';

export interface SuggestInput {
  kind: SuggestKind;
  title: string;
  description?: string;
  body: string;
  /** For a title or description: about how long search engines show. */
  limit?: number;
  /** For tags and the like: what the site uses already, and what the page has. */
  known?: string[];
  current?: string[];
  /** What the field is called, for a taxonomy of the site's own. */
  name?: string;
}

export function suggestPrompt({ kind, title, description, body, limit, known = [], current = [], name }: SuggestInput): string {
  const page = [`Title: ${title || '(none yet)'}`, ...(description ? [`Description: ${description}`] : []), '', 'Text of the page:', clip(body) || '(empty)'].join('\n');
  if (kind === 'title') {
    return `You help a blogger. Suggest 5 titles for the page below, in the language the page is written in, fit for search engines${limit ? ` and at most ${limit} characters` : ''}. ${RULES}\n\n${page}`;
  }
  if (kind === 'description') {
    return `You help a blogger. Suggest 3 descriptions for the page below, in the language the page is written in, for search engines and social media${limit ? `, each at most ${limit} characters` : ''}. ${RULES}\n\n${page}`;
  }
  const what = kind === 'taxonomy' ? name || 'labels' : kind;
  return [
    `You help a blogger. Suggest up to 5 ${what} for the page below. ${RULES}`,
    known.length > 0 ? `Prefer these, which the site uses already, and only add a new one when none fits: ${known.slice(0, 300).join(', ')}.` : '',
    current.length > 0 ? `The page already has: ${current.join(', ')}. Do not repeat those.` : '',
    '',
    page,
  ].filter((l, i) => l !== '' || i > 2).join('\n');
}

/** Read the suggestions out of what a tool answered, also when it added words around them. */
export function readSuggestions(answer: string): string[] {
  const text = answer.trim();
  const tidy = (list: unknown[]) => [...new Set(list.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean))];
  const [from, to] = [text.indexOf('['), text.lastIndexOf(']')];
  if (from >= 0 && to > from) {
    try {
      const value: unknown = JSON.parse(text.slice(from, to + 1));
      if (Array.isArray(value)) {
        return tidy(value);
      }
    } catch {
      // Not JSON after all: read it as lines.
    }
  }
  return tidy(
    text
      .split('\n')
      .filter((l) => !/^```/.test(l.trim()))
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/^["“'](.*)["”'],?$/, '$1')),
  );
}

export interface ChangeInput {
  title: string;
  /** The page around the part, and the part itself. Without a part, something new is written. */
  before: string;
  part: string;
  after: string;
  instruction: string;
}
/** How much of the page around the part is sent along. */
const AROUND = 4000;

export function changePrompt({ title, before, part, after, instruction }: ChangeInput): string {
  return [
    `You help a blogger with a page in Markdown. ${part ? 'Rewrite only the part inside the "change" tag, as asked. Keep its language, meaning, links and all Markdown marks (also those of lists at the start of a line), unless the wish says otherwise.' : 'Write what is asked, for the place of the empty "change" tag, in Markdown and in the language and tone of the page.'} The rest of the page is only there so that you know what it is about.`,
    'Do not use any tools and do not read or change any files. Answer with the new text for that place inside a "new" tag, and nothing else: no explanation, no code fence.',
    '',
    `The wish: ${instruction}`,
    '',
    `Title of the page: ${title || '(none yet)'}`,
    '',
    `${before.length > AROUND ? '[…]' : ''}${before.slice(-AROUND)}<change>${part}</change>${after.slice(0, AROUND)}${after.length > AROUND ? '[…]' : ''}`,
  ].join('\n');
}

/** The new text out of an answer, or null when it is not in there. */
export function readChange(answer: string): string | null {
  const found = /<new>([\s\S]*)<\/new>/.exec(answer)?.[1];
  return found === undefined ? null : found.replace(/<\/?change>/g, '').replace(/\r\n/g, '\n').trim();
}

/** A mode in which a tool changes files or runs commands without asking first. Each tool has its
 *  own names for it: `yolo`, `auto-edit`, `Autopilot`, `Accept edits`. */
export const isBold = ({ id, name }: { id: string; name: string }): boolean => /auto|yolo|accept|bypass|dont.?ask|allow/i.test(`${id.split('#').pop()} ${name}`);
