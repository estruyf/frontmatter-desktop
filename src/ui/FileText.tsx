// The text of any file of the site, to read and to copy from. Nothing can be changed in it.

import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { defaultKeymap } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import { basename, extname } from '../core/paths';
import { json } from './JsonEditor';
import { colours as names } from './RawEditor';

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.tagName, t.propertyName, t.link], color: 'var(--accent)' },
  { tag: [t.string, t.number, t.atom, t.bool, t.null, t.monospace], color: 'var(--code)' },
  { tag: [t.comment, t.quote], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: t.heading, fontWeight: '700' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
]);

function languageOf(path: string): Extension {
  const ext = extname(path);
  if (['md', 'mdx', 'markdown'].includes(ext)) {
    return markdown({ base: markdownLanguage });
  }
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx'].includes(ext)) {
    return javascript({ typescript: /ts/.test(ext), jsx: ext.endsWith('x') });
  }
  if (['css', 'scss', 'less'].includes(ext)) {
    return css();
  }
  if (['html', 'htm', 'xml', 'svg', 'astro', 'vue', 'svelte', 'njk', 'liquid', 'hbs'].includes(ext)) {
    return html();
  }
  if (['json', 'jsonc', 'json5', 'webmanifest'].includes(ext)) {
    return json;
  }
  return ['yml', 'yaml', 'toml', 'ini'].includes(ext) || basename(path).startsWith('.env') ? names : [];
}

/** Give it a new key for another file. */
export function FileText({ path, text, nonce }: { path: string; text: string; nonce: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const initial = useRef({ path, text, nonce });
  useEffect(() => {
    const first = initial.current;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: first.text,
        extensions: [
          EditorView.cspNonce.of(first.nonce),
          lineNumbers(), drawSelection(), EditorView.lineWrapping,
          languageOf(first.path), syntaxHighlighting(colours),
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({ 'aria-label': `Text of ${first.path}`, 'aria-readonly': 'true', spellcheck: 'false' }),
          keymap.of(defaultKeymap),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);
  // The file is another one on disk now. Where someone was reading stays in view.
  useEffect(() => {
    const editor = view.current!;
    const next = editor.state.toText(text);
    if (!editor.state.doc.eq(next)) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next } });
    }
  }, [text]);
  return <div ref={host} className="file-text" />;
}
