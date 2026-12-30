import { describe, expect, it } from 'vitest';
import { changed, restore, TEXT } from '../src/ui/pageHistory';
import { dataOf } from '../src/ui/publish';
import { freshDraft, isDirty } from '../src/ui/site';

const file = '---\ntitle: One\ntags:\n  - a\nlastmod: 2026-01-01\n---\n\nText.\n';
const none = () => false;

describe('undo on a page', () => {
  it('knows what is different', () => {
    const d = freshDraft('1', file);
    expect(changed(d, { ...d, body: 'Other' })).toEqual([TEXT]);
    expect(changed(d, { ...d, changes: { title: 'Two', tags: ['a'] } })).toEqual(['title']);
    expect(changed(d, { ...d, changes: { lastmod: '2026-02-02' } }, ['lastmod'])).toEqual([]);
  });

  it('goes back over a save, and leaves the date of that alone', () => {
    const before = freshDraft('1', file);
    const now = freshDraft('2', file.replace('One', 'Two').replace('  - a', '  - b').replace('2026-01-01', '2026-02-02').replace('Text.', 'More.'));
    const back = restore(now, before, ['lastmod'], none);
    expect(back.sha).toBe('2');
    expect(back.body).toBe(before.body);
    expect(back.changes).toEqual({ title: 'One', tags: ['a'] });
    // And forward again, to exactly what is in the file.
    const forward = restore(back, now, ['lastmod'], none);
    expect(isDirty(forward)).toBe(false);
  });

  it('takes away a field that was not there, and brings back one that was', () => {
    const [without, withIt] = [freshDraft('1', '---\ntitle: One\n---\n'), freshDraft('2', '---\ntitle: One\nextra: x\n---\n')];
    expect(dataOf(restore(withIt, without, [], none))).toEqual({ title: 'One' });
    expect(dataOf(restore(without, withIt, [], none))).toEqual({ title: 'One', extra: 'x' });
  });

  it('brings a new image back, unless it is in the site already', () => {
    const d = freshDraft('1', file);
    const upload = { path: 'a.png', base64: '', url: '' };
    expect(restore(d, { ...d, uploads: [upload] }, [], none).uploads).toEqual([upload]);
    expect(restore(d, { ...d, uploads: [upload] }, [], () => true).uploads).toEqual([]);
  });
});
