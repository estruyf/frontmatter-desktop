// Corrections while someone writes: what is kept about them, and which text they are for. The
// checking itself is done by Harper, on this computer: see `src/ui/proofWorker.ts`.

/** The kinds of English that Harper knows. */
export const ENGLISH = ['american', 'british', 'australian', 'canadian', 'indian'] as const;
export type English = (typeof ENGLISH)[number];

export interface Suggestion {
  /** `after`: what is there stays, and this comes behind it. */
  how: 'replace' | 'remove' | 'after';
  text: string;
}
/** What the checker found, at its place in the text. */
export interface Issue {
  from: number;
  to: number;
  /** `style`: not wrong, but it can be better. */
  level: 'mistake' | 'style';
  /** A word that is not in the dictionary, which someone can add to it. */
  word: boolean;
  message: string;
  suggestions: Suggestion[];
  /** Found by the AI tool, when someone asked for it. */
  ai?: boolean;
}

// What people type most, so also what they mistype most.
const FREQUENT = new Set('a about after all also am an and any are as at back be because been before being but by can come could day did do does done even every few find first for from get give go good got had has have he her here him his how i if in into is it its just know last like little long look made make many may me more most much must my need never new no not now of off on one only or other our out over own part people right said same say see she should so some still such take than that the their them then there these they thing think this those through time to too two up us use used very want was way we well went were what when where which while who why will with work would year you your'.split(' '));
/** Two letters that changed places, back again: `fo` can be `of`. */
const swapped = (word: string) => Array.from({ length: Math.max(0, word.length - 1) }, (_, i) => word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2)).filter((w) => w !== word);
const like = (word: string, as: string) => (as.length > 1 && as === as.toUpperCase() ? word.toUpperCase() : /^\p{Lu}/u.test(as) ? word[0].toUpperCase() + word.slice(1) : word);

/** The most likely word first. The checker goes by how a word looks, and not by how often it is used. */
export function likelyWords(typed: string, offered: string[]): string[] {
  const turned = swapped(typed.toLowerCase());
  const rank = (w: string) => (turned.includes(w.toLowerCase()) ? 0 : FREQUENT.has(w.toLowerCase()) ? 1 : 2);
  const all = [...turned.filter((w) => FREQUENT.has(w)).map((w) => like(w, typed)), ...offered];
  return all.filter((w, i) => all.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i).sort((a, b) => rank(a) - rank(b));
}

/** The sentence something is in, on its own line. */
export function sentenceAt(text: string, { from, to }: { from: number; to: number }): { from: number; to: number } {
  const before = text.slice(text.lastIndexOf('\n', from - 1) + 1, from);
  return {
    from: from - before.length + (/^[\s\S]*[.!?]\s+/.exec(before)?.[0].length ?? 0),
    to: to + /^[^\n]*?(?=[.!?](?:\s|$)|\n|$)/.exec(text.slice(to))![0].length,
  };
}

const STYLE = /^(Enhancement|Readability|Redundancy|Style)$/;
export const levelOf = (kind: string): Issue['level'] => (STYLE.test(kind) ? 'style' : 'mistake');

/** What this person taught the checker. Kept by the app, for all sites. */
export interface Words {
  words: string[];
  /** What to be silent about: see `ignoreKey`. */
  ignored: string[];
}
const MAX = 5000;
const texts = (list: unknown, max: number) => [...new Set((Array.isArray(list) ? list : []).filter((w): w is string => typeof w === 'string').map((w) => w.trim()).filter((w) => w && w.length <= max && !/\s/.test(w)))].slice(-MAX);
export function readWords(given: unknown): Words {
  const { words, ignored } = (given && typeof given === 'object' ? given : {}) as Partial<Words>;
  return { words: texts(words, 100).sort((a, b) => a.localeCompare(b)), ignored: texts(ignored, 40) };
}
export interface WordsChange {
  add?: string;
  remove?: string;
  ignore?: string;
  /** Say everything again that was ignored. */
  again?: boolean;
}
export const changeWords = (now: Words, { add, remove, ignore, again }: WordsChange): Words =>
  readWords({ words: [...now.words, add].filter((w) => w !== remove), ignored: again ? [] : [...now.ignored, ignore] });

/** The same remark about the same sentence, wherever that sentence is. The sentence itself is not kept. */
export function ignoreKey(text: string, { from, to, message }: Pick<Issue, 'from' | 'to' | 'message'>): string {
  const sentence = sentenceAt(text, { from, to });
  const key = [message, from - sentence.from, text.slice(sentence.from, sentence.to)].join('\n');
  // Two times FNV-1a, from different starts.
  return [0x811c9dc5, 0x01000193].map((seed) => {
    let hash = seed;
    for (let i = 0; i < key.length; i++) {
      hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }).join('-');
}

// Words that English is full of, and the languages around it are not.
const COMMON = new Set('the and to of that it you for with this are as be have has from your can not but how what when or by if they we our will there which their'.split(' '));

/** Whether a text is in English. Harper has a check for this too, but there a few typing errors make it another language. */
export function looksEnglish(text: string): boolean {
  const words = text.slice(0, 20_000).toLowerCase().match(/\p{L}[\p{L}\p{M}'’]*/gu) ?? [];
  // Too little to say anything about.
  return words.length < 8 || words.filter((w) => COMMON.has(w)).length / words.length >= 0.1;
}

/** `language` is what the settings of the site say about the page, if they do. */
export const isEnglish = (language: string | undefined, text: string): boolean => (language ? /^en(?![a-z])/i.test(language) : looksEnglish(text));
