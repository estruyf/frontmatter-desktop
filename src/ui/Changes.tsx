import { type ReactNode, useMemo } from 'react';
import { compareTexts, type DiffLine } from '../core/diff';

const NAME = { '-': 'Removed', '+': 'Added', ' ': '' };

/** Two versions of a text: what went, what came, and a little of what is around it. */
export function Changes({ before, after, talk }: { before: string; after: string; talk?: (line: DiffLine) => ReactNode }) {
  const blocks = useMemo(() => compareTexts(before, after), [before, after]);
  if (blocks.length === 0) {
    return <p className="hint">There is no difference in the text.</p>;
  }
  return (
    <div className="compare" role="group" aria-label="Changes" tabIndex={0}>
      {blocks.map((block, i) =>
        typeof block === 'number' ? (
          <p key={i} className="compare-gap">{block} {block === 1 ? 'line' : 'lines'} the same</p>
        ) : (
          block.map((line, n) => (
            <div key={`${i}-${n}`} className={`compare-line${talk ? ' talks' : ''} ${line.sign === '-' ? 'gone' : line.sign === '+' ? 'came' : ''}`}>
              <span aria-label={NAME[line.sign] || undefined} role={line.sign === ' ' ? undefined : 'img'}>{line.sign === '-' ? '−' : line.sign}</span>
              <span>{line.parts.map((p, k) => (p.hot ? <mark key={k}>{p.text}</mark> : p.text))}</span>
              {talk?.(line)}
            </div>
          ))
        ),
      )}
    </div>
  );
}
