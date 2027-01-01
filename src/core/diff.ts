// What is different between two texts, for a person to read: lines, and the words in them.
// A paragraph in Markdown is one long line, so without the words a typo looks like a rewrite.

export type Sign = '-' | '+' | ' ';
export interface DiffLine {
  sign: Sign;
  /** The text in pieces; `hot` is what is different from the other version of this line. */
  parts: Array<{ text: string; hot: boolean }>;
  /** Its number: in the old version for a line that went, in the new one for the others. */
  line: number;
}
/** Lines to show, or how many that are the same were left out. */
export type DiffBlock = DiffLine[] | number;

/** Two lists next to each other, by their longest common part. Null when that is too much work. */
export function align(a: string[], b: string[], limit = 2_000_000): Array<{ sign: Sign; text: string }> | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
    end++;
  }
  const same = (text: string) => ({ sign: ' ' as Sign, text });
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  if (x.length * y.length > limit) {
    return null;
  }
  const out = a.slice(0, start).map(same);
  // From the back, so that reading it forwards is simple.
  const long = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      long[i][j] = x[i] === y[j] ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
    }
  }
  let [i, j] = [0, 0];
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      out.push(same(x[i++]));
      j++;
    } else if (j >= y.length || (i < x.length && long[i + 1][j] >= long[i][j + 1])) {
      out.push({ sign: '-', text: x[i++] });
    } else {
      out.push({ sign: '+', text: y[j++] });
    }
  }
  return [...out, ...a.slice(a.length - end).map(same)];
}

const tokens = (line: string) => line.match(/[\p{L}\p{N}\p{M}_]+|\s+|[^\p{L}\p{N}\p{M}_\s]/gu) ?? [];
type Unnumbered = Omit<DiffLine, 'line'>;
const whole = (sign: Sign, text: string): Unnumbered => ({ sign, parts: [{ text, hot: false }] });

/** The words that differ in a line that was rewritten. Null when the two have too little in common. */
function words(before: string, after: string): [Unnumbered, Unnumbered] | null {
  const steps = align(tokens(before), tokens(after), 1_000_000);
  const shared = steps?.reduce((n, s) => n + (s.sign === ' ' ? s.text.trim().length : 0), 0) ?? 0;
  if (!steps || shared < Math.min(before.trim().length, after.trim().length) * 0.4) {
    return null;
  }
  const side = (sign: Sign): Unnumbered => {
    const parts: DiffLine['parts'] = [];
    for (const s of steps) {
      if (s.sign !== ' ' && s.sign !== sign) {
        continue;
      }
      const hot = s.sign === sign;
      const last = parts.at(-1);
      if (last?.hot === hot) {
        last.text += s.text;
      } else {
        parts.push({ text: s.text, hot });
      }
    }
    return { sign, parts };
  };
  return [side('-'), side('+')];
}

/** What went and what came between two short texts, in the order of the new one. */
export function compareWords(before: string, after: string): Array<{ sign: Sign; text: string }> {
  const steps = align(tokens(before), tokens(after), 1_000_000);
  const shared = steps?.reduce((n, s) => n + (s.sign === ' ' ? s.text.trim().length : 0), 0) ?? 0;
  if (!steps || shared < Math.min(before.trim().length, after.trim().length) * 0.4) {
    return [{ sign: '-' as Sign, text: before }, { sign: '+' as Sign, text: after }].filter((s) => s.text);
  }
  const out: typeof steps = [];
  for (const step of steps) {
    const last = out.at(-1);
    if (last?.sign === step.sign) {
      last.text += step.text;
    } else {
      out.push({ ...step });
    }
  }
  return out;
}

const split = (text: string) => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);

/** Both versions as blocks of changed lines with a little around them. Empty when they are the same. */
export function compareTexts(before: string, after: string, around = 2): DiffBlock[] {
  const [a, b] = [split(before), split(after)];
  const steps = align(a, b) ?? [...a.map((text) => ({ sign: '-' as Sign, text })), ...b.map((text) => ({ sign: '+' as Sign, text }))];
  if (steps.every((s) => s.sign === ' ')) {
    return [];
  }
  const found: Unnumbered[] = [];
  for (let i = 0; i < steps.length; ) {
    if (steps[i].sign === ' ') {
      found.push(whole(' ', steps[i++].text));
      continue;
    }
    const [gone, added]: [string[], string[]] = [[], []];
    for (; i < steps.length && steps[i].sign !== ' '; i++) {
      (steps[i].sign === '-' ? gone : added).push(steps[i].text);
    }
    const pairs = gone.map((text, n) => (n < added.length ? words(text, added[n]) : null));
    found.push(...gone.map((text, n) => pairs[n]?.[0] ?? whole('-', text)), ...added.map((text, n) => pairs[n]?.[1] ?? whole('+', text)));
  }
  let [old, now] = [0, 0];
  const lines = found.map((l): DiffLine => {
    old += l.sign === '+' ? 0 : 1;
    now += l.sign === '-' ? 0 : 1;
    return { ...l, line: l.sign === '-' ? old : now };
  });
  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => l.sign !== ' ' && near.fill(1, Math.max(0, i - around), i + around + 1));
  const blocks: DiffBlock[] = [];
  lines.forEach((line, i) => {
    const last = blocks.at(-1);
    if (near[i]) {
      if (Array.isArray(last)) {
        last.push(line);
      } else {
        blocks.push([line]);
      }
    } else if (typeof last === 'number') {
      blocks[blocks.length - 1] = last + 1;
    } else {
      blocks.push(1);
    }
  });
  return blocks;
}
