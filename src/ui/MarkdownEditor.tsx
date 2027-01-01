import { defaultKeymap } from '@codemirror/commands';
import { insertNewlineContinueMarkupCommand, markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { Bold, Code, Heading1, Heading2, Heading3, Heading4, ChevronDown, Heading, Image, Italic, Link, List, ListChecks, ListOrdered, Minimize2, Redo2, Search, Undo2, Minus, Plus, Quote, Sparkles, SquareCode, Strikethrough, Table, TextQuote, Type } from 'lucide-react';
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { forPage } from '../core/snippetFind';
import { renderSnippet } from '../core/snippets';
import type { Site } from '../core/types';
import { snippetForVideo, videoEmbed, videoIn } from '../core/video';
import { closesOnLeave } from './closing';
import { type ChangeSnippet, openSnippet, snippetBox } from './snippetBox';
import { codeBlock, endTasks, insert, insertBlocks, insertRule, insertTable, prefixLines, toList, wrap } from './formatting';
import { type Picked, useImages } from './images';
import { LinkDialog } from './LinkDialog';
import { linkTarget, markdownFrom } from './pasteHtml';
import { type SlashItem, slashMenu } from './slash';
import { centre, typewriter } from './typewriter';
import { formatted as withoutMarks, isFormatted, linkAt, toggleMark } from './formatted';
import { type Asked, FindBar, readFinding } from './FindBar';
import { finding } from './matches';
import { found, show } from './found';
import { changeWithAi, InlineAi, inlineAi } from './InlineAi';
import { listLevels } from './lists';
import { offerInMenu } from './menu';
import { isMac } from './Palette';
import { usePreferences } from './preferences';
import { nextIssue, type Proof, proofIn, proofMarks, proofread, useWords } from './proof';
import { writingStats } from './writing';

export const highlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '700', fontSize: '1.5em' },
  { tag: t.heading2, fontWeight: '700', fontSize: '1.3em' },
  { tag: t.heading3, fontWeight: '700', fontSize: '1.12em' },
  { tag: t.heading, fontWeight: '700', color: 'var(--ink)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, color: 'var(--code)', fontFamily: 'var(--mono)', fontSize: '.92em' },
  { tag: [t.processingInstruction, t.meta, t.quote, t.comment], color: 'var(--muted)' },
]);

interface Tool {
  label: string;
  Icon: typeof Bold;
  key?: string;
  run: (v: EditorView) => void;
}

/** Around marks that can't be seen, it takes more to do what someone expects. */
const mark = (v: EditorView, with_: string) => (isFormatted(v.state) ? toggleMark(v, with_) : wrap(v, with_));

export const formatting = (link: (v: EditorView) => void): Tool[] => [
  ...[Heading1, Heading2, Heading3, Heading4].map((Icon, index) => ({
    label: `Heading ${index + 1}`, Icon, key: `Mod-Alt-${index + 1}`,
    run: (v: EditorView) => prefixLines(v, '#'.repeat(index + 1) + ' '),
  })),
  { label: 'Bold', Icon: Bold, key: 'Mod-b', run: (v: EditorView) => mark(v, '**') },
  { label: 'Italic', Icon: Italic, key: 'Mod-i', run: (v: EditorView) => mark(v, '_') },
  { label: 'Strikethrough', Icon: Strikethrough, key: 'Mod-Shift-x', run: (v) => mark(v, '~~') },
  { label: 'Link', Icon: Link, key: 'Mod-k', run: link },
  { label: 'List', Icon: List, key: 'Mod-Shift-8', run: (v) => toList(v, 'bullet') },
  { label: 'Numbered list', Icon: ListOrdered, key: 'Mod-Shift-7', run: (v) => toList(v, 'number') },
  { label: 'Task list', Icon: ListChecks, key: 'Mod-Shift-9', run: (v) => toList(v, 'task') },
  { label: 'Quote', Icon: Quote, key: 'Mod-Shift-.', run: (v: EditorView) => prefixLines(v, '> ') },
  { label: 'Code', Icon: Code, key: 'Mod-e', run: (v: EditorView) => mark(v, '`') },
  { label: 'Code block', Icon: SquareCode, run: codeBlock },
  { label: 'Table', Icon: Table, run: insertTable },
  { label: 'Divider', Icon: Minus, run: insertRule },
];

const readWork = (view: EditorView) => view.state.field(inlineAi);
/** What is selected, or else the line with the cursor. */
const passage = ({ state }: EditorView) => (state.selection.main.empty ? state.doc.lineAt(state.selection.main.head) : state.selection.main);

/** `wrapped`: with the comments that say what was filled in, which need lines of their own. */
export type InsertText = (text: string, wrapped?: string) => void;
const inserter = (v: EditorView): InsertText => (text, wrapped) => {
  const { from, to } = v.state.selection.main;
  const alone = !v.state.sliceDoc(v.state.doc.lineAt(from).from, from).trim() && !v.state.sliceDoc(to, v.state.doc.lineAt(to).to).trim();
  insert(v, (alone && wrapped) || text);
};

export type PageSteps = Record<'Undo' | 'Redo', { what: string; run?: () => void }>;
const Steps = ({ steps }: { steps: PageSteps }) => ([['Undo', Undo2, 'Ctrl/Cmd+Z'], ['Redo', Redo2, 'Ctrl/Cmd+Shift+Z']] as const).map(([name, Icon, key]) => (
  <button key={name} className="ghost" aria-label={name} title={`${name}${steps[name].what && `: ${steps[name].what}`} (${key})`} disabled={!steps[name].run} onMouseDown={(e) => e.preventDefault()} onClick={steps[name].run}><Icon size={17} /></button>
));

interface Props {
  site: Site;
  path: string;
  /** What can be undone is about the whole page, so that is kept there. Without `run` there is nothing to do. */
  steps: PageSteps;
  /** Above the text, in the same column: the title of the page. */
  above?: ReactNode;
  focus: boolean;
  onFocus: () => void;
  /** Keep the line that is written in the middle. Only in the focus view. */
  typing: boolean;
  onTyping: (typing: boolean) => void;
  /** Show the text without its Markdown. */
  formatted: boolean;
  onFormatted: (formatted: boolean) => void;
  value: string;
  readOnly: boolean;
  nonce: string;
  onChange: (value: string) => void;
  onError: (message: string) => void;
  /** Put an image or another file in the text, in the way the site wants it. */
  onMedia: (picked: Picked, insert: InsertText) => void;
  /** Absent when there are none, and none can be made. */
  onSnippet?: (selection: string, insert: InsertText) => void;
  /** Fill in a snippet that is in the text again. */
  onChangeSnippet?: ChangeSnippet;
  /** Make a snippet of this text. */
  onMakeSnippet?: (text: string) => void;
  /** Ask the AI tool about a piece of the text. Absent when there is no tool. */
  onAsk?: (text: string) => void;
  /** The title of the page, for the AI tool. */
  title: string;
  /** What there is to correct in the text. Null when it is not looked at. */
  onProof?: (proof: Proof | null) => void;
  /** Find something in all pages. */
  onFindAll?: (find: string) => void;
}

/** Give the component a new key to replace the text from outside. */
export function MarkdownEditor({ site, path, steps, above, focus, onFocus, typing, onTyping, formatted, onFormatted, value, readOnly, nonce, onChange, onError, onMedia, onSnippet, onChangeSnippet, onMakeSnippet, onAsk, title, onProof, onFindAll }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const images = useImages();
  const [link, setLink] = useState<{ text: string; url?: string } | null>(null);
  /** The passage the AI tool works on, and the editor it is in. */
  const [work, setWork] = useState<{ view: EditorView; at: NonNullable<ReturnType<typeof readWork>> } | null>(null);
  /** What is looked for in the text, and how many there are. Null while the bar is away. */
  const [finder, setFinder] = useState<{ view: EditorView; asked: Asked } | null>(null);
  const [hits, setHits] = useState({ at: -1, all: 0 });
  const openFind = () => {
    const editor = view.current;
    if (editor) {
      const { from, to } = editor.state.selection.main;
      const chosen = editor.state.sliceDoc(from, to);
      setFinder((now) => ({ view: editor, asked: { id: (now?.asked.id ?? 0) + 1, find: chosen.includes('\n') ? '' : chosen.slice(0, 200), from } }));
    }
  };
  const bar = useRef<HTMLDivElement>(null);
  const keys = useRef(openFind);
  keys.current = openFind;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.shiftKey || !(isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey) || e.key.toLowerCase() !== 'f' || !bar.current?.checkVisibility() || document.querySelector('dialog[open]')) {
        return;
      }
      // With two pages next to each other, it is about the one someone works in.
      const own = bar.current.closest('.editor');
      const other = document.activeElement?.closest('.editor');
      if (!other || other === own || !other.querySelector('.find-here')) {
        e.preventDefault();
        keys.current();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  const tools = useMemo(() => formatting((v) => {
    const { from, to } = v.state.selection.main;
    const there = isFormatted(v.state) ? linkAt(v.state) : null;
    if (there) {
      // The new one takes the place of all of it.
      v.dispatch({ selection: { anchor: there.from, head: there.to } });
    }
    setLink(there ?? { text: v.state.sliceDoc(from, to) });
  }), []);
  const [proof, setProof] = useState<Proof | null>(null);
  const text = useDeferredValue(value);
  const { headings, words, minutes } = useMemo(() => writingStats(text), [text]);
  // The view outlives renders, so its handlers read the latest props from here.
  const latest = useRef({ onProof, onChange, onError, onMedia, images, onSnippet, onChangeSnippet, onMakeSnippet, onAsk, snippets: site.config.snippets, site, path });
  useEffect(() => {
    latest.current = { onProof, onChange, onError, onMedia, images, onSnippet, onChangeSnippet, onMakeSnippet, onAsk, snippets: site.config.snippets, site, path };
  });
  const initial = useRef({ value, nonce, readOnly });
  const typingMode = useRef(new Compartment());
  const look = useRef(new Compartment());
  const proofing = useRef(new Compartment());
  const snippetHost = useRef({ snippets: () => latest.current.snippets, onChange: () => latest.current.onChangeSnippet });

  useEffect(() => {
    const addImages = (target: EditorView, list: FileList | undefined | null) => {
      const files = [...(list ?? [])].filter((f) => /^(image|video|audio)\/|^application\/pdf$/.test(f.type));
      if (files.length === 0 || initial.current.readOnly) {
        return false;
      }
      void (async () => {
        for (const file of files) {
          try {
            latest.current.onMedia(await latest.current.images.add(file), inserter(target));
          } catch (e) {
            latest.current.onError((e as Error).message);
          }
        }
      })();
      return true;
    };
    /** With Shift, what is pasted is only its text. */
    let asText = false;
    const pasteText = (v: EditorView, data: DataTransfer | null): boolean => {
      const only = asText;
      asText = false;
      if (!data || only || v.state.readOnly || v.state.selection.ranges.length > 1) {
        return false;
      }
      const { from, to, empty } = v.state.selection.main;
      for (let node: ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null = syntaxTree(v.state).resolveInner(from, -1); node; node = node.parent) {
        // In code and in an address, everything is meant as it is.
        if (/Code|^URL$|^(Link|Image)$/.test(node.name) && (from > node.from || !empty) && to <= node.to && from < node.to) {
          return false;
        }
      }
      const { site: { config }, path: page } = latest.current;
      const text = data.getData('text/plain').trim();
      const chosen = v.state.sliceDoc(from, to);
      if (/^https?:\/\/\S+$/i.test(text) && URL.canParse(text)) {
        if (chosen.trim() && !chosen.includes('\n') && !/^https?:|[[\]]/i.test(chosen.trim())) {
          const [, before, words, after] = /^(\s*)(.*?)(\s*)$/.exec(chosen)!;
          insert(v, `${before}[${words}](${linkTarget(text)})${after}`);
          return true;
        }
        const video = videoIn(text);
        const line = v.state.doc.lineAt(from);
        if (!video || !empty || line.text.trim()) {
          // A plain address, also when the browser gives the title of the page with it.
          return false;
        }
        const made = snippetForVideo(video, config.snippets);
        const next: { text: string; wrapped?: string } = made ? forPage(made.snippet, made.values, renderSnippet(made.snippet, made.values), page, config) : { text: videoEmbed(video, config.frameworkId) };
        insertBlocks(v, next.wrapped ?? next.text);
        return true;
      }
      // An editor for code says what it is, and there the text is the text.
      const html = data.types.includes('vscode-editor-data') ? '' : data.getData('text/html');
      const markdown = html && markdownFrom(html, /\.mdx$/i.test(page));
      if (!markdown) {
        return false;
      }
      if (markdown.includes('\n\n') || /^(#{1,6} |[-*+] |\d+\. |> |\||```|---)/.test(markdown)) {
        insertBlocks(v, markdown);
      } else {
        insert(v, markdown);
      }
      return true;
    };
    /** Blocks first: what is inside a line has a button and a shortcut. */
    const blocks = (): SlashItem[] => {
      const { images: pictures, onMedia: place, onSnippet: ask } = latest.current;
      return [
        ...tools.filter((t) => !/^(Heading 1|Bold|Italic|Strikethrough|Code)$/.test(t.label)),
        { label: 'Image', hint: 'or a video, sound or PDF', run: (v) => pictures.choose((picked) => place(picked, inserter(v)), true) },
        ...(ask ? [{ label: 'Snippet', hint: 'one of your own blocks', run: (v: EditorView) => ask('', inserter(v)) }] : []),
      ];
    };
    const askAbout = (v: EditorView, { from, to }: { from: number; to: number }) => {
      v.dispatch({ effects: show.of({ from, to }) });
      latest.current.onAsk?.(v.state.sliceDoc(from, to).trim());
    };
    /** On a Mac a right-click selects the word under it, so what was selected is read before. */
    let before: { from: number; to: number } | null = null;
    /** The word a right-click selected by itself (or 'next' until it does): nobody chose that one. */
    let byClick: { from: number; to: number } | 'next' | null = null;
    const isByClick = (r: { from: number; to: number }) => byClick !== null && byClick !== 'next' && byClick.from === r.from && byClick.to === r.to;
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current.value,
        extensions: [
          EditorView.cspNonce.of(initial.current.nonce),
          slashMenu(blocks, () => (latest.current.onAsk ? { change: changeWithAi, about: askAbout } : undefined)),
          found,
          finding,
          inlineAi,
          snippetBox(snippetHost.current),
          keymap.of([
            ...tools.filter((t) => t.key).map(({ key, run }) => ({
              key,
              run(v: EditorView) {
                if (v.state.readOnly) return false;
                run(v);
                return true;
              },
            })),
            { key: 'Mod-j', run: (v) => !!latest.current.onAsk && !v.state.readOnly && (changeWithAi(v, passage(v)), true) },
            // Enter on an empty item ends the list, also when it is the second one.
            { key: 'Enter', run: (v) => !v.state.readOnly && (endTasks(v) || insertNewlineContinueMarkupCommand({ nonTightLists: false })(v)) },
            ...markdownKeymap,
            ...defaultKeymap,
          ]),
          listLevels,
          markdown({ base: markdownLanguage, addKeymap: false, pasteURLAsLink: false }),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          // The bar with the number of words lies over the text: the line that is written stays above it.
          EditorView.scrollMargins.of((v) => ({ bottom: (v.dom.closest('.writing')?.parentElement?.querySelector<HTMLElement>(':scope > .writing-foot')?.offsetHeight ?? 0) + 8 })),
          typingMode.current.of([]),
          EditorState.readOnly.of(initial.current.readOnly),
          EditorView.contentAttributes.of({ 'aria-label': 'Text', autocapitalize: 'on' }),
          // Where the app looks at the spelling, the computer does not do it as well.
          EditorView.contentAttributes.of((v) => ({ spellcheck: String(proofIn(v.state)?.status !== 'ready') })),
          proofMarks({ onAi: () => (latest.current.onAsk ? changeWithAi : undefined), onError: (message) => latest.current.onError(message) }),
          proofing.current.of([]),
          look.current.of([]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              byClick = null;
            } else if (byClick === 'next' && u.selectionSet && !u.state.selection.main.empty) {
              byClick = u.state.selection.main;
            }
            if (u.docChanged) {
              latest.current.onChange(u.state.doc.toString());
            }
            const found = proofIn(u.state);
            if (found?.issues !== proofIn(u.startState)?.issues || found?.status !== proofIn(u.startState)?.status) {
              setProof(found);
              latest.current.onProof?.(found);
            }
            if (u.state.field(finding) !== u.startState.field(finding)) {
              setHits(readFinding(u.view));
            }
            const at = readWork(u.view);
            if (at !== u.startState.field(inlineAi)) {
              setWork(at && { view: u.view, at });
            }
          }),
          EditorView.domEventObservers({
            mousedown: (e, v) => {
              const { from, to } = v.state.selection.main;
              const menu = e.button === 2 || e.ctrlKey;
              before = !menu ? null : isByClick({ from, to }) ? { from, to: from } : { from, to };
              if (!menu) {
                byClick = null;
              }
            },
            keydown: (e) => {
              asText = e.shiftKey && e.key.toLowerCase() === 'v';
              if (byClick === 'next') {
                byClick = null;
              }
            },
            contextmenu: (e, v) => {
              const { onAsk: ask, onMakeSnippet: make } = latest.current;
              if (!ask && !make) {
                return;
              }
              const chosen = before ?? v.state.selection.main;
              // Without a mouse, the menu is about where the cursor is.
              const mouse = before;
              const at = before ? (v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? chosen.from) : chosen.from;
              before = null;
              const selected = chosen.from < chosen.to && at >= chosen.from && at <= chosen.to;
              const main = v.state.selection.main;
              if (mouse && !selected && !isByClick(main)) {
                byClick = main.empty || (main.from === mouse.from && main.to === mouse.to) ? 'next' : main;
              }
              const { from, to } = selected ? chosen : v.state.doc.lineAt(at);
              const text = v.state.sliceDoc(from, to).trim();
              if (ask && !v.state.readOnly) {
                offerInMenu(selected ? 'Change the selection with AI…' : text ? 'Change this line with AI…' : 'Write here with AI…', () => changeWithAi(v, { from, to }));
              }
              if (ask && text) {
                offerInMenu(selected ? 'Ask AI about the selection' : 'Ask AI about this line', () => askAbout(v, { from, to }));
              }
              if (selected && text && make) {
                offerInMenu('Make a snippet of this…', () => make(text));
              }
            },
          }),
          EditorView.domEventHandlers({
            // Word and Excel also give a picture of the text, so the text goes first.
            paste: (e, v) => pasteText(v, e.clipboardData) || addImages(v, e.clipboardData?.files),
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
    return () => {
      setWork(null);
      setFinder(null);
      editor.destroy();
    };
  }, [tools]);

  useEffect(() => {
    const editor = view.current;
    const link = tools.find((t) => t.label === 'Link')!;
    editor?.dispatch({ effects: look.current.reconfigure(formatted
      ? [placeholder('Write here, or type / for a menu. Paste or drop images straight into the text.'), withoutMarks({ images: () => latest.current.images, onLink: link.run, snippets: snippetHost.current.snippets, onSnippet: (v, pos) => openSnippet(v, pos, snippetHost.current) })]
      : placeholder('Write in Markdown, or type / for a menu. Paste or drop images straight into the text.')) });
  }, [formatted, tools]);

  const { proof: proofOn, style, english } = usePreferences();
  const known = useWords();
  const language = folderFor(path, site.config)?.language;
  useEffect(() => {
    if (view.current) {
      proofread(view.current, proofing.current, proofOn === 'off' || readOnly || !known ? null : { english, style: style === 'on', words: known, language });
    }
  }, [proofOn, style, english, known, language, readOnly, tools]);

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
    editor.dispatch({ selection: { anchor: heading.from }, effects: EditorView.scrollIntoView(heading.from, { y: 'center' }) });
    editor.focus();
  };

  const tool = (label: string, Icon: typeof Bold, run: (v: EditorView) => void, key?: string) => (
    <button key={label} className="ghost" aria-label={label} title={key ? `${label} (${key.replace('Mod', 'Ctrl/Cmd').replaceAll('-', '+')})` : label} disabled={readOnly} onClick={() => view.current && run(view.current)}><Icon size={17} /></button>
  );
  const named = (label: string) => tools.find((t) => t.label === label)!;
  const common = (label: string) => {
    const { Icon, run, key } = named(label);
    return tool(label, Icon, run, key);
  };
  /** Several tools behind one button, by their names. */
  const more = (name: string, labels: string[], face: ReactNode) => (
    <details className="menu tool-menu" {...closesOnLeave}>
      {/* The text keeps its selection, which is what the tool is for. */}
      <summary className="ghost" aria-label={name} title={name} onMouseDown={(e) => e.preventDefault()}>{face}</summary>
      <div>
        {labels.map((label) => {
          const { Icon, run } = named(label);
          return <button key={label} disabled={readOnly} onMouseDown={(e) => e.preventDefault()} onClick={(e) => {
            e.currentTarget.closest('details')!.open = false;
            if (view.current) {
              run(view.current);
            }
          }}><Icon size={16} aria-hidden /> {label}</button>;
        })}
      </div>
    </details>
  );
  return (
    <>
      <div ref={bar} className="markdown-head find-here">
        <div className="toolbar" role="toolbar" aria-label="Formatting">
          <Steps steps={steps} />
          <span className="tool-gap" aria-hidden />
          {more('Headings', ['Heading 1', 'Heading 2', 'Heading 3', 'Heading 4'], <><Heading size={17} aria-hidden /> <ChevronDown size={13} aria-hidden /></>)}
          {['Bold', 'Italic', 'Link', 'List', 'Quote'].map(common)}
          <span className="tool-gap" aria-hidden />
          {tool('Insert image', Image, (v) => images.choose((picked) => onMedia(picked, inserter(v)), true))}
          {onSnippet && tool('Insert snippet', TextQuote, (v) => onSnippet(v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to), inserter(v)))}
          {onAsk && tool('Change with AI', Sparkles, (v) => changeWithAi(v, passage(v)), 'Mod-j')}
          {more('More formatting', ['Numbered list', 'Task list', 'Strikethrough', 'Code', 'Code block', 'Table', 'Divider'], <><Plus size={17} aria-hidden /> <ChevronDown size={13} aria-hidden /></>)}
          <span className="grow" />
          <button className="ghost" aria-label="Find and replace" title="Find and replace (Ctrl/Cmd+F)" aria-pressed={!!finder} onMouseDown={(e) => e.preventDefault()} onClick={() => (finder ? (setFinder(null), view.current?.focus()) : openFind())}><Search size={17} /></button>
          <button className="ghost markdown-toggle" aria-pressed={!formatted} title={formatted ? 'Show the Markdown the text is written in' : 'Hide the Markdown, and see the text as it reads'} onMouseDown={(e) => e.preventDefault()} onClick={() => onFormatted(!formatted)}><Code size={16} aria-hidden /> Markdown</button>
          {focus && <button className="ghost focus-toggle" aria-label="Typewriter mode" title="Typewriter mode: the line you write stays in the middle, and the rest fades" aria-pressed={typing} onClick={() => onTyping(!typing)}><Type size={16} /></button>}
          {focus && <button className="ghost focus-toggle" aria-label="Leave focus" title="Leave focus (Esc)" onClick={onFocus}><Minimize2 size={16} /></button>}
        </div>
        {finder && <FindBar view={finder.view} asked={finder.asked} now={hits} readOnly={readOnly} onAll={onFindAll} onClose={() => setFinder(null)} />}
      </div>
      <div className="writing">
        {above}
        <div ref={host} className="markdown" />
      </div>
      <div className="writing-foot">
        <span className="hint">{words} {words === 1 ? 'word' : 'words'} · {minutes} min read</span>
        {proof && (proof.issues.length > 0
          ? <button className="link hint next-correction" title="Go to the next one (F8)" onMouseDown={(e) => e.preventDefault()} onClick={() => view.current && nextIssue(view.current)}>{proof.issues.length} {proof.issues.length === 1 ? 'correction' : 'corrections'}</button>
          : proof.status === 'ready' && words > 0 && <span className="hint">No corrections</span>)}
        {proof?.status === 'failed' && <span className="hint">The text could not be checked</span>}
        <span className="grow" />
        {headings.length > 0 && (
          <select aria-label="Jump to a heading" value="" onChange={(e) => jump(Number(e.target.value))}>
            <option value="" disabled>Jump to a heading</option>
            {headings.map((h, i) => <option key={h.from} value={i}>{'— '.repeat(h.level - 1)}{h.title}</option>)}
          </select>
        )}
      </div>
      {work && <InlineAi key={work.at.id} view={work.view} work={work.at} site={site} title={title} />}
      {link !== null && <LinkDialog site={site} path={path} selection={link.text} address={link.url} headings={headings} onClose={(markdown) => {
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
