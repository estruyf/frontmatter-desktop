import { parse, type ParseError } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';
import { addTo, readJsonc, setAt, setTextAt, swapWithNext, textAt } from '../src/core/jsonc';

const T = `{
  "list": [
    { "a": 1, "b": ["x"] }, // one
    { "a": 2 }, // two
  ],
  "o": {}, /* empty */
  "strict": [
    {
      "k": "v" // last
    }
  ]
}
`;
const change = (after: string) => {
  const [a, b] = [T.split('\n'), after.split('\n')];
  return [a.filter((l) => !b.includes(l)), b.filter((l) => !a.includes(l))];
};

describe('JSON with comments', () => {
  it('is read with comments and trailing commas, and nothing looser', () => {
    expect(readJsonc('{ "a": [1, 2,], /* x */ } // y')).toEqual({ a: [1, 2] });
    expect(readJsonc("{ a: 'x' }")).toBeUndefined();
    expect(readJsonc('')).toBeUndefined();
  });
  it('shows and takes a value as it is written, with its comments', () => {
    expect(textAt(T, ['list'])).toBe('[\n  { "a": 1, "b": ["x"] }, // one\n  { "a": 2 }, // two\n]');
    expect(setTextAt(T, ['list'], textAt(T, ['list'])!)).toBe(T);
    const next = setTextAt(T, ['list'], '// before\n[\n  { "a": 1 }, // uno\n] // after');
    expect(next).toContain('  "list": [\n    { "a": 1 }, // uno\n  ],\n  "o"');
    const added = setTextAt(T, ['new'], '{\n  // why\n  "x": 1,\n}');
    expect(added).toContain('  "new": {\n    // why\n    "x": 1,\n  }\n}');
    expect(readJsonc(added)).toMatchObject({ new: { x: 1 } });
  });
});

describe('changing JSON with comments', () => {
  it('adds a line of its own, in the style of the one above', () => {
    expect(change(addTo(T, ['list'], { a: 3 }))).toEqual([[], ['    { "a": 3 },']]);
    expect(addTo(T, ['list'], { a: 3 })).toContain('// two\n    { "a": 3 },\n  ],');
    expect(change(setAt(T, ['new'], true))).toEqual([['  ]'], ['  "new": true']]);
    expect(change(setAt(T, ['strict', 0, 'n', 'm'], 1))).toEqual([['      "k": "v" // last'], ['      "k": "v", // last', '      "n": {', '        "m": 1', '      }']]);
    expect(change(addTo(T, ['o', 'x'], 'y'))[1]).toEqual(['  "o": {', '    "x": [', '      "y"', '    ]', '  }, /* empty */']);
  });
  it('keeps short things on their line', () => {
    expect(change(addTo(T, ['list', 0, 'b'], 'y{,'))).toEqual([['    { "a": 1, "b": ["x"] }, // one'], ['    { "a": 1, "b": ["x", "y{,"] }, // one']]);
    expect(change(setAt(T, ['list', 1, 'c'], { d: [1, {}] }))[1]).toEqual(['    { "a": 2, "c": { "d": [1, {}] } }, // two']);
    expect(change(setAt(T, ['list', 1, 'c'], 'long '.repeat(40)))[1].length).toBeGreaterThan(2);
  });
  it('removes only its own line', () => {
    expect(change(setAt(T, ['list', 1], undefined))).toEqual([['    { "a": 2 }, // two'], []]);
    expect(change(setAt(T, ['list', 0, 'a'], undefined))[1]).toEqual(['    { "b": ["x"] }, // one']);
    expect(change(setAt(T, ['list', 0, 'b'], undefined))[1]).toEqual(['    { "a": 1 }, // one']);
    expect(change(setAt(T, ['list', 0, 'b', 0], undefined))[1]).toEqual(['    { "a": 1, "b": [] }, // one']);
    expect(change(setAt(T, ['strict'], undefined))[1]).toEqual(['  "o": {} /* empty */']);
    expect(change(setAt(T, ['strict', 0], undefined))[1]).toEqual(['  "strict": []']);
  });

  it('always means the same as changing the values', () => {
    // A fixed series of "random" numbers, so that a failure can be repeated.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const samples = [
      T, T.replace(/\n/g, '\r\n'), T.replace(/ {2}/g, '\t'), '{}', '{ "a": [1, 2,], }', '{"a":{"b":[{"c":1},{"d":[]}]},"e":"f"}',
      '{\n  // only a comment\n}\n', '{\n  "a": [ // here\n    1, 2,\n    3 ],\n  "b": /* x */ { "c": 1 /* , */ , "d": 2 },\n\n  "e": [\n    // nothing\n  ]\n}',
      '[{ "a": "// no, \\" comment" }, /* one */ { "b": 1 }\n, 3]'.replace(/^/, '{ "x": ').concat(' }'),
    ];
    type Any = Record<string | number, unknown>;
    const values: unknown[] = [1, 'a, "b": {', true, null, [], {}, ['p', 'q'], { r: 's' }, { t: [{ u: 1 }], v: { w: 'x'.repeat(170) } }];
    const strict = (s: string) => { try { JSON.parse(s); return true; } catch { return false; } };
    for (let run = 0; run < 3000; run++) {
      let text = samples[run % samples.length];
      for (let step = 0; step < 8; step++) {
        const model = parse(text, [], { allowTrailingComma: true }) as Any;
        // Walk to a random place.
        const path: Array<string | number> = [];
        let at = model;
        while (Object.keys(at).length > 0 && random(4) > 0) {
          const keys = Object.keys(at);
          const key = Array.isArray(at) ? random(keys.length) : keys[random(keys.length)];
          if (!at[key] || typeof at[key] !== 'object') {
            break;
          }
          path.push(key);
          at = at[key] as Any;
        }
        const value = values[random(values.length)];
        const keys = Object.keys(at);
        const key = keys.length > 0 ? (Array.isArray(at) ? random(keys.length) : keys[random(keys.length)]) : null;
        let next = text;
        const kind = random(4);
        if (kind === 0 && Array.isArray(at)) {
          next = addTo(text, path, value);
          at.push(value);
        } else if (kind === 1 && key !== null) {
          next = setAt(text, [...path, key], undefined);
          if (Array.isArray(at)) at.splice(key as number, 1); else delete at[key];
        } else if (kind === 2 && key !== null) {
          next = setAt(text, [...path, key], value);
          at[key] = value;
        } else if (kind === 3 && Array.isArray(at) && at.length > 1) {
          next = swapWithNext(text, path, 0);
          at.unshift(...at.splice(1, 1));
        } else if (!Array.isArray(at)) {
          next = setAt(text, [...path, `n${step}`, 'deep'], value);
          at[`n${step}`] = { deep: value };
        }
        const errors: ParseError[] = [];
        const where = `${text}\n=> ${JSON.stringify([kind, path, key, value])}\n${next}`;
        expect(parse(next, errors, { allowTrailingComma: true }), where).toEqual(model);
        expect(errors, where).toEqual([]);
        expect(!strict(text) || strict(next), `no longer plain JSON\n${where}`).toBe(true);
        text = next;
      }
    }
  });
});
