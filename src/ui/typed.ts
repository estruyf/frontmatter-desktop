// What someone is typing is not always a value yet: “51.” on the way to 51.05, or an empty
// field on the way to another number.

import { useState } from 'react';

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** `read` makes the value from the text; NaN says that there is none yet. The text stays as it
 *  was typed until the field is left, or the value changes from somewhere else. */
export function useTyped<T>(value: T, show: (value: T) => string, read: (text: string) => T, onChange: (value: T) => void) {
  const [typed, setTyped] = useState<{ text: string; value: T } | null>(null);
  return {
    value: typed && same(typed.value, value) ? typed.text : show(value),
    change: (text: string) => {
      const next = read(text);
      const wait = typeof next === 'number' && Number.isNaN(next);
      setTyped({ text, value: wait ? value : next });
      if (!wait && !same(next, value)) {
        onChange(next);
      }
    },
    leave: () => setTyped(null),
  };
}
