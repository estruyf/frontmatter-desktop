import { Copy, Image, Pencil, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { choicesOf } from '../core/fields';
import { fileMarkdown, imageMarkdown } from '../core/media';
import { basename, isImage, mediaNoun } from '../core/paths';
import { blanksOf, formOf, labelOf, piecesOf } from '../core/snippetForm';
import { FROM_MEDIA, mediaSnippetFor, tryRender, snippetDefaults, snippetFields } from '../core/snippets';
import type { Site, SiteConfig, Snippet } from '../core/types';
import { type Picked, useImages } from './images';
import { changeOf, newSnippet, SnippetBuilder, type SnippetDraft } from './SnippetBuilder';
import { sayOf } from './SnippetText';
import { MediaIcon } from './Thumb';

interface Props {
  site: Site;
  nonce: string;
  /** The snippet that is being made or changed, if any. */
  draft: SnippetDraft | null;
  setDraft: (change: (d: SnippetDraft | null) => SnippetDraft | null) => void;
  /** Resolves when the site uses the new settings. */
  onSettings: (path: string, text: string) => Promise<void>;
  /** The settings have changes that are not saved: goes there. */
  toSettings?: () => void;
}

export function SnippetsView({ site, nonce, draft, setDraft, onSettings, toSettings }: Props) {
  const { snippets } = site.config;
  const [open, setOpen] = useState<Snippet | null>(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  if (site.canPush && draft) {
    return (
      <SnippetBuilder
        key={draft.snippet?.title ?? ''} site={site} nonce={nonce} draft={draft} setDraft={(change) => setDraft((d) => d && change(d))} onSettings={onSettings} toSettings={toSettings}
        onClose={(done = '') => (setDraft(() => null), setStatus(done))}
      />
    );
  }
  const add = () => (setStatus(''), setDraft(newSnippet));
  const found = snippets.filter((s) => matches(s, search));
  return (
    <main className="list">
      <div className="list-head">
        <h1>Snippets</h1>
        <span role="status" className="muted">{status}</span>
        {snippets.length > 8 && <input type="search" aria-label="Search snippets" placeholder="Search snippets" value={search} onChange={(e) => setSearch(e.target.value)} />}
        {site.canPush && snippets.length > 0 && <button className="button primary" onClick={add}><Plus size={15} aria-hidden /> New snippet</button>}
      </div>
      {snippets.length === 0 ? (
        <div className="empty-list"><p>A snippet is a piece of text you use often, such as a quote or a video. You make it once, and fill it in while you write.</p>{site.canPush && <button className="button primary" onClick={add}>Make your first snippet</button>}</div>
      ) : (
        <>
          <p className="hint">Pieces of text you use often. Insert them with the button above the text of a page, or choose one here to fill it in and copy it.</p>
          <ul className="tiles snippets">
            {found.map((s) => (
              <li key={s.title}>
                <button onClick={() => setOpen(s)}>
                  <Name snippet={s} />
                  {s.description && <span className="hint">{s.description}</span>}
                  <Body snippet={s} />
                </button>
                {site.canPush && <button className="ghost change" aria-label={`Change ${s.title}`} title="Change" onClick={() => (setStatus(''), setDraft(() => changeOf(s)))}><Pencil size={15} aria-hidden /></button>}
              </li>
            ))}
          </ul>
          {found.length === 0 && <p className="hint">No snippet has that in its name or text.</p>}
        </>
      )}
      {open && <SnippetDialog snippets={[open]} config={site.config} selection="" action="Copy" onClose={() => setOpen(null)} onUse={(text) => void navigator.clipboard.writeText(text).then(() => setStatus(`“${open.title}” is copied. Paste it where you want it.`))} />}
    </main>
  );
}

const matches = (s: Snippet, search: string) => `${s.title} ${s.description ?? ''} ${s.body}`.toLowerCase().includes(search.trim().toLowerCase());

/** The text, with the names of what there is to fill in. */
function Body({ snippet }: { snippet: Snippet }) {
  const form = formOf(snippet);
  const blanks = blanksOf(form);
  const label = (name: string) => labelOf(blanks.find((b) => b.name === name), name);
  return <code>{piecesOf(form.body).map((p, i) => (p.name === undefined ? p.text : p.part ? null : <span key={i} className="blank">{sayOf(p, label)}</span>))}</code>;
}

/** `made`: what the text was made of, when that was a snippet. */
export type UseSnippet = (text: string, made?: { snippet: Snippet; values: Record<string, string> }) => void;

interface DialogProps {
  snippets: Snippet[];
  config: SiteConfig;
  selection: string;
  action: string;
  onUse: UseSnippet;
  /** What was filled in before, to change that. */
  filled?: Record<string, string>;
  onClose: () => void;
  /** Choose an image first, for a snippet that is about one. */
  onMedia?: (snippet: Snippet) => void;
  /** Make one, from the selection when there is one. */
  onNew?: () => void;
}

/** Choose a snippet, unless there is only one to choose from, and fill it in. */
export function SnippetDialog({ snippets, config, selection, action, filled, onUse, onClose, onMedia, onNew }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [snippet, setSnippet] = useState<Snippet | null>(snippets.length === 1 ? snippets[0] : null);
  const [values, setValues] = useState<Record<string, string>>(() => filled ?? (snippet ? snippetDefaults(snippet, selection) : {}));
  const [search, setSearch] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  const pick = (s: Snippet) => {
    if (s.isMediaSnippet && onMedia) {
      ref.current?.close();
      onMedia(s);
    } else {
      setSnippet(s);
      setValues(snippetDefaults(s, selection));
    }
  };
  const text = snippet ? tryRender(snippet, values) : null;
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));
  const found = snippets.filter((s) => matches(s, search));
  const make = onNew && <button type="button" className="button" onClick={() => (ref.current?.close(), onNew())}><Plus size={15} aria-hidden /> {selection.trim() ? 'Make one of the selected text' : 'New snippet'}</button>;

  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label={snippet?.title ?? 'Insert a snippet'}>
      <div className="row">
        <h2 className="grow">{snippet?.title ?? 'Insert a snippet'}</h2>
        <button className="ghost" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
      </div>
      {!snippet ? (
        <>
          {snippets.length > 0 ? <input type="search" aria-label="Search snippets" placeholder="Search snippets" value={search} onChange={(e) => setSearch(e.target.value)} /> : <p>A snippet is a piece of text you use often, such as a quote or a video. You make it once, and fill it in while you write.</p>}
          <ul className="tiles snippets">
            {found.map((s) => (
              <li key={s.title}><button onClick={() => pick(s)}><Name snippet={s} />{s.description && <span className="hint">{s.description}</span>}<Body snippet={s} /></button></li>
            ))}
          </ul>
          {snippets.length > 0 && found.length === 0 && <p className="hint">No snippet has that in its name or text.</p>}
          {make && <div className="row end">{make}</div>}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text !== null) {
              onUse(text, { snippet, values });
              ref.current?.close();
            }
          }}
        >
          <SnippetInputs snippet={snippet} config={config} values={values} onChange={set} />
          <Result text={text} />
          <div className="row end">
            {snippets.length > 1 ? <button type="button" className="button" onClick={() => setSnippet(null)}>Back</button> : make}
            <button className="button primary" disabled={text === null}>{action === 'Copy' && <Copy size={14} />} {action}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

const Result = ({ text }: { text: string | null }) => text === null ? <p className="notice bad" role="alert">This snippet has a part with a start but no end, or the other way around. Change it on the Snippets screen.</p> : <pre className="result">{text}</pre>;

const Name = ({ snippet }: { snippet: Snippet }) => (
  <strong className="row">{snippet.title}{snippet.isMediaSnippet && <span className="pill">For media</span>}</strong>
);

export function SnippetInputs({ snippet, config, values, skip = [], onChange }: { snippet: Snippet; config: SiteConfig; values: Record<string, string>; skip?: string[]; onChange: (name: string, value: string) => void }) {
  const images = useImages();
  return snippetFields(snippet).filter((f) => !skip.includes(f.name)).map((f) => (
    <label key={f.name} className="field">
      {f.title || f.name}
      {f.type === 'choice' ? (
        <select value={values[f.name]} onChange={(e) => onChange(f.name, e.target.value)}>
          <option value="">None</option>
          {choicesOf(f, config).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          {values[f.name] && !choicesOf(f, config).some((c) => c.id === values[f.name]) && <option value={values[f.name]}>{values[f.name]}</option>}
        </select>
      ) : f.single ? (
        <span className="row">
          <input value={values[f.name]} onChange={(e) => onChange(f.name, e.target.value)} />
          {f.name === 'mediaUrl' && images && <button type="button" className="button" onClick={() => images.choose((p) => onChange(f.name, p.value), true)}>Choose</button>}
        </span>
      ) : (
        <textarea rows={3} value={values[f.name]} onChange={(e) => onChange(f.name, e.target.value)} />
      )}
    </label>
  ));
}

interface MediaInsertProps {
  picked: Picked;
  /** The site's media snippets. */
  snippets: Snippet[];
  config: SiteConfig;
  /** Start with this one, when it was chosen before the image. */
  preferred?: Snippet;
  selection?: string;
  action: string;
  onUse: UseSnippet;
  onClose: () => void;
}

/** How an image or another file goes into the text: with one of the site's snippets, or as Markdown. */
export function MediaInsert({ picked, snippets, config, preferred, selection = '', action, onUse, onClose }: MediaInsertProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const image = isImage(picked.path);
  const label = `Add this ${mediaNoun(picked.path)}`;
  // Everything the site keeps about it, for the blanks with the same name.
  const { title = '', alt = '', caption = '', ...own } = picked.meta ?? {};
  const [snippet, setSnippet] = useState<Snippet | null>(() => preferred ?? mediaSnippetFor(snippets, picked.path) ?? null);
  // Shared by all formats, so that switching keeps what was typed.
  const [given, setGiven] = useState<Record<string, string>>({});
  const [size, setSize] = useState({ mediaWidth: '', mediaHeight: '' });
  useEffect(() => ref.current?.showModal(), []);
  const known: Record<string, string> = { ...(own as Record<string, string>), mediaUrl: picked.value.replace(/ /g, '%20'), filename: basename(picked.path), ...size, title, alt, caption };
  const values: Record<string, string> = { ...(snippet ? snippetDefaults(snippet, selection) : { alt }), ...Object.fromEntries(Object.entries(known).filter(([, v]) => v)), ...given };
  const text = snippet ? tryRender(snippet, values) : image ? imageMarkdown(picked.value, values.alt) : fileMarkdown(picked.value, values.alt || title || known.filename);
  const set = (name: string, value: string) => setGiven((g) => ({ ...g, [name]: value }));

  return (
    <dialog ref={ref} className="media insert" onClose={onClose} aria-label={label}>
      <h2>{label}</h2>
      <div className="row">
        {image ? <img src={picked.url} alt="" onLoad={(e) => setSize({ mediaWidth: String(e.currentTarget.naturalWidth), mediaHeight: String(e.currentTarget.naturalHeight) })} /> : <MediaIcon path={picked.path} size={22} />}
        <span className="page-path">{picked.path}</span>
      </div>
      <div className="tabs" role="group" aria-label="Format">
        {snippets.map((s) => <button key={s.title} aria-pressed={snippet?.title === s.title} onClick={() => setSnippet(s)}>{s.title}</button>)}
        <button aria-pressed={!snippet} onClick={() => setSnippet(null)}>{image ? 'Plain image' : 'Plain link'}</button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text !== null) {
            onUse(text, snippet ? { snippet, values } : undefined);
            ref.current?.close();
          }
        }}
      >
        {snippet ? (
          <SnippetInputs snippet={snippet} config={config} values={values} skip={FROM_MEDIA.filter((n) => known[n])} onChange={set} />
        ) : (
          <label className="field">{image ? 'Description, for people who can’t see it' : 'Text of the link'}<input value={values.alt ?? ''} onChange={(e) => set('alt', e.target.value)} /></label>
        )}
        <Result text={text} />
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={text === null}>{action === 'Copy' ? <Copy size={14} /> : <Image size={14} />} {action}</button>
        </div>
      </form>
    </dialog>
  );
}
