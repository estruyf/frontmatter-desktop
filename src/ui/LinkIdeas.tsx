// Pages of the site that the text could link to, and the other way around.

import { markdownLanguage } from '@codemirror/lang-markdown';
import { useDeferredValue, useMemo } from 'react';
import { folderFor } from '../core/config';
import { previewPath } from '../core/create';
import { contentTypeFor } from '../core/fields';
import type { Range } from '../core/findText';
import { parseFile } from '../core/frontmatter';
import { type LinkIdea, linkIdeas, type LinkIndex, linkIndex } from '../core/linkIdeas';
import { statusOf } from '../core/list';
import type { PageFile, Site } from '../core/types';
import { getTexts } from './api';
import { summarise } from './ContentList';

/** The address of a page on the site. */
export function addressTo(page: PageFile, site: Site): string {
  const { data } = summarise(page, site);
  const { config } = site;
  return previewPath(page.path, data, contentTypeFor(data, page.path, config), folderFor(page.path, config), config);
}
/** As it can be between the brackets of a link in Markdown. */
export const inLink = (address: string) => address.replace(/[\s()<>]/g, (c) => encodeURIComponent(c).replace('(', '%28').replace(')', '%29'));

/** Where no link goes: in another link, a heading, code, HTML, or what a template fills in. */
function takenIn(body: string): Range[] {
  const taken = [...body.matchAll(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|^(?:import|export)\s.*$/gm)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
  markdownLanguage.parser.parse(body).iterate({
    enter({ name, from, to }) {
      if (/^(Link|Image|URL|Autolink|LinkReference|FencedCode|CodeBlock|InlineCode|HTMLBlock|HTMLTag|Comment|CommentBlock|(ATX|Setext)Heading\d)$/.test(name)) {
        taken.push({ from, to });
        return false;
      }
    },
  });
  return taken;
}

const known = new WeakMap<PageFile[], Map<string, LinkIndex>>();
/** Of the pages in one language that visitors can see. */
function indexOf(site: Site, language: string): LinkIndex {
  const all = known.get(site.pages) ?? new Map<string, LinkIndex>();
  known.set(site.pages, all);
  let index = all.get(language);
  if (!index) {
    index = linkIndex(site.pages.map((p) => summarise(p, site)).filter((p) => p.language === language && p.published && !p.draft && statusOf(p, site.config) !== 'scheduled').map((p) => ({ path: p.path, title: p.title, time: p.date?.getTime() ?? 0 })));
    all.set(language, index);
  }
  return index;
}
const languageOf = (site: Site, path: string) => folderFor(path, site.config)?.language ?? '';

export interface Could {
  path: string;
  words: string;
}
/** The pages with words of the title of this one, that don't link to it yet. */
export async function couldLinkTo(site: Site, path: string, already: string[]): Promise<Could[]> {
  const page = site.pages.find((p) => p.path === path);
  if (!page) {
    return [];
  }
  const language = languageOf(site, path);
  // With all pages, so that words many titles have are left out. This one can be a draft still.
  const whole = indexOf(site, language);
  const own = linkIndex([{ path, title: summarise(page, site).title, time: 0 }]);
  const index: LinkIndex = new Map([...own].filter(([words]) => (whole.get(words)?.length ?? 0) <= 2 && !isCommon(site, language, words)));
  const texts = await getTexts(site);
  return site.pages.flatMap((p) => {
    if (p.path === path || already.includes(p.path) || languageOf(site, p.path) !== language || !texts[p.path]) {
      return [];
    }
    const { body } = parseFile(texts[p.path]);
    // Quick first: nearly every page has none of it.
    const low = body.toLowerCase();
    if (![...index.keys()].some((words) => low.includes(words.split(' ')[0]))) {
      return [];
    }
    const [idea] = linkIdeas(body, takenIn(body), index, new Set(), 1);
    return idea ? [{ path: p.path, words: idea.words.replace(/\s+/g, ' ') }] : [];
  }).slice(0, 30);
}
/** Words that so many titles have that the index left them out. */
const isCommon = (site: Site, language: string, words: string) => !indexOf(site, language).has(words) && site.pages.filter((p) => languageOf(site, p.path) === language && ` ${summarise(p, site).title.toLowerCase()} `.includes(words)).length > 3;

interface Props {
  site: Site;
  path: string;
  body: string;
  /** The pages it links to already. */
  linked: string[];
  onJump: (at: Range) => void;
  onOpen: (path: string) => void;
  /** Absent when the page can't be changed. */
  onLink?: (idea: LinkIdea, address: string) => void;
}

export function LinkIdeas({ site, path, body, linked, onJump, onOpen, onLink }: Props) {
  const text = useDeferredValue(body);
  const ideas = useMemo(() => linkIdeas(text, takenIn(text), indexOf(site, languageOf(site, path)), new Set([path, ...linked])), [site, path, text, linked]);
  if (ideas.length === 0) {
    return null;
  }
  const pageOf = (p: string) => site.pages.find((x) => x.path === p)!;
  return (
    <section className="stack tight" aria-label="Links you could add">
      <h3>Links you could add</h3>
      <p className="hint">You wrote about this before.</p>
      <ul className="link-ideas">
        {ideas.map((idea) => (
          <li key={idea.path}>
            <div>
              <button className="link" title="Show it in the text" onClick={() => onJump(idea)}>“{idea.words.replace(/\s+/g, ' ')}”</button>
              <span className="hint">to <button className="link" title={`Open ${idea.path}`} onClick={() => onOpen(idea.path)}>{summarise(pageOf(idea.path), site).title}</button></span>
            </div>
            {onLink && <button className="button" aria-label={`Link “${idea.words}”`} onClick={() => onLink(idea, inLink(addressTo(pageOf(idea.path), site)))}>Link</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
