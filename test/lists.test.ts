import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { moveItems } from '../src/ui/lists';

/** The text after the key, with `|` for the cursor (two for a selection). Null when the key is not for the list. */
function press(given: string, by: 1 | -1): string | null {
  const parts = given.split('|');
  const anchor = parts[0].length;
  const state = EditorState.create({ doc: parts.join(''), selection: { anchor, head: anchor + (parts.length > 2 ? parts[1].length : 0) }, extensions: markdown({ base: markdownLanguage }) });
  const spec = moveItems(state, by);
  if (!spec) {
    return null;
  }
  const { state: next } = state.update(spec);
  const { from, to, empty } = next.selection.main;
  return empty ? `${next.sliceDoc(0, from)}|${next.sliceDoc(from)}` : `${next.sliceDoc(0, from)}|${next.sliceDoc(from, to)}|${next.sliceDoc(to)}`;
}

describe('the level of an item in a list', () => {
  it.each([
    ['an item', '- One\n- Two|', '- One\n  - Two|'],
    ['a new, empty item', '- One\n- |', '- One\n  - |'],
    ['a new, empty number', '1. One\n2. |', '1. One\n   1. |'],
    ['a task', '- [ ] One\n- [ ] Two|', '- [ ] One\n  - [ ] Two|'],
    ['numbers', '1. One\n2. Two|\n3. Three', '1. One\n   1. Two|\n2. Three'],
    ['next to what is there', '1. One\n   - a\n2. Two|\n3. Three', '1. One\n   - a\n   - Two|\n2. Three'],
    ['what is under it', '- One\n- Two|\n  - a\n\n  More\n- Three', '- One\n  - Two|\n    - a\n\n    More\n- Three'],
    ['the indent that is used', '- One\n    - a\n- Two|', '- One\n    - a\n    - Two|'],
    ['tabs', '- One\n\t- a\n\t- b|', '- One\n\t- a\n      - b|'],
    ['a selection', '- One\n- T|wo\n- Thr|ee\n- Four', '- One\n  - T|wo\n  - Thr|ee\n- Four'],
    ['not the line after a selection', '- One\n|- Two\n|- Three', '- One\n  |- Two\n|- Three'],
    ['all of it, which stays', '|- One\n- Two|', '|- One\n- Two|'],
    ['the first one, which stays', '- One|\n- Two', '- One|\n- Two'],
    ['in a quote', '> - One\n> - Two|', '> - One\n>   - Two|'],
    ['every number a one', '1. One\n1. Two|\n1. Three\n1. Four', '1. One\n   1. Two|\n1. Three\n1. Four'],
    ['ten that becomes nine', '9. One\n10. Two|\n11. Three\n    - a', '9. One\n   1. Two|\n10. Three\n    - a'],
    ['numbers under dots', '- One\n1. Two|', '- One\n  1. Two|'],
  ])('deeper: %s', (_, given, wanted) => expect(press(given, 1)).toBe(wanted));

  it.each([
    ['an item', '- One\n  - Two|', '- One\n- Two|'],
    ['an empty item', '- One\n  - |', '- One\n- |'],
    ['numbers', '1. One\n   1. Two|\n2. Three', '1. One\n2. Two|\n3. Three'],
    ['a dot becomes a number', '1. One\n   - Two|\n     - a\n2. Three', '1. One\n2. Two|\n   - a\n3. Three'],
    ['the ones after it are under it', '1. One\n   1. a|\n   2. b', '1. One\n2. a|\n   1. b'],
    ['one level at a time', '- One\n  - Two\n    - Three|', '- One\n  - Two\n  - Three|'],
    ['at the start, which stays', '- One\n- Two|', '- One\n- Two|'],
    ['in a quote', '> - One\n>   - Two|', '> - One\n> - Two|'],
  ])('back: %s', (_, given, wanted) => expect(press(given, -1)).toBe(wanted));

  it('is not for other text', () => {
    expect(press('Words|', 1)).toBeNull();
    expect(press('- One\n\nWords|', 1)).toBeNull();
    expect(press('- One\n- Two\n\n  ```\n  code|\n  ```', 1)).toBeNull();
  });
});
