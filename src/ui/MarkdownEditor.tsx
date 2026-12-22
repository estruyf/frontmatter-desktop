import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { Bold, Code, Heading2, Image, Italic, Link, List, Puzzle, Quote } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { type Picked, useImages } from './images';

const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: '700', color: 'var(--ink)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, color: 'var(--code)' },
  { tag: [t.processingInstruction, t.meta, t.quote, t.comment], color: 'var(--muted)' },
]);

/** Put marks around the selection, or take them away when they are already there. */
function wrap(view: EditorView, before: string, after = before) {
  view.dispatch(
    view.state.changeByRange((r) => {
      const { doc } = view.state;
      if (doc.sliceString(r.from - before.length, r.from) === before && doc.sliceString(r.to, r.to + after.length) === after) {
        return {
          changes: [{ from: r.from - before.length, to: r.from }, { from: r.to, to: r.to + after.length }],
          range: EditorSelection.range(r.from - before.length, r.to - before.length),
        };
      }
      return { changes: [{ from: r.from, insert: before }, { from: r.to, insert: after }], range: EditorSelection.range(r.from + before.length, r.to + before.length) };
    }),
  );
  view.focus();
}

function prefixLines(view: EditorView, prefix: string) {
  const { from, to } = view.state.selection.main;
  const { doc } = view.state;
  const lines = [];
  for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
    lines.push(doc.line(n));
  }
  const remove = lines.every((l) => l.text.startsWith(prefix));
  view.dispatch({ changes: lines.map((l) => (remove ? { from: l.from, to: l.from + prefix.length } : { from: l.from, insert: prefix })) });
  view.focus();
}

function insert(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true });
  view.focus();
}

interface Props {
  value: string;
  readOnly: boolean;
  nonce: string;
  onChange: (value: string) => void;
  onError: (message: string) => void;
  /** Put an image or video in the text, in the way the site wants it. */
  onMedia: (picked: Picked, insert: (text: string) => void) => void;
  /** Absent when the site has no snippets. */
  onSnippet?: (selection: string, insert: (text: string) => void) => void;
}

/** `value` is the starting text; give the component a new key to replace it. */
export function MarkdownEditor({ value, readOnly, nonce, onChange, onError, onMedia, onSnippet }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const images = useImages();
  // The view outlives renders, so its handlers read the latest props from here.
  const latest = useRef({ onChange, onError, onMedia, images });
  useEffect(() => {
    latest.current = { onChange, onError, onMedia, images };
  });
  const initial = useRef({ value, nonce, readOnly });

  useEffect(() => {
    const addImages = (target: EditorView, list: FileList | undefined | null) => {
      const files = [...(list ?? [])].filter((f) => /^(image|video)\//.test(f.type));
      if (files.length === 0 || initial.current.readOnly) {
        return false;
      }
      void (async () => {
        for (const file of files) {
          try {
            latest.current.onMedia(await latest.current.images.add(file), (text) => insert(target, text));
          } catch (e) {
            latest.current.onError((e as Error).message);
          }
        }
      })();
      return true;
    };
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current.value,
        extensions: [
          EditorView.cspNonce.of(initial.current.nonce),
          history(),
          keymap.of([
            { key: 'Mod-b', run: (v) => (wrap(v, '**'), true) },
            { key: 'Mod-i', run: (v) => (wrap(v, '_'), true) },
            ...markdownKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          EditorState.readOnly.of(initial.current.readOnly),
          EditorView.contentAttributes.of({ 'aria-label': 'Text', spellcheck: 'true', autocapitalize: 'on' }),
          placeholder('Write in Markdown. Paste or drop images straight into the text.'),
          EditorView.updateListener.of((u) => u.docChanged && latest.current.onChange(u.state.doc.toString())),
          EditorView.domEventHandlers({
            paste: (e, v) => addImages(v, e.clipboardData?.files),
            drop: (e, v) => {
              const at = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (at !== null && e.dataTransfer?.files.length) {
                v.dispatch({ selection: { anchor: at } });
              }
              const used = addImages(v, e.dataTransfer?.files);
              if (used) {
                e.preventDefault();
              }
              return used;
            },
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  const tool = (label: string, Icon: typeof Bold, run: (v: EditorView) => void) => (
    <button key={label} className="ghost" aria-label={label} title={label} disabled={readOnly} onClick={() => view.current && run(view.current)}><Icon size={17} /></button>
  );
  return (
    <>
      <div className="toolbar" role="toolbar" aria-label="Formatting">
        {tool('Heading', Heading2, (v) => prefixLines(v, '## '))}
        {tool('Bold', Bold, (v) => wrap(v, '**'))}
        {tool('Italic', Italic, (v) => wrap(v, '_'))}
        {tool('Link', Link, (v) => wrap(v, '[', '](https://)'))}
        {tool('List', List, (v) => prefixLines(v, '- '))}
        {tool('Quote', Quote, (v) => prefixLines(v, '> '))}
        {tool('Code', Code, (v) => wrap(v, '`'))}
        {tool('Insert image', Image, (v) => images.choose((picked) => onMedia(picked, (text) => insert(v, text)), true))}
        {onSnippet && tool('Insert snippet', Puzzle, (v) => onSnippet(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to), (text) => insert(v, text)))}
      </div>
      <div ref={host} className="markdown" />
    </>
  );
}
