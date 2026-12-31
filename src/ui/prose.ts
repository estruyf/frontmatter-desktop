// Which part of a page is prose, for the corrections. The rest is code, addresses and what a site
// fills in, where nobody wants to hear about spelling.

import { markdownLanguage } from '@codemirror/lang-markdown';

interface Part {
  from: number;
  to: number;
}
/** What a site fills in or runs, which Markdown itself knows nothing about. */
const TEMPLATE = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|<!--[\s\S]*?-->|^:::.*$|^(?:import|export) .*(?:from\s|=|\{).*$/gm;

/** The text to check, as long as the page itself so that places stay the same, and what in it is not prose. */
export function proseOf(body: string): { text: string; skip: Part[] } {
  const skip: Array<Part & { block?: boolean }> = [];
  markdownLanguage.parser.parse(body).iterate({
    enter({ name, from, to }) {
      if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock|HTMLTag|Comment|CommentBlock|URL|Autolink|LinkReference)$/.test(name)) {
        skip.push({ from, to, block: /^(FencedCode|CodeBlock)$/.test(name) });
        return false;
      }
    },
  });
  const code = [...skip];
  const text = body.replace(TEMPLATE, (found, ...rest) => {
    const from = rest.find((r) => typeof r === 'number') as number;
    const to = from + found.length;
    // In code it is an example. A link or a bit of code in one of its values belongs to it.
    if (code.some((c) => from < c.to && to > c.from && (c.block || c.from < from || c.to > to))) {
      return found;
    }
    skip.push({ from, to });
    // As code, the sentence around it stays whole and nobody looks inside.
    return found.replace(/[^\n]+/g, (line) => (line.length > 2 ? `\`${'x'.repeat(line.length - 2)}\`` : ' '.repeat(line.length)));
  });
  // In order, and without what is inside another one.
  const parts: Part[] = [];
  for (const { from, to } of skip.sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (from >= (parts.at(-1)?.to ?? 0)) {
      parts.push({ from, to });
    }
  }
  return { text, skip: parts };
}
