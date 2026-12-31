// A field for a text with formatting, kept as Markdown or as HTML. The first is the editor of the
// page in small. The second is typed in as it looks, and what it does not know stays as it is.

import { defaultKeymap } from '@codemirror/commands';
import { insertNewlineContinueMarkupCommand, markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { Bold, ChevronDown, Heading, Heading1, Heading2, Heading3, Italic, Link, List, ListOrdered, type LucideIcon, Quote, RemoveFormatting, Strikethrough, Type, Underline, Unlink } from 'lucide-react';
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatted as withoutMarks, isFormatted, linkAt } from './formatted';
import { insert, insertBlocks } from './formatting';
import { fromView, pasted, survives, toView } from './htmlText';
import { useImages } from './images';
import { LinkDialog } from './LinkDialog';
import { listLevels } from './lists';
import { formatting, highlight } from './MarkdownEditor';
import { FieldSiteContext } from './MoreFields';
import { NonceContext } from './nonce';
import { replaceText } from './pageHistory';
import { markdownFrom } from './pasteHtml';

interface Props {
  /** The element with its name. */
  labelledBy: string;
  value: string;
  disabled: boolean;
  /** As it is written in the file, instead of as it reads. */
  source: boolean;
  onChange: (value: string) => void;
}
interface Tool {
  label: string;
  Icon: LucideIcon;
  key?: string;
  on?: boolean;
  run: () => void;
}

function Tools({ disabled, headings, tools, children }: { disabled: boolean; headings: Tool[]; tools: Tool[]; children?: ReactNode }) {
  // The text keeps its selection, which is what the tool is for.
  const stay = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <details className="menu tool-menu" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && (e.currentTarget.open = false)}>
        <summary className="ghost" aria-label="Headings" title="Headings" onMouseDown={stay}><Heading size={16} aria-hidden /> <ChevronDown size={12} aria-hidden /></summary>
        <div>
          {headings.map(({ label, Icon, run }) => (
            <button key={label} type="button" disabled={disabled} onMouseDown={stay} onClick={(e) => {
              e.currentTarget.closest('details')!.open = false;
              run();
            }}><Icon size={16} aria-hidden /> {label}</button>
          ))}
        </div>
      </details>
      {tools.map(({ label, Icon, key, on, run }) => (
        <button key={label} type="button" className="ghost" aria-label={label} aria-pressed={on} title={key ? `${label} (${key.replace('Mod', 'Ctrl/Cmd').replaceAll('-', '+')})` : label} disabled={disabled} onMouseDown={stay} onClick={run}><Icon size={16} /></button>
      ))}
      {children}
    </div>
  );
}

export function MarkdownField({ labelledBy, value, disabled, source, onChange }: Props) {
  const at = useContext(FieldSiteContext);
  const nonce = useContext(NonceContext);
  const images = useImages();
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const look = useRef(new Compartment());
  const lock = useRef(new Compartment());
  const [link, setLink] = useState<{ text: string; url?: string } | null>(null);
  const latest = useRef({ onChange, images, at });
  latest.current = { onChange, images, at };
  /** What was typed and did not come back as `value` yet. */
  const sent = useRef<string[]>([]);
  /** A change from outside is put in, which is not typing. */
  const taking = useRef(false);
  const tools = useMemo(() => formatting((v) => {
    const { from, to } = v.state.selection.main;
    const there = isFormatted(v.state) ? linkAt(v.state) : null;
    if (there) {
      // The new one takes the place of all of it.
      v.dispatch({ selection: { anchor: there.from, head: there.to } });
    }
    setLink(there ?? { text: v.state.sliceDoc(from, to) });
  }).filter((t) => /^(Heading [123]|Bold|Italic|Strikethrough|Quote|List|Numbered list)$/.test(t.label) || (t.label === 'Link' && !!latest.current.at)), []);
  const initial = useRef({ value, nonce, labelledBy });
  useEffect(() => {
    const first = initial.current;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: first.value,
        extensions: [
          EditorView.cspNonce.of(first.nonce),
          keymap.of([
            ...tools.filter((t) => t.key).map(({ key, run }) => ({ key, run: (v: EditorView) => !v.state.readOnly && (run(v), true) })),
            { key: 'Enter', run: (v) => !v.state.readOnly && insertNewlineContinueMarkupCommand({ nonTightLists: false })(v) },
            ...markdownKeymap, ...defaultKeymap,
          ]),
          listLevels,
          markdown({ base: markdownLanguage, addKeymap: false }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          lock.current.of([]),
          look.current.of([]),
          EditorView.contentAttributes.of({ 'aria-labelledby': first.labelledBy, spellcheck: 'true', autocapitalize: 'on' }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !taking.current) {
              const typed = u.state.doc.toString();
              sent.current.push(typed);
              latest.current.onChange(typed);
            }
          }),
          EditorView.domEventHandlers({
            paste: (e, v) => {
              const html = v.state.readOnly || e.clipboardData?.types.includes('vscode-editor-data') ? '' : e.clipboardData?.getData('text/html');
              const text = html && markdownFrom(html);
              if (!text) {
                return false;
              }
              (text.includes('\n\n') ? insertBlocks : insert)(v, text);
              return true;
            },
          }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, [tools]);
  useEffect(() => {
    view.current?.dispatch({ effects: lock.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]) });
  }, [disabled, tools]);
  useEffect(() => {
    const go = tools.find((t) => t.label === 'Link');
    view.current?.dispatch({ effects: look.current.reconfigure(source ? [] : withoutMarks({ images: () => latest.current.images, onLink: (v) => go?.run(v), snippets: () => latest.current.at?.site.config.snippets ?? [], onSnippet: () => false })) });
  }, [source, tools]);
  // Changed from outside, such as by an undo. What was typed since is not taken away again.
  useEffect(() => {
    const seen = sent.current.lastIndexOf(value);
    if (seen >= 0) {
      sent.current = sent.current.slice(seen);
      return;
    }
    sent.current = [];
    if (view.current && view.current.state.doc.toString() !== value) {
      taking.current = true;
      replaceText(view.current, value, false);
      taking.current = false;
    }
  }, [value]);
  const shown = tools.map((t): Tool => ({ ...t, run: () => view.current && t.run(view.current) }));
  return (
    <div className="rich">
      <Tools disabled={disabled} headings={shown.filter((t) => t.label.startsWith('Heading'))} tools={shown.filter((t) => !t.label.startsWith('Heading'))} />
      <div ref={host} className="markdown" />
      {link && at && <LinkDialog site={at.site} path={at.path} headings={[]} selection={link.text} address={link.url} onClose={(text) => {
        setLink(null);
        requestAnimationFrame(() => {
          if (view.current && text) {
            insert(view.current, text);
          } else {
            view.current?.focus();
          }
        });
      }} />}
    </div>
  );
}

/** The buttons that are on for where the cursor is. */
const STATES = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'] as const;
type On = Partial<Record<(typeof STATES)[number] | 'link' | 'quote', boolean>>;

export function HtmlField({ labelledBy, value, disabled, source, onChange }: Props) {
  const at = useContext(FieldSiteContext);
  const images = useImages();
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<On>({});
  const [link, setLink] = useState<{ text: string; url?: string; range: Range; there: HTMLAnchorElement | null } | null>(null);
  const fits = useMemo(() => survives(value), [value]);
  const written = source || !fits;
  /** What is in the box, so that only a change from outside puts it in again. */
  const shown = useRef<string | null>(null);
  const urlFor = useRef(images.urlFor);
  urlFor.current = images.urlFor;
  useEffect(() => {
    if (written) {
      shown.current = null;
    } else if (shown.current !== value) {
      shown.current = value;
      box.current!.replaceChildren(toView(value, (src) => urlFor.current(src)));
    }
  }, [value, written]);
  const typed = () => {
    const next = fromView(box.current!);
    if (next !== shown.current) {
      shown.current = next;
      onChange(next);
    }
    // Without a line there is nothing to type in.
    if (!box.current!.firstChild) {
      box.current!.append(toView(''));
    }
  };
  const selected = () => {
    const now = getSelection();
    return now && now.rangeCount > 0 && box.current?.contains(now.anchorNode) ? now.getRangeAt(0) : null;
  };
  const around = (range: Range, name: string) => {
    const node = range.startContainer;
    const found = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(name);
    return found && box.current!.contains(found) ? found : null;
  };
  useEffect(() => {
    const look = () => {
      const range = selected();
      if (range) {
        setOn((before) => {
          const next: On = { ...Object.fromEntries(STATES.map((s) => [s, document.queryCommandState(s)])), link: !!around(range, 'a'), quote: !!around(range, 'blockquote') };
          return JSON.stringify(next) === JSON.stringify(before) ? before : next;
        });
      }
    };
    document.addEventListener('selectionchange', look);
    return () => document.removeEventListener('selectionchange', look);
  }, []);
  // The browser's own way to format what is selected. It is old, but every one still has it, and
  // nothing else works together with typing and with the menu of the app.
  const run = (command: string, more?: string) => {
    if (!selected()) {
      box.current!.focus();
    }
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(command, false, more);
    typed();
  };
  const block = (name: string) => {
    const range = selected();
    run('formatBlock', range && around(range, name) ? 'p' : name);
  };
  const askLink = () => {
    if (!selected()) {
      box.current!.focus();
    }
    const range = selected();
    if (range) {
      const there = around(range, 'a') as HTMLAnchorElement | null;
      setLink({ text: there?.textContent ?? range.toString(), url: there?.getAttribute('href') ?? undefined, range: range.cloneRange(), there });
    }
  };
  const putLink = (given: { text: string; url: string } | undefined) => {
    const { range, there, text } = link!;
    setLink(null);
    requestAnimationFrame(() => {
      box.current?.focus();
      const now = getSelection()!;
      now.removeAllRanges();
      now.addRange(range);
      if (!given || !box.current) {
        return;
      }
      if (there) {
        there.setAttribute('href', given.url);
        if (given.text !== text) {
          there.textContent = given.text;
        }
        typed();
      } else if (given.text === text && !range.collapsed) {
        run('createLink', given.url);
      } else {
        const a = document.createElement('a');
        a.setAttribute('href', given.url);
        a.textContent = given.text;
        run('insertHTML', a.outerHTML);
      }
    });
  };
  const tools: Tool[] = [
    { label: 'Bold', Icon: Bold, key: 'Mod-b', on: on.bold, run: () => run('bold') },
    { label: 'Italic', Icon: Italic, key: 'Mod-i', on: on.italic, run: () => run('italic') },
    { label: 'Underline', Icon: Underline, key: 'Mod-u', on: on.underline && !on.link, run: () => run('underline') },
    { label: 'Strikethrough', Icon: Strikethrough, on: on.strikeThrough, run: () => run('strikeThrough') },
    ...(at ? [{ label: on.link ? 'Change link' : 'Link', Icon: Link, key: 'Mod-k', on: on.link, run: askLink }] : []),
    ...(on.link ? [{ label: 'Remove link', Icon: Unlink, run: () => {
      const range = selected();
      const there = range && around(range, 'a');
      if (there) {
        there.replaceWith(...there.childNodes);
        typed();
        setOn((o) => ({ ...o, link: false }));
      }
    } }] : []),
    { label: 'List', Icon: List, on: on.insertUnorderedList, run: () => run('insertUnorderedList') },
    { label: 'Numbered list', Icon: ListOrdered, on: on.insertOrderedList, run: () => run('insertOrderedList') },
    { label: 'Quote', Icon: Quote, on: on.quote, run: () => (on.quote ? run('outdent') : run('formatBlock', 'blockquote')) },
    { label: 'Remove formatting', Icon: RemoveFormatting, run: () => run('removeFormat') },
  ];
  if (written) {
    return (
      <>
        <textarea className="html-source" aria-labelledby={labelledBy} rows={5} spellCheck={false} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        {!fits && <p className="hint">This has something in it that would change when it is shown as a text, such as a component or a tag that is not closed. So you see it as it is written.</p>}
      </>
    );
  }
  return (
    <div className="rich">
      <Tools disabled={disabled} tools={tools} headings={[{ label: 'Plain text', Icon: Type, run: () => run('formatBlock', 'p') }, ...[Heading1, Heading2, Heading3].map((Icon, i): Tool => ({ label: `Heading ${i + 1}`, Icon, run: () => block(`h${i + 1}`) }))]} />
      <div
        ref={box} className="html-text" role="textbox" aria-multiline aria-labelledby={labelledBy} aria-disabled={disabled || undefined} contentEditable={!disabled} suppressContentEditableWarning spellCheck tabIndex={0}
        onFocus={() => document.execCommand('defaultParagraphSeparator', false, 'p')}
        onInput={typed}
        // A link is there to be changed. Following it would leave the app.
        onClick={(e) => (e.target as Element).closest?.('a') && e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && at) {
            e.preventDefault();
            e.stopPropagation();
            askLink();
          }
        }}
        onPaste={(e) => {
          e.preventDefault();
          const html = e.clipboardData.types.includes('vscode-editor-data') ? '' : pasted(e.clipboardData.getData('text/html'));
          if (html) {
            run('insertHTML', html);
          } else {
            run('insertText', e.clipboardData.getData('text/plain'));
          }
        }}
        onDrop={(e) => e.preventDefault()}
      />
      {link && at && <LinkDialog site={at.site} path={at.path} headings={[]} selection={link.text} address={link.url} onClose={(_, given) => putLink(given)} />}
    </div>
  );
}
