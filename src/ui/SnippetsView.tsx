import { Copy, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { choicesOf } from '../core/fields';
import { renderSnippet, snippetDefaults, snippetFields } from '../core/snippets';
import type { Site, SiteConfig, Snippet } from '../core/types';
import { useImages } from './images';

export function SnippetsView({ site }: { site: Site }) {
  const { snippets } = site.config;
  const [open, setOpen] = useState<Snippet | null>(null);
  return (
    <main className="list">
      <div className="list-head"><h1>Snippets</h1></div>
      {snippets.length === 0 ? (
        <p className="hint">This site has no snippets yet. They are set in frontmatter.json, under “frontMatter.content.snippets”.</p>
      ) : (
        <>
          <p className="hint">Insert these while writing, with the puzzle button above the text. Here you can fill one in and copy it.</p>
          <ul className="tiles">
            {snippets.map((s) => (
              <li key={s.title}>
                <button onClick={() => setOpen(s)}>
                  <strong>{s.title}</strong>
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
}

/** Choose a snippet, unless there is only one to choose from, and fill it in. */
export function SnippetDialog({ snippets, config, selection, action, onUse, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [snippet, setSnippet] = useState<Snippet | null>(snippets.length === 1 ? snippets[0] : null);
  const [values, setValues] = useState<Record<string, string>>(() => (snippet ? snippetDefaults(snippet, selection) : {}));
  const [search, setSearch] = useState('');
  const images = useImages();
  useEffect(() => ref.current?.showModal(), []);
  const pick = (s: Snippet) => (setSnippet(s), setValues(snippetDefaults(s, selection)));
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
              <li key={s.title}><button onClick={() => pick(s)}><strong>{s.title}</strong>{s.description && <span className="hint">{s.description}</span>}</button></li>
            ))}
          </ul>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onUse(renderSnippet(snippet, values));
            ref.current?.close();
          }}
        >
          {snippetFields(snippet).map((f) => (
            <label key={f.name} className="field">
              {f.title || f.name}
              {f.type === 'choice' ? (
                <select value={values[f.name]} onChange={(e) => set(f.name, e.target.value)}>
                  <option value="">None</option>
                  {choicesOf(f, config).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              ) : f.single ? (
                <span className="row">
                  <input value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} />
                  {f.name === 'mediaUrl' && images && <button type="button" className="button" onClick={() => images.choose((v) => set(f.name, v))}>Choose</button>}
                </span>
              ) : (
                <textarea rows={3} value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} />
              )}
            </label>
          ))}
          <pre className="result">{renderSnippet(snippet, values)}</pre>
          <div className="row end">
            {snippets.length > 1 && <button type="button" className="button" onClick={() => setSnippet(null)}>Back</button>}
            <button className="button primary">{action === 'Copy' && <Copy size={14} />} {action}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
