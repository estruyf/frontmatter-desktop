import { Copy, Film, Image, Pencil, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { choicesOf } from '../core/fields';
import { imageMarkdown } from '../core/media';
import { basename, isVideo } from '../core/paths';
import { FROM_MEDIA, mediaSnippetFor, tryRender, snippetDefaults, snippetFields } from '../core/snippets';
import type { Site, SiteConfig, Snippet } from '../core/types';
import { type Picked, useImages } from './images';

export function SnippetsView({ site, onChange }: { site: Site; onChange: () => void }) {
  const { snippets } = site.config;
  const [open, setOpen] = useState<Snippet | null>(null);
  return (
    <main className="list">
      <div className="list-head"><h1>Snippets</h1>{snippets.length > 0 && <button className="button" onClick={onChange}><Pencil size={15} aria-hidden /> Change or add</button>}</div>
      {snippets.length === 0 ? (
        <div className="empty-list"><p>A snippet is a piece of text you use often, such as a quote or a video. You make it once, and fill it in while you write.</p><button className="button primary" onClick={onChange}>Make your first snippet</button></div>
      ) : (
        <>
          <p className="hint">Pieces of text you use often. Insert them with the button above the text of a page, or choose one here to fill it in and copy it.</p>
          <ul className="tiles">
            {snippets.map((s) => (
              <li key={s.title}>
                <button onClick={() => setOpen(s)}>
                  <Name snippet={s} />
                  {s.description && <span className="hint">{s.description}</span>}
                  <code>{s.body}</code>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open && <SnippetDialog snippets={[open]} config={site.config} selection="" action="Copy" onClose={() => setOpen(null)} onUse={(text) => void navigator.clipboard.writeText(text)} />}
    </main>
  );
}

interface DialogProps {
  snippets: Snippet[];
  config: SiteConfig;
  selection: string;
  action: string;
  onUse: (text: string) => void;
  onClose: () => void;
  /** Choose an image first, for a snippet that is about one. */
  onMedia?: (snippet: Snippet) => void;
}

/** Choose a snippet, unless there is only one to choose from, and fill it in. */
export function SnippetDialog({ snippets, config, selection, action, onUse, onClose, onMedia }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [snippet, setSnippet] = useState<Snippet | null>(snippets.length === 1 ? snippets[0] : null);
  const [values, setValues] = useState<Record<string, string>>(() => (snippet ? snippetDefaults(snippet, selection) : {}));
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

  return (
    <dialog ref={ref} className="media" onClose={onClose} aria-label={snippet?.title ?? 'Insert a snippet'}>
      <div className="row">
        <h2 className="grow">{snippet?.title ?? 'Insert a snippet'}</h2>
        <button className="ghost" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
      </div>
      {!snippet ? (
        <>
          <input type="search" aria-label="Search snippets" placeholder="Search snippets" value={search} onChange={(e) => setSearch(e.target.value)} />
          <ul className="tiles">
            {snippets.filter((s) => `${s.title} ${s.description ?? ''}`.toLowerCase().includes(search.toLowerCase())).map((s) => (
              <li key={s.title}><button onClick={() => pick(s)}><Name snippet={s} />{s.description && <span className="hint">{s.description}</span>}</button></li>
            ))}
          </ul>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (text !== null) {
              onUse(text);
              ref.current?.close();
            }
          }}
        >
          <SnippetInputs snippet={snippet} config={config} values={values} onChange={set} />
          <Result text={text} />
          <div className="row end">
            {snippets.length > 1 && <button type="button" className="button" onClick={() => setSnippet(null)}>Back</button>}
            <button className="button primary" disabled={text === null}>{action === 'Copy' && <Copy size={14} />} {action}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

const Result = ({ text }: { text: string | null }) => text === null ? <p className="notice bad" role="alert">A placeholder in this snippet is not closed. Correct it with “Change or add” on the Snippets screen.</p> : <pre className="result">{text}</pre>;

const Name = ({ snippet }: { snippet: Snippet }) => (
  <strong className="row">{snippet.title}{snippet.isMediaSnippet && <span className="pill">For media</span>}</strong>
);

function SnippetInputs({ snippet, config, values, skip = [], onChange }: { snippet: Snippet; config: SiteConfig; values: Record<string, string>; skip?: string[]; onChange: (name: string, value: string) => void }) {
  const images = useImages();
  return snippetFields(snippet).filter((f) => !skip.includes(f.name)).map((f) => (
    <label key={f.name} className="field">
      {f.title || f.name}
      {f.type === 'choice' ? (
        <select value={values[f.name]} onChange={(e) => onChange(f.name, e.target.value)}>
          <option value="">None</option>
          {choicesOf(f, config).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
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
  onUse: (text: string) => void;
  onClose: () => void;
}

/** How an image or video goes into the text: with one of the site's snippets, or as Markdown. */
export function MediaInsert({ picked, snippets, config, preferred, selection = '', action, onUse, onClose }: MediaInsertProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const video = isVideo(picked.path);
  const { title = '', alt = '', caption = '' } = picked.meta ?? {};
  const [snippet, setSnippet] = useState<Snippet | null>(() => preferred ?? mediaSnippetFor(snippets, video) ?? null);
  // Shared by all formats, so that switching keeps what was typed.
  const [given, setGiven] = useState<Record<string, string>>({});
  const [size, setSize] = useState({ mediaWidth: '', mediaHeight: '' });
  useEffect(() => ref.current?.showModal(), []);
  const known: Record<string, string> = { mediaUrl: picked.value.replace(/ /g, '%20'), filename: basename(picked.path), ...size, title, alt, caption };
  const values: Record<string, string> = { ...(snippet ? snippetDefaults(snippet, selection) : { alt }), ...Object.fromEntries(Object.entries(known).filter(([, v]) => v)), ...given };
  const text = snippet ? tryRender(snippet, values) : video ? `[${values.alt || known.filename}](${known.mediaUrl})` : imageMarkdown(picked.value, values.alt);
  const set = (name: string, value: string) => setGiven((g) => ({ ...g, [name]: value }));

  return (
    <dialog ref={ref} className="media insert" onClose={onClose} aria-label={video ? 'Add this video' : 'Add this image'}>
      <h2>{video ? 'Add this video' : 'Add this image'}</h2>
      <div className="row">
        {video ? <Film size={22} /> : <img src={picked.url} alt="" onLoad={(e) => setSize({ mediaWidth: String(e.currentTarget.naturalWidth), mediaHeight: String(e.currentTarget.naturalHeight) })} />}
        <span className="page-path">{picked.path}</span>
      </div>
      <div className="tabs" role="group" aria-label="Format">
        {snippets.map((s) => <button key={s.title} aria-pressed={snippet?.title === s.title} onClick={() => setSnippet(s)}>{s.title}</button>)}
        <button aria-pressed={!snippet} onClick={() => setSnippet(null)}>{video ? 'Plain link' : 'Plain image'}</button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text !== null) {
            onUse(text);
            ref.current?.close();
          }
        }}
      >
        {snippet ? (
          <SnippetInputs snippet={snippet} config={config} values={values} skip={FROM_MEDIA.filter((n) => known[n])} onChange={set} />
        ) : (
          <label className="field">{video ? 'Text of the link' : 'Description, for people who can’t see it'}<input value={values.alt ?? ''} onChange={(e) => set('alt', e.target.value)} /></label>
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
