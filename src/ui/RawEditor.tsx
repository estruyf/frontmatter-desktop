// The whole file of a page, with its front matter, for who wants to change that by hand. What is
// typed is the same page as in the other views: the details next to it follow.

import { defaultKeymap } from '@codemirror/commands';
import { insertNewlineContinueMarkup, markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting } from '@codemirror/language';
import { EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, lineNumbers, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { type ReactNode, useEffect, useRef } from 'react';
import { frontMatterHead, type whatIsWrong } from '../core/frontmatter';
import { found } from './found';
import { highlight } from './MarkdownEditor';
import { replaceText } from './pageHistory';

/** Without this, the last line of the front matter is a heading to Markdown. */
const frontMatter = {
  defineNodes: [{ name: 'FrontMatter', block: true }],
  parseBlock: [{
    name: 'FrontMatter',
    before: 'HorizontalRule',
    parse(cx: { lineStart: number; nextLine(): boolean; addElement(e: unknown): void; elt(type: string, from: number, to: number): unknown; prevLineEnd(): number }, line: { text: string }) {
      const fence = cx.lineStart === 0 ? /^(---|\+\+\+)[ \t]*$/.exec(line.text)?.[1] : undefined;
      if (!fence) {
        return false;
      }
      while (cx.nextLine()) {
        if (line.text.trimEnd() === fence) {
          cx.nextLine();
          break;
        }
      }
      cx.addElement(cx.elt('FrontMatter', 0, cx.prevLineEnd()));
      return true;
    },
  }],
};

const line = Decoration.line({ class: 'cm-front', attributes: { spellcheck: 'false' } });
const [name, comment] = [Decoration.mark({ class: 'cm-front-name' }), Decoration.mark({ class: 'cm-front-comment' })];
function coloursOf({ state }: EditorView): DecorationSet {
  const head = frontMatterHead(state.doc.toString()).trimEnd().length;
  const all: Array<Range<Decoration>> = [];
  for (let at = 0; at < head;) {
    const { from, to, text } = state.doc.lineAt(at);
    all.push(line.range(from));
    const key = /^([\s-]*)([^\s#"'][^:#=]*?)\s*[:=](?=\s|$)/.exec(text);
    const note = /^\s*#.*$/.exec(text);
    if (note || /^(---|\+\+\+)/.test(text)) {
      all.push(comment.range(from, to));
    } else if (key) {
      all.push(name.range(from + key[1].length, from + key[1].length + key[2].length));
    }
    at = to + 1;
  }
  return Decoration.set(all, true);
}
const colours = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) {
    this.decorations = coloursOf(view);
  }
  update(u: ViewUpdate) {
    if (u.docChanged) {
      this.decorations = coloursOf(u.view);
    }
  }
}, { decorations: (p) => p.decorations });

interface Props {
  /** The buttons above it. */
  tools: ReactNode;
  value: string;
  broken: ReturnType<typeof whatIsWrong>;
  readOnly: boolean;
  nonce: string;
  onChange: (value: string) => void;
}

export function RawEditor({ tools, value, broken, readOnly, nonce, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  /** What was typed and did not come back as `value` yet. */
  const sent = useRef<string[]>([]);
  /** A change from outside is put in, which is not typing. */
  const taking = useRef(false);
  const initial = useRef({ value, readOnly, nonce });
  useEffect(() => {
    const { value: doc, ...first } = initial.current;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        extensions: [
          EditorView.cspNonce.of(first.nonce),
          lineNumbers(), drawSelection(), found, colours,
          markdown({ base: markdownLanguage, addKeymap: false, extensions: frontMatter as never }), syntaxHighlighting(highlight),
          keymap.of([{ key: 'Enter', run: insertNewlineContinueMarkup }, ...defaultKeymap]),
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          EditorState.readOnly.of(first.readOnly),
          EditorView.contentAttributes.of({ 'aria-label': 'Whole file', spellcheck: 'true' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !taking.current) {
              const text = u.state.doc.toString();
              sent.current.push(text);
              latest.current(text);
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);
  // Changed from outside, such as in a field. What was typed since is not taken away again.
  useEffect(() => {
    const at = sent.current.lastIndexOf(value);
    if (at >= 0) {
      sent.current = sent.current.slice(at + 1);
      return;
    }
    sent.current = [];
    taking.current = true;
    replaceText(view.current!, value, false);
    taking.current = false;
  }, [value]);
  const goTo = () => {
    const editor = view.current!;
    const at = Math.min(broken!.offset, editor.state.doc.length);
    editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    editor.focus();
  };
  return (
    <>
      <div className="markdown-head"><div className="toolbar" role="toolbar" aria-label="File">{tools}</div></div>
      <div className="writing raw"><div ref={host} className="markdown" /></div>
      <div className="writing-foot" role="status">
        {broken ? <span className="hint bad">Not saved. Line {broken.line}: {broken.text}. <button type="button" className="link" onClick={goTo}>Go there</button></span> : <span className="hint">The whole file, as it is saved. The front matter is at the top.</span>}
      </div>
    </>
  );
}
