import { markdownLanguage } from '@codemirror/lang-markdown';

export interface Heading {
  from: number;
  level: number;
  title: string;
  anchor: string;
}

/** Use the editor's Markdown grammar so fenced examples don't become headings. */
export function writingStats(text: string) {
  const headings: Heading[] = [];
  const anchors = new Set<string>();
  let prose = '';
  let start = 0;
  let headingStart = 0;
  const skip = /^(FencedCode|CodeBlock|HTMLBlock|HTMLTag|URL|LinkTitle|LinkReference|HeaderMark|EmphasisMark|LinkMark|CodeMark)$/;
  const heading = /^(ATX|Setext)Heading(\d)$/;
  markdownLanguage.parser.parse(text).iterate({
    enter(node) {
      if (heading.test(node.name)) headingStart = prose.length + node.from - start;
      if (skip.test(node.name)) {
        prose += text.slice(start, node.from);
        start = node.to;
        return false;
      }
    },
    leave(node) {
      const match = heading.exec(node.name);
      if (!match) return;
      const title = (prose.slice(headingStart) + text.slice(start, node.to)).trim().replace(/\s+/g, ' ');
      const slug = title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
      let anchor = slug;
      for (let n = 1; anchors.has(anchor); n++) anchor = `${slug}-${n}`;
      anchors.add(anchor);
      headings.push({ from: node.from, level: Number(match[2]), title, anchor });
    },
  });
  prose += text.slice(start);
  const words = prose.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0;
  return { headings, words, minutes: Math.ceil(words / 200) };
}
