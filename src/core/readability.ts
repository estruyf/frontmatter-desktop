// How easy a text reads: the Flesch score, with the same steps as in the extension. It counts
// the way English words are built, so for other languages it says little.

export interface Readability {
  score: number;
  label: string;
  wordsPerSentence: number;
}

const letters = (word: string) => word.toLowerCase().replace(/[^a-z]/g, '');
function syllables(word: string): number {
  const w = letters(word);
  return w.length <= 2 ? 1 : Math.max(1, w.replace(/e$/, '').match(/[aeiouy]+/g)?.length ?? 1);
}

/** The sentences of a text without its marks. A list item or a heading is one of its own. */
export const sentencesOf = (prose: string): string[] => sentencesIn(prose).map((s) => s.text);

const BREAK = /\n\s*\n|\n(?=\s*(?:[-*+>|]|\d+[.)])\s)|(?<=[.!?…]["'”’)]*)\s+(?=[\p{Lu}\p{N}"'“‘(])/gu;
/** The same, each with where it is. */
export function sentencesIn(prose: string): Array<{ text: string; from: number; to: number }> {
  const out: Array<{ text: string; from: number; to: number }> = [];
  let start = 0;
  for (const end of [...prose.matchAll(BREAK), null]) {
    const piece = prose.slice(start, end?.index);
    const rest = piece.replace(/^[\s>*+|-]+|^\s*\d+[.)]\s+/, '').trimStart();
    if (/\p{L}/u.test(rest)) {
      const from = start + piece.length - rest.length;
      out.push({ text: rest.replace(/\s+/g, ' ').trim(), from, to: from + rest.trimEnd().length });
    }
    start = end ? end.index + end[0].length : start;
  }
  return out;
}

export const wordsIn = (text: string) => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu) ?? [];

/** Null for a text that is too short to say anything about. */
export function readability(prose: string): Readability | null {
  const sentences = sentencesOf(prose);
  const words = wordsIn(sentences.join(' '));
  if (words.length < 30) {
    return null;
  }
  const perSentence = words.length / sentences.length;
  const perWord = words.reduce((n, w) => n + syllables(w), 0) / words.length;
  const score = Math.max(0, Math.min(100, Math.round(206.835 - 1.015 * perSentence - 84.6 * perWord)));
  const label = score >= 80 ? 'Very easy' : score >= 60 ? 'Easy' : score >= 30 ? 'Standard' : score >= 10 ? 'Difficult' : 'Very difficult';
  return { score, label, wordsPerSentence: Math.round(perSentence * 10) / 10 };
}
