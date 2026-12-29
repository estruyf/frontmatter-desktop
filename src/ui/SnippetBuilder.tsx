// Making a snippet, or changing one: type the text, and put in what there is to fill in with a
// button. It can be tried next to it. The settings are written when it is saved.

import type { EditorView } from '@codemirror/view';
import { AlignLeft, Captions, Copy, FileText, Image as ImageIcon, Link2, List, Lock, type LucideIcon, Plus, RulerDimensionLine, TextSelect, Trash2, Type } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sourcesOf } from '../core/dataForm';
import { addSnippet, type Blank, type BlankKind, blanksOf, changeSnippet, CLOSE, forgetSnippet, formFrom, formOf, freeName, labelOf, newBlank, OPEN, placeOfSnippet, problemsIn, snippetOf, type SnippetForm, startsFor, tagFor, withoutBlank } from '../core/snippetForm';
import { MEDIA_BLANKS, snippetDefaults, tryRender } from '../core/snippets';
import type { SettingsInfo, Site, Snippet } from '../core/types';
import { type ApiError, getSettings, saveSettings } from './api';
import { Confirm } from './Confirm';
import { Switch, Text } from './Form';
import { imageUrl } from './site';
import { SnippetInputs } from './SnippetsView';
import { SnippetText } from './SnippetText';
import { WritingPreview } from './WritingPreview';

/** What is being made, kept while looking at another screen. */
export interface SnippetDraft {
  form: SnippetForm;
  /** The one that is changed; none for a new one. */
  snippet?: Snippet;
  /** Something to start from was chosen. */
  chosen: boolean;
  /** The form as it was, to know whether something would be lost. */
  first: string;
}

const EMPTY: SnippetForm = { title: '', description: '', body: '', media: false, blanks: [] };
const started = (form: SnippetForm, snippet?: Snippet): SnippetDraft => ({ form, snippet, chosen: true, first: JSON.stringify(form) });
export const newSnippet = (): SnippetDraft => ({ form: EMPTY, chosen: false, first: '' });
export const changeOf = (snippet: Snippet): SnippetDraft => started(formOf(snippet), snippet);
/** From a piece of a page. That is work already, so it isn't left without a question. */
export const fromText = (body: string): SnippetDraft => ({ ...started({ ...EMPTY, body }), first: '' });
export const hasWork = (d: SnippetDraft | null) => !!d?.chosen && JSON.stringify(d.form) !== d.first;

const KINDS: Array<{ kind: BlankKind; label: string; icon: LucideIcon; hint: string }> = [
  { kind: 'text', label: 'Text', icon: Type, hint: 'One line' },
  { kind: 'long', label: 'Long text', icon: AlignLeft, hint: 'More lines' },
  { kind: 'choice', label: 'Choice', icon: List, hint: 'One from a list' },
  { kind: 'selection', label: 'Selected text', icon: TextSelect, hint: 'Starts with the words that are selected in the page' },
];
const MEDIA: Array<{ name: string; icon: LucideIcon }> = [
  { name: 'mediaUrl', icon: Link2 }, { name: 'alt', icon: ImageIcon }, { name: 'caption', icon: Captions }, { name: 'title', icon: Type }, { name: 'mediaWidth', icon: RulerDimensionLine }, { name: 'mediaHeight', icon: RulerDimensionLine },
];
/** To try it with. */
const EXAMPLE: Record<string, string> = { mediaUrl: '/images/example.jpg', filename: 'example.jpg', mediaWidth: '1200', mediaHeight: '800', alt: 'What the image shows', caption: 'A line under it', title: 'A title' };

interface Props {
  site: Site;
  nonce: string;
  draft: SnippetDraft;
  setDraft: (change: (d: SnippetDraft) => SnippetDraft) => void;
  onSettings: (path: string, text: string) => Promise<void>;
  toSettings?: () => void;
  /** `status`: what was done, to say on the next screen. */
  onClose: (status?: string) => void;
}

export function SnippetBuilder({ site, nonce, draft, setDraft, onSettings, toSettings, onClose }: Props) {
  const { form, snippet } = draft;
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [removing, setRemoving] = useState(false);
  /** The blank whose name is typed next. */
  const [naming, setNaming] = useState('');
  const notice = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  useEffect(() => {
    let current = true;
    getSettings(site).then((i) => current && setInfo(i), (e: Error) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tried) {
      notice.current?.focus();
    }
  }, [tried]);
  useEffect(() => {
    if (naming) {
      document.getElementById(`blank-${naming}`)?.focus();
      setNaming('');
    }
  }, [naming]);

  const set = (change: Partial<SnippetForm>) => setDraft((d) => ({ ...d, form: { ...d.form, ...change } }));
  const place = useMemo(() => (info && snippet ? placeOfSnippet(sourcesOf(info), snippet.title) : null), [info, snippet]);
  const taken = site.config.snippets.map((s) => s.title).filter((t) => t !== snippet?.title);
  const problems = problemsIn(form, taken);
  /** What this site keeps about an image or a video, next to the usual. */
  const ownDetails = site.config.mediaTypes.flatMap((t) => t.fields).filter((f, i, all) => !MEDIA_BLANKS[f.name] && f.name !== 'filename' && all.findIndex((x) => x.name === f.name) === i);
  const blanks = blanksOf(form);
  const labels = (name: string) => labelOf(blanks.find((b) => b.name === name), name);
  const known = (name: string) => form.blanks.some((b) => b.name === name);
  const change = (blank: Blank, to: Partial<Blank>) =>
    set({ blanks: known(blank.name) ? form.blanks.map((b) => (b.name === blank.name ? { ...b, ...to } : b)) : [...form.blanks, { ...blank, ...to }] });

  /** Put it where the cursor is, or in the place of the words that are selected. */
  const put = (kind: BlankKind, name?: string) => {
    const view = editor.current!;
    const { from, to } = view.state.selection.main;
    const words = view.state.sliceDoc(from, to);
    const mixed = words.includes(OPEN) || words.includes(CLOSE);
    const start = mixed || kind === 'selection' || kind === 'media' ? '' : words;
    // The selected text is one thing, however often it is in there.
    const again = name ?? (kind === 'selection' ? blanks.find((b) => b.kind === 'selection')?.name : undefined);
    const blank = again ? undefined : newBlank(kind === 'text' && start.includes('\n') ? 'long' : kind, form, start);
    const at = mixed ? to : from;
    const insert = tagFor(again ?? blank!.name, view.state.sliceDoc(0, at));
    if (blank) {
      set({ blanks: [...form.blanks, blank] });
    }
    view.dispatch({ changes: { from: at, to, insert }, selection: { anchor: at + insert.length }, userEvent: 'input.blank' });
    if (blank && !blank.title) {
      setNaming(blank.name);
    } else {
      view.focus();
    }
  };

  const save = async () => {
    if (problems.length > 0) {
      setTried(true);
      notice.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      // Read again, so that a change someone made in the meantime is not undone.
      const now = await getSettings(site);
      const sources = sourcesOf(now);
      const at = snippet && placeOfSnippet(sources, snippet.title);
      if (snippet && !at) {
        throw new Error('This snippet is in a place that can’t be changed from here.');
      }
      const next = at ? { path: at.source.path, text: changeSnippet(at, form, snippet!) } : addSnippet(sources, form);
      if (next.text !== sources.find((s) => s.path === next.path)!.text) {
        await write(now, next, `${snippet ? 'Change' : 'Add'} the snippet ${form.title.trim()}`);
      }
      onClose(`“${form.title.trim()}” is saved. It is under the snippet button when you write.`);
    } catch (e) {
      setError((e as ApiError).status === 409 ? 'Someone changed the settings at the same time. Try it again.' : (e as Error).message);
      setBusy(false);
    }
  };
  const write = async (now: SettingsInfo, next: { path: string; text: string }, message: string) => {
    await saveSettings(site, { path: next.path, sha: next.path === now.path ? now.sha : now.others!.find((o) => o.path === next.path)!.sha }, next.text, message);
    await onSettings(next.path, next.text);
  };

  const heading = (
    <div className="list-head">
      <h1>{snippet ? `Change ${snippet.title}` : 'New snippet'}</h1>
      <span role="status" className="muted">{busy ? 'Saving…' : ''}</span>
      {draft.chosen && !snippet && <button className="button" disabled={busy} onClick={() => (!hasWork(draft) || confirm('Start again, and lose this snippet?')) && (setTried(false), setDraft(newSnippet))}>Start again</button>}
      <button className="button" disabled={busy} onClick={() => (!hasWork(draft) || confirm('Leave without saving this snippet?')) && onClose()}>Cancel</button>
      {draft.chosen && <button className="button primary" disabled={busy || !info || !!toSettings || (!!snippet && !place)} onClick={() => void save()}>{site.local ? (snippet ? 'Save' : 'Create') : `Save to ${site.branch}`}</button>}
    </div>
  );
  const wrong = error && <p className="notice bad" role="alert">{error}</p>;

  if (!draft.chosen) {
    const start = (from: SnippetForm) => setDraft(() => started(from.title ? { ...from, title: freeName(from.title, site.config.snippets.map((s) => s.title)) } : from));
    return (
      <main className="list data-start">
        {heading}
        {wrong}
        <p>A snippet is a piece of text you use often. You make it once. When you write, you pick it, fill in what is different this time, and it is in your page.</p>
        <h2>Start with</h2>
        <ul className="tiles">
          <li><button onClick={() => start(EMPTY)}><strong><Plus size={16} aria-hidden /> Something of your own</strong><span className="hint">Type or paste the text yourself.</span></button></li>
          {startsFor(site.config.frameworkId).map((s) => (
            <li key={s.title}><button onClick={() => start(formFrom(s))}><strong>{s.title}</strong><span className="hint">{s.hint}</span><span className="hint">{s.media ? 'Filled in from the image or video' : blanksOf(formFrom(s)).map((b) => labelOf(b)).join(', ')}</span></button></li>
          ))}
        </ul>
      </main>
    );
  }

  return (
    <main className="list data-builder snippet-builder">
      {heading}
      {wrong}
      {toSettings && <div className="notice row wrap"><span className="grow">There are changes under Site settings that are not saved. Save or discard those first.</span><button className="button" onClick={toSettings}>Go there</button></div>}
      {snippet && info && !place && <p className="notice bad">This snippet is in a place that can’t be changed from here, such as another settings file or website. You can make a copy of it.</p>}
      {tried && problems.length > 0 && <div ref={notice} tabIndex={-1} className="notice bad" role="group" aria-label="Problems">This has to be right first:<ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <div className="with-preview">
        <div className="stack">
          <div className="pair">
            <Text label="Name" placeholder="Such as Quote or Tip" value={form.title} disabled={busy} onChange={(title) => set({ title })} />
            <Text label="Explanation" placeholder="When to use it" value={form.description} disabled={busy} onChange={(description) => set({ description })} />
          </div>
          <section className="stack tight" aria-label="Text of the snippet">
            <span className="label">Text</span>
            <SnippetText value={form.body} disabled={busy} nonce={nonce} labelOf={labels} onChange={(body) => set({ body })} onBlank={setNaming} onView={(v) => (editor.current = v)} />
            <div className="kinds" role="group" aria-label="Add something to fill in">
              <span className="hint">Add something to fill in, where the cursor is. Or select words first, to be able to change those.</span>
              {/* The text keeps its cursor while a button is pressed. */}
              {KINDS.map(({ kind, label, icon: Icon, hint }) => <button key={kind} type="button" className="button" title={hint} disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={() => put(kind)}><Icon size={15} aria-hidden /> {label}</button>)}
              {form.media && <span className="hint">From the image or video</span>}
              {form.media && MEDIA.map(({ name, icon: Icon }) => <button key={name} type="button" className="button" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={() => put('media', name)}><Icon size={15} aria-hidden /> {MEDIA_BLANKS[name]}</button>)}
              {form.media && ownDetails.map(({ name, title }) => <button key={name} type="button" className="button" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={() => (!known(name) && set({ blanks: [...form.blanks, { ...newBlank('text', form, '', name), title }] }), put('media', name))}><Type size={15} aria-hidden /> {title}</button>)}
            </div>
          </section>
          <Switch label="For images and videos" hint="Offered when you add one to a page, with its address and caption filled in." checked={form.media} disabled={busy} onChange={(media) => set({ media })} />
          <h2>To fill in</h2>
          {blanks.length === 0 ? <p className="hint">Nothing yet: this puts the same text in your page each time.</p> : (
            <ul className="build-fields" aria-label="To fill in">
              {blanks.map((b) => <BlankRow key={b.name} blank={b} disabled={busy} onChange={(to) => change(b, to)} onDelete={() => setDraft((d) => ({ ...d, form: withoutBlank(d.form, b) }))} />)}
            </ul>
          )}
          {snippet && (
            <div className="row wrap">
              <button className="button" disabled={busy} onClick={() => (!hasWork(draft) || confirm('Go on with a copy, and leave this one as it was?')) && setDraft((d) => ({ ...started({ ...d.form, title: freeName(`${d.form.title.trim()} copy`, site.config.snippets.map((s) => s.title)) }), first: '' }))}><Copy size={15} aria-hidden /> Make a copy</button>
              {place && place.path.length > 0 && <button className="button" disabled={busy || !!toSettings} onClick={() => setRemoving(true)}><Trash2 size={15} aria-hidden /> Delete…</button>}
              {place && place.path.length === 0 && <span className="hint">This one is a file of its own: <span className="page-path">{place.source.path}</span>. Delete that file to be rid of it.</span>}
            </div>
          )}
        </div>
        <Try form={form} site={site} />
      </div>
      {removing && (
        <Confirm
          title={`Delete “${snippet!.title}”?`} action="Delete" onClose={() => setRemoving(false)}
          onConfirm={async () => {
            const now = await getSettings(site);
            const at = placeOfSnippet(sourcesOf(now), snippet!.title);
            if (at && at.path.length > 0) {
              await write(now, { path: at.source.path, text: forgetSnippet(at) }, `Delete the snippet ${snippet!.title}`);
            }
            onClose(`“${snippet!.title}” is deleted.`);
          }}
        >
          <p>You can’t pick it any more when you write. The pages it was used in stay as they are.</p>
        </Confirm>
      )}
    </main>
  );
}

function BlankRow({ blank: b, disabled, onChange, onDelete }: { blank: Blank; disabled: boolean; onChange: (to: Partial<Blank>) => void; onDelete: () => void }) {
  const name = labelOf(b) || 'No name yet';
  const fixed = b.kind === 'media' || b.kind === 'other';
  const Icon = b.kind === 'media' ? (MEDIA.find((m) => m.name === b.name)?.icon ?? FileText) : (KINDS.find((k) => k.kind === b.kind)?.icon ?? Lock);
  return (
    <li role="group" aria-label={name}>
      <div className="row build-field">
        <Icon size={17} aria-hidden />
        <input id={`blank-${b.name}`} aria-label="What to call it" placeholder={b.raw ? b.name : 'What is it called?'} value={b.title} disabled={disabled || fixed} onChange={(e) => onChange({ title: e.target.value })} />
        {fixed ? <span className="hint">{b.kind === 'media' ? 'From the image or video' : 'Set up by hand'}</span> : (
          <select aria-label={`Kind of ${name}`} value={b.kind} disabled={disabled} onChange={(e) => onChange({ kind: e.target.value as BlankKind })}>
            {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        )}
        <button type="button" className="ghost" aria-label={`Take out ${name}`} title={b.start ? 'Take out. The words it starts with stay.' : 'Take out'} disabled={disabled} onClick={onDelete}><Trash2 size={16} /></button>
      </div>
      {!fixed && b.kind !== 'selection' && (
        <div className="build-more stack">
          {b.kind === 'choice' && <Text label="To choose from" long placeholder="One on each line" value={b.choices.join('\n')} disabled={disabled} onChange={(v) => onChange({ choices: v.split('\n') })} />}
          {b.kind === 'choice' ? (
            <div className="field"><label htmlFor={`start-${b.name}`}>Starts with</label>
              <select id={`start-${b.name}`} value={b.start} disabled={disabled} onChange={(e) => onChange({ start: e.target.value })}>
                <option value="">Nothing</option>
                {[...new Set([...startsOf(b), b.start])].filter(Boolean).map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          ) : <Text label="Starts with" long={b.kind === 'long'} placeholder="Nothing" value={b.start} disabled={disabled} onChange={(start) => onChange({ start })} />}
        </div>
      )}
    </li>
  );
}
/** A choice with an id in the settings starts with that id. */
const startsOf = (b: Blank) => b.choices.map((c) => c.trim()).map((c) => {
  const own = b.raw?.choices?.find((r) => typeof r === 'object' && r?.title === c);
  return typeof own === 'object' ? own.id : c;
});

/** The snippet at work. What is filled in goes nowhere. */
function Try({ form, site }: { form: SnippetForm; site: Site }) {
  const [given, setGiven] = useState<Record<string, string>>({});
  const snippet = useMemo(() => snippetOf(form), [form]);
  const values = { ...snippetDefaults(snippet, 'The words you selected'), ...(form.media && EXAMPLE), ...given };
  const text = tryRender(snippet, values);
  // Only Markdown can be shown here: HTML and the site's own pieces need the site.
  const plain = !!text?.trim() && !/<[a-z!/]|\{\{|\{%|^import /im.test(text);
  return (
    <aside className="form-preview" aria-label="Try it">
      <h3>Try it</h3>
      {snippet.fields.length > 0 || blanksOf(form).length > 0 ? <SnippetInputs snippet={snippet} config={site.config} values={values} onChange={(name, value) => setGiven((g) => ({ ...g, [name]: value }))} /> : <p className="hint">There is nothing to fill in yet.</p>}
      <h3>In your page</h3>
      {text === null ? <p className="notice bad">A part of the text has a start but no end, or the other way around.</p> : text.trim() ? <pre className="result">{text}</pre> : <p className="hint">Type a text, and you see here what it becomes.</p>}
      {plain && text && <><h3>How it reads</h3><div className="reads"><WritingPreview text={text} mdx={false} images={{ urlFor: (v) => imageUrl(site, v, '') }} /></div></>}
    </aside>
  );
}
