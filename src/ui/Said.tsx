// What a person or an AI tool wrote, with its Markdown as it is meant to be read.

import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Pictures from elsewhere are not loaded: that would tell where it is read. `html`: show the HTML
 *  in it as it is written, instead of leaving it out. */
export const Said = memo(function Said({ text, html = false, className = '' }: { text: string; html?: boolean; className?: string }) {
  return (
    <div className={`said ${className}`}>
      <Markdown remarkPlugins={[remarkGfm]} skipHtml={!html} components={{
        // A file of the site is no address to open.
        a: ({ href, children }) => (/^(https?|mailto):/i.test(href ?? '') ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span title={href}>{children}</span>),
        img: ({ src, alt }) => <a href={String(src ?? '')} target="_blank" rel="noreferrer">{alt || 'Picture'}</a>,
        // A wide one scrolls in its own box.
        table: ({ children }) => <div className="said-table"><table>{children}</table></div>,
      }}>{text}</Markdown>
    </div>
  );
});
