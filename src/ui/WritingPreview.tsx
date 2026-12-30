// The text as it will read, without running the site.

import { EditorView } from '@codemirror/view';
import { type RefObject, useDeferredValue, useEffect, useMemo, useRef } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Clicked } from '../core/locate';
import type { Images } from './images';

interface Node {
  type: string;
  tagName?: string;
  position?: { start: { line: number } };
  properties?: Record<string, unknown>;
  children?: Node[];
}

/** Say of each block on which line of the text it starts. */
const markLines = () => (tree: unknown) => {
  const visit = (node: Node) =>
    node.children?.forEach((child) => {
      if (child.type === 'element' && child.position) {
        child.properties = { ...child.properties, dataLine: child.position.start.line };
        if (/^(ul|ol|li|blockquote|table|thead|tbody)$/.test(child.tagName ?? '')) {
          visit(child);
        }
      }
    });
  visit(tree as Node);
};

/** The line at the top of the text that can be seen, with how far into it that is. */
function topLine(view: EditorView, top: number): number {
  const y = top - view.documentTop;
  if (y <= 0) {
    return 0;
  }
  const block = view.lineBlockAtHeight(y);
  return view.state.doc.lineAt(block.from).number + Math.min(1, Math.max(0, (y - block.top) / (block.height || 1)));
}

/** What was clicked, with the line of the text it is on. Null when the click is for something else. */
function clickedIn(e: MouseEvent): { clicked: Clicked; line: number } | null {
  const target = e.target as Element;
  // The innermost one that says its line; a list says it for each item.
  const block = target.closest<HTMLElement>('[data-line]');
  if (!block || target.closest('a, input') || !getSelection()?.isCollapsed) {
    return null;
  }
  const line = Number(block.dataset.line);
  if (target instanceof HTMLImageElement) {
    return { clicked: { text: '', offset: 0, src: target.getAttribute('data-from') ?? '', alt: target.alt }, line };
  }
  const caret = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  const range = document.createRange();
  range.selectNodeContents(block);
  if (caret && block.contains(caret.startContainer)) {
    range.setEnd(caret.startContainer, caret.startOffset);
  } else {
    range.collapse(true);
  }
  return { clicked: { text: block.textContent ?? '', offset: range.toString().length }, line };
}

/** `beside`: the element with the editor next to it, to scroll along with the text there. */
export function WritingPreview({ text: now, mdx, images, beside, onPick }: { text: string; mdx: boolean; images: Pick<Images, 'urlFor'>; beside?: RefObject<HTMLElement | null>; /** Go to what was clicked. */ onPick?: (clicked: Clicked, line: number) => void }) {
  const article = useRef<HTMLElement>(null);
  // A long page takes a moment to draw, and typing goes first.
  const text = useDeferredValue(now);
  const latest = useRef(images);
  useEffect(() => {
    latest.current = images;
  });

  useEffect(() => {
    const around = beside?.current;
    if (!around) {
      return;
    }
    let frame = 0;
    const follow = () => {
      frame = 0;
      const [scroller, dom, head] = [article.current, around.querySelector<HTMLElement>('.cm-editor'), around.querySelector('.markdown-head')];
      const view = dom && EditorView.findFromDOM(dom);
      if (!scroller?.checkVisibility() || !view || !head) {
        return;
      }
      const page = document.documentElement;
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= page.scrollHeight - 2) {
        scroller.scrollTop = scroller.scrollHeight;
        return;
      }
      const line = topLine(view, head.getBoundingClientRect().bottom);
      const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
      let [fromLine, fromTop, toLine, toTop] = [0, 0, view.state.doc.lines + 1, scroller.scrollHeight];
      for (const block of scroller.querySelectorAll<HTMLElement>('[data-line]')) {
        const [at, top] = [Number(block.dataset.line), block.getBoundingClientRect().top - base];
        if (at > line) {
          [toLine, toTop] = [at, top];
          break;
        }
        [fromLine, fromTop] = [at, top];
      }
      scroller.scrollTop = line === 0 ? 0 : fromTop + ((toTop - fromTop) * (line - fromLine)) / Math.max(1, toLine - fromLine) - 12;
    };
    const soon = () => (frame ||= requestAnimationFrame(follow));
    soon();
    window.addEventListener('scroll', soon, { passive: true });
    return () => {
      window.removeEventListener('scroll', soon);
      cancelAnimationFrame(frame);
    };
  }, [beside, text]);

  const drawn = useMemo(
    () => (
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[markLines]}
        components={{
          img: ({ src, alt }) => <img src={latest.current.urlFor(String(src ?? '')) ?? undefined} alt={alt} data-from={src} />,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        }}
      >
        {text}
      </Markdown>
    ),
    [text],
  );
  return (
    <article
      ref={article}
      className={onPick ? 'preview can-pick' : 'preview'}
      aria-label="Preview"
      title={onPick && 'Click to go to that place in the text'}
      tabIndex={beside ? 0 : undefined}
      onClick={onPick && ((e) => {
        const at = clickedIn(e.nativeEvent);
        if (at) {
          onPick(at.clicked, at.line);
        }
      })}
    >
      {text.trim() || !beside ? drawn : <p className="hint">What you write shows here.</p>}
      {mdx && <p className="hint">Components in this file only show on the site itself.</p>}
    </article>
  );
}
