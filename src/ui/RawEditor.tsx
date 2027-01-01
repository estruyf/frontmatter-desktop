// The front matter of a page as it is written in the file, in the place of its fields, for who
// wants to change that by hand. The text of the page has an editor of its own.

import { defaultKeymap } from '@codemirror/commands';
import { EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, lineNumbers, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { frontMatterInside, type whatIsWrong } from '../core/frontmatter';
import { found } from './found';
import { replaceText } from './pageHistory';

const [name, comment] = [Decoration.mark({ class: 'cm-front-name' }), Decoration.mark({ class: 'cm-front-comment' })];
function coloursOf({ state }: EditorView): DecorationSet {
  const all: Array<Range<Decoration>> = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const { from, to, text } = state.doc.line(n);
    const key = /^([\s-]*)([^\s#"'][^:#=]*?)\s*[:=](?=\s|$)/.exec(text);
    if (/^\s*#/.test(text)) {
      all.push(comment.range(from, to));
    } else if (key) {
      all.push(name.range(from + key[1].length, from + key[1].length + key[2].length));
    }
  }
  return Decoration.set(all, true);
}
/** The names in YAML and TOML. */
export const colours = ViewPlugin.fromClass(class {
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

/** A line with --- ends the front matter, and what is after it would become text of the page. So
 *  it is left out, such as when all of the front matter of another page is pasted. */
const noFences = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) {
    return tr;
  }
  const changes: Array<{ from: number; to: number }> = [];
  for (let n = 1; n <= tr.newDoc.lines; n++) {
    const { from, to, text } = tr.newDoc.line(n);
    if (/^(---|\+\+\+)[ \t]*$/.test(text)) {
      // While typing, the line itself stays, with the cursor on it.
      changes.push({ from, to: tr.isUserEvent('input.type') ? to : Math.min(to + 1, tr.newDoc.length) });
    }
  }
  return changes.length > 0 ? [tr, { changes, sequential: true }] : tr;
});

interface Props {
  /** The whole file. */
  text: string;
  broken: ReturnType<typeof whatIsWrong>;
  readOnly: boolean;
  nonce: string;
  /** With only the front matter, without the lines around it. */
  onChange: (value: string) => void;
}

export function RawEditor({ text, broken, readOnly, nonce, onChange }: Props) {
  const { text: value, fence, offset, there } = frontMatterInside(text);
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
          // As they are in the file, where the line with --- is the first one.
          lineNumbers({ formatNumber: (n) => String(n + 1) }), drawSelection(), found, colours, noFences,
          keymap.of(defaultKeymap),
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          EditorState.readOnly.of(first.readOnly),
          EditorView.contentAttributes.of({ 'aria-label': 'Raw front matter', spellcheck: 'false' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !taking.current) {
              const typed = u.state.doc.toString();
              sent.current.push(typed);
              latest.current(typed);
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);
  // Changed from outside, such as the title above the text. What was typed since is not taken away again.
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
    const at = Math.min(Math.max(broken!.offset - offset, 0), editor.state.doc.length);
    editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    editor.focus();
  };
  return (
    <div className="raw">
      <div className="raw-box">
        <div className="raw-fence" aria-hidden>{fence}</div>
        <div ref={host} />
        <div className="raw-fence" aria-hidden>{fence.slice(0, 3)}</div>
      </div>
      <div className="raw-foot" role="status">
        {broken && <span className="hint bad">Not saved. Line {broken.line}: {broken.text}. {there && <button type="button" className="link" onClick={goTo}>Go there</button>}</span>}
      </div>
    </div>
  );
}
