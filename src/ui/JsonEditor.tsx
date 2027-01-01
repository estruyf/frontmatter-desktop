// The settings file as it is, for who knows it. The same text the forms change, so what is
// typed here is in the forms and the other way around.

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import { placeOf, whatIsBroken } from '../core/settings';

/** Only for the colours, so it needs to know no more than what a word is. */
export const json = StreamLanguage.define<{ comment: boolean }>({
  name: 'json',
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment || stream.match('/*')) {
      state.comment = !stream.match(/^.*?\*\//);
      if (state.comment) {
        stream.skipToEnd();
      }
      return 'comment';
    }
    if (stream.match(/^\/\/.*/)) {
      return 'comment';
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) {
      return stream.match(/^\s*:/, false) ? 'propertyName' : 'string';
    }
    if (stream.match(/^-?\d[\d.eE+-]*/)) {
      return 'number';
    }
    if (stream.match(/^(?:true|false|null)\b/)) {
      return 'atom';
    }
    stream.next();
    return null;
  },
  languageData: { closeBrackets: { brackets: ['{', '[', '"'] } },
});
const colours = HighlightStyle.define([
  { tag: t.propertyName, color: 'var(--accent)' },
  { tag: t.string, color: 'var(--ink)' },
  { tag: [t.number, t.atom], color: 'var(--code)' },
  { tag: t.comment, color: 'var(--muted)', fontStyle: 'italic' },
]);

interface Props {
  path: string;
  value: string;
  readOnly: boolean;
  nonce: string;
  /** The setting to begin at. */
  at?: string;
  onChange: (value: string) => void;
}

/** Give it a new key for another file. */
export function JsonEditor({ path, value, readOnly, nonce, at, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  const initial = useRef({ value, readOnly, nonce, at, path });
  useEffect(() => {
    const { value: doc, at: key, ...first } = initial.current;
    const start = (key && placeOf(doc, key)) || 0;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        selection: { anchor: start },
        extensions: [
          EditorView.cspNonce.of(first.nonce),
          lineNumbers(), history(), drawSelection(), bracketMatching(), highlightActiveLine(),
          json, syntaxHighlighting(colours),
          EditorView.lineWrapping,
          EditorState.tabSize.of(2),
          EditorState.readOnly.of(first.readOnly),
          EditorView.contentAttributes.of({ 'aria-label': `JSON of ${first.path}`, spellcheck: 'false' }),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((u) => u.docChanged && latest.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = editor;
    if (start > 0) {
      editor.dispatch({ effects: EditorView.scrollIntoView(start, { y: 'start', yMargin: 12 }) });
    }
    return () => editor.destroy();
  }, []);
  // Changed from outside, such as by “Discard”.
  useEffect(() => {
    const editor = view.current!;
    if (editor.state.doc.toString() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
    }
  }, [value]);

  const broken = whatIsBroken(value);
  const goTo = () => {
    const editor = view.current!;
    editor.dispatch({ selection: { anchor: broken!.offset }, effects: EditorView.scrollIntoView(broken!.offset, { y: 'center' }) });
    editor.focus();
  };
  return (
    <div className="json-file">
      <p className={broken ? 'hint bad' : 'hint'} role="status">
        {broken ? <>Line {broken.line}: {broken.text}. <button type="button" className="link" onClick={goTo}>Go there</button></> : 'No mistakes in this file.'}
      </p>
      <div ref={host} />
    </div>
  );
}
