// Make a page in another language: translated by the AI tool, or to translate by hand.

import { Languages } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { folderFor } from '../core/config';
import { translationsOf } from '../core/move';
import { readTranslation, startTranslation, translatePrompt } from '../core/translate';
import type { Site } from '../core/types';
import { useAi } from './ai';
import { askAi } from './api';

interface Props {
  site: Site;
  /** The page to translate, and where the other one goes. */
  path: string;
  title: string;
  to: string;
  /** The page as it is now, with what is not saved yet. */
  read: () => Promise<string>;
  onCreate: (path: string, text: string) => void;
  onClose: () => void;
}

export function Translate({ site, path, title, to, read, onCreate, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const ai = useAi();
  const [how, setHow] = useState<'ai' | 'copy' | 'empty' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const closed = useRef(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => {
    closed.current = false;
    ref.current?.showModal();
    return () => {
      closed.current = true;
      stop.current?.abort();
    };
  }, []);
  const from = folderFor(path, site.config)?.locale ?? '';
  const other = translationsOf(path, site.config).find((t) => t.path === to);
  const chosen = how ?? (ai.ready ? 'ai' : 'copy');
  if (!other) {
    return null;
  }
  const make = async () => {
    setBusy(true);
    setError('');
    try {
      const page = { text: await read(), path, to, config: site.config, media: site.media.map((m) => m.path) };
      let text: string;
      if (chosen === 'ai') {
        stop.current = new AbortController();
        const answer = await askAi(site, translatePrompt(page, { from, to: other.locale }), true, stop.current.signal);
        text = readTranslation(answer.text, page);
      } else {
        text = startTranslation(page, chosen === 'empty');
      }
      if (!closed.current) {
        onCreate(to, text);
      }
    } catch (e) {
      if (!closed.current) {
        setError((e as Error).message);
        setBusy(false);
      }
    }
  };
  const ways = [
    ...(ai.ready ? [{ id: 'ai' as const, label: 'Translate it with AI', hint: 'You read it over next to the original.' }] : []),
    { id: 'copy' as const, label: 'Start with the original text', hint: 'And write over it.' },
    { id: 'empty' as const, label: 'Start with an empty text', hint: 'Only the details are copied.' },
  ];
  return (
    <dialog ref={ref} className="translate" onClose={onClose} aria-label={`Translate to ${other.locale}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <h2>Translate “{title}” to {other.locale}</h2>
        <fieldset className="plain stack tight" disabled={busy}>
          <legend className="visually-hidden">How to start</legend>
          {ways.map((w) => (
            <label key={w.id} className="way">
              <input type="radio" name="how" checked={chosen === w.id} onChange={() => setHow(w.id)} />
              <span><strong>{w.label}</strong><span className="hint">{w.hint}</span></span>
            </label>
          ))}
        </fieldset>
        {site.local && !ai.ready && <p className="hint">With an AI tool, it can be translated for you. Set one up under Site settings, “AI assistant”.</p>}
        <p className="hint">It goes in <code>{to}</code></p>
        {busy && chosen === 'ai' && <p role="status" className="row"><Languages size={16} aria-hidden /> Translating. A long page can take a few minutes.</p>}
        {error && <p className="notice bad" role="alert">{error}</p>}
        <div className="row end">
          <button type="button" className="button" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="button primary" disabled={busy} autoFocus>{busy ? 'Working…' : chosen === 'ai' ? 'Translate' : 'Start writing'}</button>
        </div>
      </form>
    </dialog>
  );
}
