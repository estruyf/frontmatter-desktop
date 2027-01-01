// Which other pages a text could link to: it has a few words together that
// only some titles have. One word alone says too little. Counted on this computer, without AI,
// so it is a guess by words and not by meaning.

import type { Range } from './findText';

export interface Target {
  path: string;
  title: string;
  /** When it came out; the newest of two that fit as well goes first. */
  time: number;
}
export interface LinkIdea extends Range {
  path: string;
  /** As it is in the text. */
  words: string;
}
interface Entry {
  target: Target;
  weight: number;
}
export type LinkIndex = Map<string, Entry[]>;

/** Words that say nothing about a subject, in the languages most of these sites are in. */
const PLAIN = new Set(`a about after all also an and any are as at back be been before best better between both but by can could do does don't done down each even every everything few first for from get gets getting go good great had has have here how i if in into is it it's its just keep know last less let like little look make makes making many me more most much my need never new next no not now of off on one only or other our out over own part put really right same see set should show simple small so some something start still such take than that the their them then there these they thing things this those through time to too top try two under up us use used using very via want was way ways we well were what when where which while who why will with within without work working works would year years you your
add adding build building change changes check configure create created creating custom easily easy enable find fix guide handle how-to implement install introduction issue learn manage problem quick run running setup solution solve solved solving step steps test tip tips tutorial update updated updates version write writing blog post article page content file files data user users app apps code project projects day days week month today going went gone looking look forward wrong right away ago back long little real full whole different several
aan al alle als bij dan dat de deze die dit door een en er geen het hoe ik in is je kan maar meer met mijn naar niet nog of om onze ook op over te tot uit van voor waar wat we welke wordt zijn zo
aber alle als am an auch auf aus bei bin das dein dem den der des die ein eine einem einen einer es für hat ich im ist kann mit nach nicht noch nur oder sie sind so um und uns von was wenn wie wir zu zum zur
au aux avec ce ces dans des du elle en est et il je la le les leur mais mes mon ne nos notre nous ou par pas plus pour que qui sa se ses son sont sur un une vos votre vous
al como con cuando de del el ella en es esta este las los más mi no nos para pero por que se sin sobre son su sus una uno y`.split(/\s+/));
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’+#.-]*[\p{L}\p{N}+#]|[\p{L}\p{N}]/gu;
/** The longest piece of a title that is looked for. */
const LONGEST = 6;
/** Words that more titles have are what the site is about, and point at no page in particular. */
const TITLES = 3;

interface Token extends Range {
  word: string;
}
const tokens = (text: string): Token[] => [...text.matchAll(WORD)].map((m) => ({ word: m[0].toLowerCase().replace(/’/g, "'"), from: m.index, to: m.index + m[0].length }));
const says = (word: string) => !PLAIN.has(word) && word.length > 1 && !/^[\d.-]+$/.test(word);
/** Only a space or a dash between two words: they belong together. */
const joined = (text: string, a: Token, b: Token) => /^[ \t\n-]{1,2}$/.test(text.slice(a.to, b.from));

export function linkIndex(targets: Target[]): LinkIndex {
  const index: LinkIndex = new Map();
  for (const target of targets) {
    const words = tokens(target.title);
    const seen = new Set<string>();
    for (let i = 0; i < words.length; i++) {
      for (let n = 2; n <= LONGEST && i + n <= words.length; n++) {
        const part = words.slice(i, i + n);
        if (!joined(target.title, part[n - 2], part[n - 1])) {
          break;
        }
        const telling = part.filter((t) => says(t.word)).length;
        const key = part.map((t) => t.word).join(' ');
        if (!says(part[0].word) || !says(part[n - 1].word) || telling < 2 || part.some((t) => /^(your?|my|our)$/.test(t.word)) || seen.has(key)) {
          continue;
        }
        seen.add(key);
        index.set(key, [...(index.get(key) ?? []), { target, weight: telling * 10 + (n === words.length ? 20 : 0) }]);
      }
    }
  }
  for (const [key, entries] of index) {
    if (entries.length > TITLES) {
      index.delete(key);
    }
  }
  return index;
}

/** The best ones first, each page once. `taken`: links, headings and code, where no link goes. */
export function linkIdeas(text: string, taken: Range[], index: LinkIndex, leave: Set<string>, most = 6): LinkIdea[] {
  const words = tokens(text);
  const best = new Map<string, LinkIdea & { weight: number; time: number }>();
  const sorted = [...taken].sort((a, b) => a.from - b.from);
  let t = 0;
  for (let i = 0; i < words.length; i++) {
    while (t < sorted.length && sorted[t].to <= words[i].from) {
      t++;
    }
    const until = sorted[t]?.from ?? Infinity;
    for (let n = Math.min(LONGEST, words.length - i); n > 1; n--) {
      const part = words.slice(i, i + n);
      const [from, to] = [part[0].from, part[n - 1].to];
      const found = index.get(part.map((w) => w.word).join(' '));
      if (!found || to > until || part.some((w, k) => k > 0 && !joined(text, part[k - 1], w))) {
        continue;
      }
      const fits = found.filter((e) => !leave.has(e.target.path));
      for (const { target, weight } of fits) {
        const own = weight - (fits.length - 1) * 3;
        if (own > (best.get(target.path)?.weight ?? 0)) {
          best.set(target.path, { path: target.path, from, to, words: text.slice(from, to), weight: own, time: target.time });
        }
      }
      if (fits.length > 0) {
        break;
      }
    }
  }
  // Two pages for the same words: only the newest of the best.
  const used = new Set<string>();
  return [...best.values()].sort((a, b) => b.weight - a.weight || b.time - a.time)
    .filter((idea) => !used.has(`${idea.from}`) && used.add(`${idea.from}`))
    .slice(0, most)
    .map(({ path, from, to, words: w }) => ({ path, from, to, words: w }));
}
