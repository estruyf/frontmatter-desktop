// Rules of the site's own for what someone types in a field, with the site's own words for
// when it does not fit. Only this app reads them: the extension has none for texts.

import type { Field, FieldType } from './types';

export interface TextRule {
  /** A regular expression that the whole text has to fit. */
  pattern?: string;
  /** What to say when it doesn't. */
  message?: string;
  minLength?: number;
  maxLength?: number;
}

/** The fields with words of the writer in them. */
export const WITH_RULES: FieldType[] = ['string', 'slug', 'list'];

export interface Preset {
  id: string;
  label: string;
  pattern: string;
  message: string;
  example: string;
}
/** The usual ones, so that nobody needs to know what a regular expression is. */
export const PRESETS: Preset[] = [
  { id: 'url', label: 'A web address', pattern: 'https?://[^\\s]+\\.[^\\s]+', message: 'This should be a web address, such as https://example.com.', example: 'https://example.com' },
  { id: 'email', label: 'An email address', pattern: '[^\\s@]+@[^\\s@]+\\.[^\\s@]+', message: 'This should be an email address, such as info@example.com.', example: 'info@example.com' },
  { id: 'slug', label: 'Small letters, numbers and dashes', pattern: '[a-z0-9]+(-[a-z0-9]+)*', message: 'Use only small letters, numbers and dashes, such as my-first-page.', example: 'my-first-page' },
  { id: 'digits', label: 'Only numbers', pattern: '[0-9]+', message: 'Use only numbers.', example: '1234' },
  { id: 'color', label: 'A color code', pattern: '#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})', message: 'This should be a color code, such as #ff8800.', example: '#ff8800' },
  { id: 'time', label: 'A time', pattern: '([01][0-9]|2[0-3]):[0-5][0-9]', message: 'This should be a time, such as 09:30.', example: '09:30' },
];
export const presetOf = (rule: TextRule | undefined) => PRESETS.find((p) => p.pattern === rule?.pattern);

/** Longer than this is no text for a pattern, and could keep the app busy for a long time. */
const LONGEST = 2000;

/** The pattern, for the whole text. Null when there is none, or when it can't be read. */
export function regexOf(pattern: unknown): RegExp | null {
  if (typeof pattern !== 'string' || !pattern) {
    return null;
  }
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    try {
      // Some that are fine without the `u` are not with it, such as `\-`.
      return new RegExp(`^(?:${pattern})$`);
    } catch {
      return null;
    }
  }
}

const letters = (n: number) => `${n} ${n === 1 ? 'character' : 'characters'}`;

/** What is wrong with a text, or null. */
export function breaksRule(rule: TextRule | undefined, text: string): string | null {
  if (!rule || typeof rule !== 'object' || !text) {
    return null;
  }
  const { minLength: min, maxLength: max } = rule;
  // As people count them: an emoji is one.
  const length = [...text].length;
  if (typeof min === 'number' && length < min) {
    return `This should have ${letters(min)} or more, and has ${length}.`;
  }
  if (typeof max === 'number' && length > max) {
    return `This should have ${letters(max)} or less, and has ${length}.`;
  }
  const regex = text.length > LONGEST ? null : regexOf(rule.pattern);
  return regex && !regex.test(text) ? rule.message?.trim() || presetOf(rule)?.message || 'This is not written the way your site asks for.' : null;
}

/** What to write in the settings: nothing when no rule is left. */
export function withRule(field: Field, change: Partial<TextRule>): TextRule | undefined {
  const next = Object.fromEntries(Object.entries({ ...field.validation, ...change }).filter(([, v]) => v !== undefined && v !== ''));
  return Object.keys(next).some((k) => k !== 'message') ? next : undefined;
}

/** What is wrong with the rule itself, in words. */
export function ruleProblem(field: Field): string | null {
  const rule = field.validation;
  if (!rule || typeof rule !== 'object') {
    return null;
  }
  if (rule.pattern && !regexOf(rule.pattern)) {
    return 'has a pattern that can’t be read, so it is not checked';
  }
  return typeof rule.minLength === 'number' && typeof rule.maxLength === 'number' && rule.minLength > rule.maxLength ? 'asks for more characters than it allows' : null;
}

interface Wrong {
  text: string;
  /** What it most likely was meant to be. */
  meant?: string;
}

/** Whether a text can be where a link goes: to another site, or to a page of this one. */
export function addressProblem(given: string): Wrong | null {
  const text = given.trim();
  const usual = 'This should be a web address, such as https://example.com, or a page of this site, such as /about.';
  if (/\s/.test(text) || /^(javascript|data|vbscript):/i.test(text)) {
    return { text: usual };
  }
  if (/^(https?:)?\/\//i.test(text)) {
    return /^(https?:)?\/\/[^/?#]+/i.test(text) ? null : { text: usual };
  }
  if (/^([a-z][a-z\d+.-]*:|[/#?]|\.\.?\/)/i.test(text) || /\.(mdx?|markdown|html?|pdf|zip)([?#].*)?$/i.test(text)) {
    return null;
  }
  if (/^[^\s@/?#]+@[^\s@/?#]+\.[a-z]{2,}$/i.test(text)) {
    return { text: 'This is an email address. A link to it starts with mailto:.', meant: `mailto:${text}` };
  }
  return /^([a-z\d-]+\.)+[a-z]{2,}([/?#:].*)?$/i.test(text) ? { text: 'A link to another site starts with https://.', meant: `https://${text}` } : { text: usual };
}

/** A color as style sheets write it: a code, a name, or something such as `rgb(…)`. */
export function colorProblem(given: string): Wrong | null {
  const text = given.trim();
  if (/^(#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|[a-z]+|[a-z-]+\([^()]*(\([^()]*\)[^()]*)*\))$/i.test(text) && !/^[\da-f]{6}$/i.test(text)) {
    return null;
  }
  return { text: 'This should be a color, such as #ff8800.', ...(/^([\da-f]{3}|[\da-f]{6})$/i.test(text) ? { meant: `#${text}` } : {}) };
}
