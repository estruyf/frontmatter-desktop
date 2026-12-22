import { describe, expect, it } from 'vitest';
import { frontMatterHead, parseFile, updateFile, type WriteOptions } from '../src/core/frontmatter';
import { rebase } from '../src/core/rebase';

const o: WriteOptions = { indentArrays: true, quoteStrings: false, commaSeparatedFields: [] };
const FILE = `---
# Shown on the card
title: "Hello: world"   # keep me
date: 2024-01-05
draft: true # not yet
empty:
tags:
  - one
  - two # second
summary: >-
  Folded text
  over lines

seo:
  title: Nested
  # inner comment
  index: yes
last: 'x'
---

# Body

Text
`;
const edit = (changes: Record<string, unknown>, text = FILE, options = o) => updateFile(text, changes, parseFile(text).body, options);
/** Lines that differ, as removed/added. */
const diff = (a: string, b: string) => {
  const [x, y] = [a.split('\n'), b.split('\n')];
  return { gone: x.filter((l) => !y.includes(l)), added: y.filter((l) => !x.includes(l)) };
};

describe('reading', () => {
  it('keeps dates as the text in the file', () => {
    expect(parseFile(FILE).data).toMatchObject({ title: 'Hello: world', date: '2024-01-05', draft: true, empty: null, tags: ['one', 'two'], last: 'x' });
  });
  it('returns the head only', () => expect(frontMatterHead(FILE).endsWith("last: 'x'\n---\n")).toBe(true));
  it('does not mistake a horizontal rule for front matter', () => {
    expect(parseFile('Intro\n\n---\ntitle: no\n---\n').kind).toBe('none');
  });
  it('is not ended by dashes inside a value', () => {
    expect(parseFile('---\ntitle: a --- b\ntext: |\n  ---\n  x\n---\nBody').data.title).toBe('a --- b');
  });
  it('never evaluates JavaScript front matter', () => {
    const p = parseFile('---js\n{ title: (globalThis.pwned = 1) }\n---\nBody');
    expect(p).toMatchObject({ kind: 'unsupported', editable: false, body: 'Body' });
    expect((globalThis as Record<string, unknown>).pwned).toBeUndefined();
  });
  it('locks broken YAML but still gives the body', () => {
    expect(parseFile('---\na: [1\nb: 2\n---\nBody')).toMatchObject({ editable: false, body: 'Body' });
  });
});

describe('writing', () => {
  it('returns the same bytes when nothing changed', () => {
    for (const f of [FILE, FILE.replace(/\n/g, '\r\n'), '\uFEFF' + FILE, 'no front matter\n', '---\n---\n']) {
      expect(updateFile(f, {}, parseFile(f).body, o)).toBe(f);
    }
  });
  it.each([
    [{ title: 'New' }, 'title: "Hello: world"   # keep me', 'title: "New"   # keep me'],
    [{ draft: false }, 'draft: true # not yet', 'draft: false # not yet'],
    [{ date: '2024-02-01' }, 'date: 2024-01-05', 'date: 2024-02-01'],
    [{ empty: 'now set' }, 'empty:', 'empty: now set'],
    [{ last: "it's" }, "last: 'x'", "last: 'it''s'"],
  ])('changes one line for %o', (change, before, after) => {
    expect(diff(FILE, edit(change))).toEqual({ gone: [before], added: [after] });
  });
  it('replaces lists and block text without touching neighbours', () => {
    expect(diff(FILE, edit({ tags: ['one', 'three'] }))).toEqual({ gone: ['  - two # second'], added: ['  - three'] });
    const out = edit({ summary: 'Short' });
    expect(out).toContain('summary: Short\n\nseo:');
    expect(out).toContain('  # inner comment');
  });
  it('removes and adds fields', () => {
    expect(diff(FILE, edit({ draft: undefined }))).toEqual({ gone: ['draft: true # not yet'], added: [] });
    expect(diff(FILE, edit({ tags: undefined })).gone).toEqual(['tags:', '  - one', '  - two # second']);
    expect(edit({ added: 5 })).toContain("last: 'x'\nadded: 5\n---\n");
    expect(edit({ last: undefined })).toContain('index: yes\n---\n');
  });
  it('keeps the list style of the file', () => {
    expect(edit({ tags: ['b'] }, '---\ntags:\n- a\n---\n')).toBe('---\ntags:\n- b\n---\n');
    expect(edit({ tags: ['b'] }, '---\ntags: [a]\n---\n', { ...o, indentArrays: false })).toBe('---\ntags:\n- b\n---\n');
  });
  it('quotes words that YAML 1.1 readers turn into booleans, and leaves dates plain', () => {
    expect(edit({ a: 'no', b: '2024-01-01', c: '12:30' }, '---\nx: 1\n---\n')).toBe('---\nx: 1\na: "no"\nb: 2024-01-01\nc: "12:30"\n---\n');
  });
  it('survives awkward text', () => {
    for (const title of ['a: b # c', '- x', "it's $& \\ \"q\"", '---', 'line\nbreak', '  pad ', '{{x}}', '@a', '123', 'null', '😀', '']) {
      expect(parseFile(edit({ title })).data.title).toBe(title);
    }
  });
  it('keeps Windows line endings', () => {
    const crlf = FILE.replace(/\n/g, '\r\n');
    const out = updateFile(crlf, { tags: ['a', 'b'] }, 'New\n\nbody\n', o);
    expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(parseFile(out)).toMatchObject({ body: 'New\n\nbody\n', data: { tags: ['a', 'b'] } });
  });
  it('adds front matter to a file without any', () => {
    expect(edit({ title: 'T' }, 'Body\n')).toBe('---\ntitle: T\n---\n\nBody\n');
    expect(edit({ title: 'T' }, '---\n---\nBody\n')).toBe('---\ntitle: T\n---\nBody\n');
  });
  it('joins comma separated fields', () => {
    expect(edit({ tags: ['a', 'b'] }, '---\ntags: a\n---\n', { ...o, commaSeparatedFields: ['tags'] })).toBe('---\ntags: a, b\n---\n');
  });
  it('refuses an edit that would change another field', () => {
    const anchored = '---\na: &x one\nb: *x\n---\n';
    expect(() => edit({ a: 'two' }, anchored)).toThrow(/safely/);
  });
  it('refuses field edits it does not support, but allows the body', () => {
    const toml = '+++\ntitle = "x"\n+++\nBody';
    expect(parseFile(toml).data.title).toBe('x');
    expect(() => edit({ title: 'y' }, toml)).toThrow(/TOML/);
    expect(updateFile(toml, {}, 'New', o)).toBe('+++\ntitle = "x"\n+++\nNew');
  });
});

describe('rebase', () => {
  const theirs = FILE.replace('draft: true', 'draft: false').replace('Text\n', 'Text!\n');
  const { body } = parseFile(FILE);
  it('combines edits to different things', () => {
    expect(rebase(FILE, theirs, { title: 'Mine' }, body)).toEqual({ body: parseFile(theirs).body, clashes: [] });
  });
  it('names what both sides changed', () => {
    expect(rebase(FILE, theirs, { draft: undefined, title: 'x' }, 'My text').clashes).toEqual(['draft', null]);
    expect(rebase(FILE, theirs, { draft: false }, body).clashes).toEqual([]);
  });
});
