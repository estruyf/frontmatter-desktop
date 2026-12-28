import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { Bold, Code, Heading1, Heading2, Heading3, Heading4, Image, Italic, Link, List, Maximize2, Minimize2, Puzzle, Quote, Type } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { Site } from '../core/types';
import { type Picked, useImages } from './images';
import { LinkDialog } from './LinkDialog';
import { centre, typewriter } from './typewriter';
import { writingStats } from './writing';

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
  const last = doc.lineAt(to > from ? to - 1 : to);
  for (let n = doc.lineAt(from).number; n <= last.number; n++) {
    const { from, text } = doc.line(n);
    const marker = prefix.startsWith('#') ? text.match(/^#{1,6}(?:[ \t]+|$)/)?.[0] : undefined;
    lines.push({ from, marker, matches: marker ? marker.trimEnd() === prefix.trimEnd() : text.startsWith(prefix) });
  }
  const remove = lines.every((l) => l.matches);
  const changes = view.state.changes(lines.map(({ from, marker }) => ({
    from, to: from + (marker?.length ?? (remove ? prefix.length : 0)), insert: remove ? '' : prefix,
  })));
  view.dispatch({ changes, selection: view.state.selection.map(changes, 1) });
  view.focus();
}

const formatting = (link: (v: EditorView) => void) => [
  ...[Heading1, Heading2, Heading3, Heading4].map((Icon, index) => ({
    label: `Heading ${index + 1}`, Icon, key: `Mod-Alt-${index + 1}`,
    run: (v: EditorView) => prefixLines(v, '#'.repeat(index + 1) + ' '),
  })),
  { label: 'Bold', Icon: Bold, key: 'Mod-b', run: (v: EditorView) => wrap(v, '**') },
  { label: 'Italic', Icon: Italic, key: 'Mod-i', run: (v: EditorView) => wrap(v, '_') },
  { label: 'Link', Icon: Link, key: 'Mod-k', run: link },
  { label: 'List', Icon: List, key: 'Mod-Shift-8', run: (v: EditorView) => prefixLines(v, '- ') },
  { label: 'Quote', Icon: Quote, key: 'Mod-Shift-.', run: (v: EditorView) => prefixLines(v, '> ') },
  { label: 'Code', Icon: Code, key: 'Mod-e', run: (v: EditorView) => wrap(v, '`') },
];

function insert(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true });
  view.focus();
}

interface Props {
  site: Site;
  path: string;
  preview: boolean;
  /** Absent when the preview is next to the text already. */
  onPreview?: (preview: boolean) => void;
  focus: boolean;
  onFocus: () => void;
  /** Keep the line that is written in the middle. Only in the focus view. */
  typing: boolean;
  onTyping: (typing: boolean) => void;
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

/** Give the component a new key to replace the text from outside. */
export function MarkdownEditor({ site, path, preview, onPreview, focus, onFocus, typing, onTyping, value, readOnly, nonce, onChange, onError, onMedia, onSnippet }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const images = useImages();
  const [link, setLink] = useState<string | null>(null);
  const tools = useMemo(() => formatting((v) => {
    const { from, to } = v.state.selection.main;
    setLink(v.state.sliceDoc(from, to));
  }), []);
  const text = useDeferredValue(value);
  const { headings, words, minutes } = useMemo(() => writingStats(text), [text]);
  // The view outlives renders, so its handlers read the latest props from here.
  const latest = useRef({ onChange, onError, onMedia, images });
  useEffect(() => {
    latest.current = { onChange, onError, onMedia, images };
  });
  const initial = useRef({ value, nonce, readOnly });
  const typingMode = useRef(new Compartment());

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
            ...tools.map(({ key, run }) => ({
              key,
              run(v: EditorView) {
                if (v.state.readOnly) return false;
                run(v);
                return true;
              },
            })),
            ...markdownKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          markdown({ base: markdownLanguage }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          typingMode.current.of([]),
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
  }, [tools]);

  const middle = focus && typing;
  useEffect(() => {
    const editor = view.current;
    if (!editor || !middle) {
      return;
    }
    const mode = typingMode.current;
    editor.dispatch({ effects: mode.reconfigure(typewriter) });
    editor.focus();
    // Only now there is room above and below the text.
    const frame = requestAnimationFrame(() => editor.dispatch({ effects: centre(editor) }));
    return () => {
      cancelAnimationFrame(frame);
      if (view.current === editor) {
        editor.dispatch({ effects: mode.reconfigure([]) });
      }
    };
  }, [middle, tools]);

  const jump = (index: number) => {
    const editor = view.current;
    const heading = headings[index];
    if (!editor || !heading) return;
    if (preview) {
      host.current?.nextElementSibling?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({ block: 'center' });
    } else {
      editor.dispatch({ selection: { anchor: heading.from }, effects: EditorView.scrollIntoView(heading.from, { y: 'center' }) });
      editor.focus();
    }
  };

  const switchView = (preview: boolean) => {
    onPreview?.(preview);
    // A shorter view can leave the viewport in the fields below the editor.
    requestAnimationFrame(() => {
      const sheet = host.current?.closest('.sheet');
      if (!sheet) return;
      const { top, bottom } = sheet.getBoundingClientRect();
      if (top < 0 && bottom < window.innerHeight) sheet.scrollIntoView({ block: 'end' });
    });
  };
  const tool = (label: string, Icon: typeof Bold, run: (v: EditorView) => void, key?: string) => (
    <button key={label} className="ghost" aria-label={label} title={key ? `${label} (${key.replace('Mod', 'Ctrl/Cmd').replaceAll('-', '+')})` : label} disabled={readOnly} onClick={() => view.current && run(view.current)}><Icon size={17} /></button>
  );
  return (
    <>
      <div className="markdown-head">
        <div className="tabs" role="group" aria-label="View">
          {onPreview && <button aria-pressed={!preview} onClick={() => switchView(false)}>Write</button>}
          {onPreview && <button aria-pressed={preview} onClick={() => switchView(true)}>Preview</button>}
          <span className="grow" />
          <span className="hint">{words} {words === 1 ? 'word' : 'words'} · {minutes} min read</span>
          {headings.length > 0 && (
            <select aria-label="Outline" value="" onChange={(e) => jump(Number(e.target.value))}>
              <option value="" disabled>Outline</option>
              {headings.map((h, i) => <option key={h.from} value={i}>{'— '.repeat(h.level - 1)}{h.title}</option>)}
            </select>
          )}
          {focus && !preview && <button className="ghost focus-toggle" aria-label="Typewriter mode" title="Typewriter mode: the line you write stays in the middle, and the rest fades" aria-pressed={typing} onClick={() => onTyping(!typing)}><Type size={16} /></button>}
          <button className="ghost focus-toggle" aria-label="Focus mode" title={focus ? 'Exit focus mode' : 'Focus mode'} aria-pressed={focus} onClick={onFocus}>
            {focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
        <div hidden={preview} className="toolbar" role="toolbar" aria-label="Formatting">
          {tools.map(({ label, Icon, run, key }) => tool(label, Icon, run, key))}
          {tool('Insert image', Image, (v) => images.choose((picked) => onMedia(picked, (text) => insert(v, text)), true))}
          {onSnippet && tool('Insert snippet', Puzzle, (v) => onSnippet(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to), (text) => insert(v, text)))}
        </div>
      </div>
      <div hidden={preview} ref={host} className="markdown" />
      {link !== null && <LinkDialog site={site} path={path} selection={link} headings={headings} onClose={(markdown) => {
        setLink(null);
        requestAnimationFrame(() => {
          if (!view.current) return;
          if (markdown) insert(view.current, markdown);
          else view.current.focus();
        });
      }} />}
    </>
  );
}
