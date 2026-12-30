import { describe, expect, it } from 'vitest';
import { frontMatterInside, whatIsWrong } from '../src/core/frontmatter';
import type { Site } from '../src/core/types';
import { changed, HEAD, restore } from '../src/ui/pageHistory';
import { afterSave, dataOf, filesFor } from '../src/ui/publish';
import { asChanges, brokenIn, draftText, freshDraft, isDirty, wholeText, withHead, withText, withWhole } from '../src/ui/site';

const site = { config: { indentArrays: true, quoteStrings: false, commaSeparatedFields: [], autoUpdateDate: false } } as unknown as Site;
const file = '---\ntitle: One # mine\ntags:\n  - a\n---\n\nText.\n';
const typed = file.replace('title: One # mine\n', '').replace('---\n\nText', '# Last\ntitle: "Two"\n---\n\nText');

describe('the whole file, typed by hand', () => {
  it('is saved exactly as it was typed', () => {
    const d = withWhole(freshDraft('1', file), typed, site);
    expect(filesFor(site, 'a.md', d).text).toBe(typed);
    expect(dataOf(d)).toEqual({ title: 'Two', tags: ['a'] });
    expect(isDirty(d)).toBe(true);
    expect(isDirty(withWhole(d, file, site))).toBe(false);
  });
  it('also when only a comment is different, and with other line ends', () => {
    const crlf = file.replace(/\n/g, '\r\n');
    const d = withWhole(freshDraft('1', crlf), file.replace('# mine', '# yours'), site);
    expect(isDirty(d)).toBe(true);
    expect(draftText(d, site)).toBe(crlf.replace('# mine', '# yours'));
    expect(wholeText(d, site)).toBe(file.replace('# mine', '# yours'));
  });
  it('is only a change of the text when that is all there is', () => {
    const d = withWhole({ ...freshDraft('1', file), changes: { title: 'Three' } }, file.replace('One', 'Three').replace('Text.', 'More.'), site);
    expect(d.raw).toBeUndefined();
    expect(d).toMatchObject({ changes: { title: 'Three' }, body: '\nMore.\n' });
  });
  it('goes together with fields that change after it', () => {
    const d = { ...withWhole(freshDraft('1', file), typed, site), changes: { tags: ['b'] } };
    expect(draftText(d, site)).toBe(typed.replace('- a', '- b'));
    expect(asChanges(d).changes).toEqual({ title: 'Two', tags: ['b'] });
    expect(draftText(withText(d, file), site)).toContain('# Last');
    expect(dataOf(withText(d, file))).toEqual({ title: 'One', tags: ['a'] });
  });
  it('is never saved half', () => {
    for (const text of [file.replace('One', '"One'), file.replace('title: One # mine', 'title'), '---\ntitle: One\n\nText.\n']) {
      const d = withWhole(freshDraft('1', file), text, site);
      expect(brokenIn(d)?.line).toBeGreaterThan(0);
      expect(() => filesFor(site, 'a.md', d)).toThrow(/^Line/);
      expect(wholeText(d, site)).toBe(text);
    }
    expect(brokenIn(freshDraft('1', '---\ntitle: "One\n---\nText'))).toBeNull();
    expect(brokenIn(withWhole(freshDraft('1', 'Text'), '---\ntitle: x\n', site))).not.toBeNull();
    expect(brokenIn(withWhole(freshDraft('1', 'Text'), '---\ntitle: x\n---\nText', site))).toBeNull();
    expect(whatIsWrong('---\na: "x"\nb: "half\nc: 1\n---\n')).toMatchObject({ line: 3, text: 'the " that starts here has no " at its end' });
    expect(whatIsWrong('+++\na = 1\nb = \n+++\n')?.line).toBe(3);
  });
  it('can take away the front matter, and change one of another kind', () => {
    expect(filesFor(site, 'a.md', withWhole(freshDraft('1', file), 'Text.\n', site)).text).toBe('Text.\n');
    const toml = '+++\ntitle = "One"\n+++\nText.\n';
    expect(filesFor(site, 'a.md', withWhole(freshDraft('1', toml), toml.replace('One', 'Two'), site)).text).toBe(toml.replace('One', 'Two'));
  });
  it('can be undone, comments and all', () => {
    const before = freshDraft('1', file);
    const after = withWhole(before, file.replace('# mine', '# yours'), site);
    expect(changed(before, after, [], site)).toEqual([HEAD]);
    const back = restore(after, before, [], () => false, site);
    expect(isDirty(back)).toBe(false);
    expect(changed(back, before, [], site)).toEqual([]);
    expect(wholeText(restore(back, after, [], () => false, site), site)).toBe(wholeText(after, site));
  });
  it('is kept when it goes on while it saves', () => {
    const sent = withWhole(freshDraft('1', file), typed, site);
    const more = typed.replace('Last', 'Very last');
    const now = afterSave(sent, withWhole(sent, more, site), '2', typed, null);
    expect(now.sha).toBe('2');
    expect(draftText(now, site)).toBe(more);
    expect(isDirty(now)).toBe(true);
    expect(isDirty(afterSave(sent, sent, '2', typed, null))).toBe(false);
    // Back to how it was, while it saves: that is a change too.
    expect(draftText(afterSave(sent, withWhole(sent, file, site), '2', typed, null), site)).toBe(file);
  });
});

describe('only the front matter, typed by hand', () => {
  const inside = (d: Parameters<typeof wholeText>[0]) => frontMatterInside(wholeText(d, site)).text;
  it('leaves the text and the lines around it as they are', () => {
    for (const text of [file, file.replace(/\n/g, '\r\n'), `\uFEFF${file}`, file.replace(/---$/m, '--- yaml'), '+++\ntitle = "One"\n+++\nText.\n', '---\ntitle: One\n---']) {
      const d = freshDraft('1', text);
      const next = withHead(d, `${inside(d)}\n# more`, site);
      expect(next.body).toBe(d.body);
      expect(draftText(next, site)!.replace(/\r?\n# more/, '')).toBe(text);
      expect(inside(next)).toBe(`${inside(d)}\n# more`);
      expect(isDirty(withHead(next, inside(d), site))).toBe(false);
    }
  });
  it('can be the first of a page, and go away again', () => {
    const d = freshDraft('1', 'Text.\n');
    expect(inside(d)).toBe('');
    const next = withHead(d, 'title: x', site);
    expect(draftText(next, site)).toBe('---\ntitle: x\n---\nText.\n');
    expect(next.body).toBe(d.body);
    expect(isDirty(withHead(next, '', site))).toBe(false);
  });
  it('can be empty, and be filled in again', () => {
    const d = withHead(freshDraft('1', file), '', site);
    expect(draftText(d, site)).toBe('---\n---\n\nText.\n');
    expect(draftText(withHead(d, 'a: 1\n', site), site)).toBe('---\na: 1\n\n---\n\nText.\n');
  });
  it('is on top of fields that changed before', () => {
    const d = { ...freshDraft('1', file), changes: { title: 'Two' } };
    expect(draftText(withHead(d, `${inside(d)}\nmood: happy`, site), site)).toMatch(/^---\ntitle: Two.*\ntags:\n {2}- a\nmood: happy\n---\n\nText\.\n$/);
  });
});
