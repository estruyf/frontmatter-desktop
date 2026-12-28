// AI help: suggestions for a field, and a chat next to the page. Only in the desktop app,
// where it uses a command-line tool the person has installed and signed in to.

import { Check, Send, Sparkles, Square, X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { readSuggestions, type SuggestInput, suggestPrompt } from '../core/ai';
import { changedLines } from '../core/settings';
import type { Site } from '../core/types';
import { type AiChoices, type AiDiff, type AiEvent, type AiState, type ApiError, askAi, chat, chooseAi, getAi } from './api';
import { Diff } from './Form';

interface Ai {
  state: AiState | null;
  /** A tool is installed, so asking makes sense. */
  ready: boolean;
  reload: (again?: boolean) => void;
}
const AiContext = createContext<Ai>({ state: null, ready: false, reload: () => {} });
export const useAi = () => useContext(AiContext);

export function AiProvider({ on, children }: { on: boolean; children: ReactNode }) {
  const [state, setState] = useState<AiState | null>(null);
  const reload = useCallback((again = false) => void getAi(again).then(setState, () => setState(null)), []);
  useEffect(() => {
    if (on) {
      reload();
    }
  }, [on, reload]);
  return <AiContext value={{ state, ready: on && !!state?.tool, reload }}>{children}</AiContext>;
}

/** Ask for suggestions for one field, and let the person take one. */
export function Suggest({ site, input, onPick, disabled }: { site: Site; input: () => SuggestInput; onPick: (value: string) => void; disabled?: boolean }) {
  const { ready } = useAi();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<string[] | null>(null);
  const [problem, setProblem] = useState('');
  const asked = useRef(0);
  if (!ready) {
    return null;
  }
  const ask = async () => {
    const mine = ++asked.current;
    setBusy(true);
    setProblem('');
    setFound(null);
    try {
      const { text } = await askAi(site, suggestPrompt(input()));
      if (asked.current === mine) {
        const list = readSuggestions(text);
        setFound(list);
        setProblem(list.length === 0 ? 'The tool gave no suggestions. Try again.' : '');
      }
    } catch (e) {
      if (asked.current === mine) {
        setProblem((e as ApiError).message);
      }
    } finally {
      if (asked.current === mine) {
        setBusy(false);
      }
    }
  };
  return (
    <>
      <button type="button" className="ghost hint suggest" disabled={disabled || busy} onClick={() => void ask()}><Sparkles size={14} /> {busy ? 'Thinking…' : 'Suggest'}</button>
      {(found?.length || problem) && (
        <div className="suggestions" role="group" aria-label="Suggestions">
          {problem && <p className="hint bad" role="alert">{problem}</p>}
          {found?.map((s) => (
            <button key={s} type="button" disabled={disabled} onClick={() => (onPick(s), setFound((f) => f?.filter((x) => x !== s) ?? null))}>{s}</button>
          ))}
          <button type="button" className="ghost" aria-label="Close the suggestions" onClick={() => (asked.current++, setFound(null), setProblem(''), setBusy(false))}><X size={14} /></button>
        </div>
      )}
    </>
  );
}

type Turn =
  | { kind: 'tool-text' | 'thought' | 'note' | 'bad'; text: string }
  | { kind: 'me'; text: string; quotes: string[] }
  | { kind: 'tool'; callId: string; title: string; status: string }
  | { kind: 'permission'; requestId: string; title: string; options: Array<{ id: string; name: string; kind: string }>; diffs?: AiDiff[]; answered?: string }
  | ({ kind: 'write'; applied: boolean; taken?: boolean } & AiDiff);

interface ChatProps {
  site: Site;
  path: string;
  /** The page as it is in the editor now. */
  text: () => string | null;
  /** Pieces of the page that the next message is about. */
  quotes: string[];
  onQuotes: (quotes: string[]) => void;
  /** Put a new version of the page in the editor, as an edit that is not saved yet. */
  /** `asked`: the page as the tool got it. Tells whether it was taken over. */
  onApply: (text: string, asked: string | null) => boolean;
  /** The tool changed files in the folder itself. */
  onChanged: () => void;
}

/** A conversation with the AI tool about the page that is open. What it wants to change
 *  comes back as a proposal: nothing is in the page until the person takes it. */
export function ChatPanel({ site, path, text, quotes, onQuotes, onApply, onChanged }: ChatProps) {
  const [id, setId] = useState('');
  const [tool, setTool] = useState('');
  const [models, setModels] = useState<AiChoices | undefined>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const session = useRef('');
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const had = useRef(0);
  useEffect(() => {
    if (quotes.length > had.current) {
      // On a small screen the chat is below the text.
      input.current?.scrollIntoView({ block: 'nearest' });
      input.current?.focus();
    }
    had.current = quotes.length;
  }, [quotes]);

  useEffect(() => () => {
    if (session.current) {
      void chat.close(session.current).catch(() => {});
    }
  }, []);
  useEffect(() => {
    // Follow what is said, but only the conversation moves, not the page next to it.
    const el = log.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns]);

  const take = (events: AiEvent[]) =>
    setTurns((all) => {
      const next = [...all];
      for (const e of events) {
        const last = next[next.length - 1];
        if (e.type === 'text' || e.type === 'thought') {
          const kind = e.type === 'text' ? 'tool-text' : 'thought';
          if (last?.kind === kind) {
            next[next.length - 1] = { kind, text: last.text + e.text };
          } else {
            next.push({ kind, text: e.text });
          }
        } else if (e.type === 'tool') {
          const at = next.findIndex((t) => t.kind === 'tool' && t.callId === e.callId);
          const turn = { kind: 'tool' as const, callId: e.callId, title: e.title, status: e.status };
          if (at >= 0) {
            next[at] = turn;
          } else {
            next.push(turn);
          }
        } else if (e.type === 'permission') {
          next.push({ kind: 'permission', requestId: e.requestId, title: e.title, options: e.options, diffs: e.diffs });
        } else if (e.type === 'write') {
          next.push({ kind: 'write', applied: e.applied, path: e.path, oldText: e.oldText, newText: e.newText });
        } else if (e.type === 'error') {
          next.push({ kind: 'bad', text: e.message });
        } else if (e.type === 'done' && e.stopReason === 'cancelled') {
          next.push({ kind: 'note', text: 'Stopped.' });
        }
      }
      return next;
    });

  /** Follow one answer until the tool is done with it. */
  const follow = async (chatId: string) => {
    let changed = false;
    try {
      for (;;) {
        const got = await chat.events(chatId, after.current);
        if (session.current !== chatId) {
          return;
        }
        after.current = got.next;
        take(got.events);
        setModels(got.models);
        changed ||= got.events.some((e) => e.type === 'write' && e.applied);
        if (!got.busy || got.closed) {
          if (got.closed) {
            // The next message starts another one.
            session.current = '';
            setId('');
          }
          break;
        }
        await new Promise((r) => setTimeout(r, got.events.length > 0 ? 150 : 400));
      }
    } catch (e) {
      setProblem((e as ApiError).message);
      session.current = '';
      setId('');
    } finally {
      setBusy(false);
      if (changed) {
        onChanged();
      }
    }
  };
  /** How far this chat was read, over all its answers. */
  const after = useRef(0);
  const cursor = useRef(0);
  const send = async () => {
    const prompt = typed.trim();
    if (!prompt || busy) {
      return;
    }
    setBusy(true);
    setProblem('');
    setTyped('');
    const about = quotes;
    onQuotes([]);
    const message = about.length > 0 ? `My message is about ${about.length === 1 ? 'this part' : 'these parts'} of the page:\n\n${about.map((q) => `<part>\n${q}\n</part>`).join('\n\n')}\n\n${prompt}` : prompt;
    setTurns((all) => [...all, { kind: 'me', text: prompt, quotes: about }]);
    const ask = async () => {
      let chatId = session.current;
      if (!chatId) {
        const opened = await chat.open(site);
        chatId = session.current = opened.id;
        cursor.current = 0;
        after.current = 0;
        setId(opened.id);
        setTool(opened.tool);
        setModels(opened.models);
      }
      // The first message says which page this is about; the tool reads it through the app.
      const first = cursor.current++ === 0;
      await chat.send(chatId, first ? `I am editing the page “${path}” of my website. Read that file when you need its text. When I ask for a change to it, write the whole changed file; I review every change before it is kept.\n\n${message}` : message, path, text() ?? '');
      void follow(chatId);
    };
    try {
      try {
        await ask();
      } catch (e) {
        if (!session.current || (e as ApiError).status !== 404) {
          throw e;
        }
        // It was closed after a while without a message.
        session.current = '';
        setTurns((all) => [...all.slice(0, -1), { kind: 'note', text: 'The chat had ended, so this is a new one. The tool does not know what was said before.' }, ...all.slice(-1)]);
        await ask();
      }
    } catch (e) {
      setProblem((e as ApiError).message);
      setTurns((all) => all.slice(0, -1));
      setTyped(prompt);
      onQuotes(about);
      setBusy(false);
    }
  };
  const answer = (requestId: string, optionId: string | null, name: string) => {
    setTurns((all) => all.map((t) => (t.kind === 'permission' && t.requestId === requestId ? { ...t, answered: name } : t)));
    void chat.answer(session.current, requestId, optionId).catch((e: ApiError) => setProblem(e.message));
  };

  return (
    <div className="chat" role="group" aria-label="Chat">
      <div ref={log} className="chat-log" role="log" tabIndex={0} aria-live="polite">
        {turns.length === 0 && <p className="hint">Ask for a change to this page, or a question about it. Changes come back as a proposal you can take or leave.</p>}
        {turns.map((t, i) => {
          if (t.kind === 'tool') {
            return <p key={i} className="hint chat-tool">{t.status === 'completed' ? <Check size={13} /> : t.status === 'failed' ? <X size={13} /> : '…'} {t.title}</p>;
          }
          if (t.kind === 'permission') {
            return (
              <div key={i} className="sheet chat-card" role="group" aria-label="Permission">
                <p>The tool asks: <strong>{t.title}</strong></p>
                {t.diffs?.map((d) => <Proposal key={d.path} diff={d} />)}
                {t.answered ? <p className="hint">{t.answered}</p> : (
                  <div className="row wrap">
                    {t.options.map((o) => <button key={o.id} type="button" className={`button ${o.kind.startsWith('allow') ? '' : 'quiet'}`} onClick={() => answer(t.requestId, o.id, o.name)}>{o.name}</button>)}
                  </div>
                )}
              </div>
            );
          }
          if (t.kind === 'write') {
            const mine = t.path === path;
            return (
              <div key={i} className="sheet chat-card" role="group" aria-label={`Change to ${t.path}`}>
                <p className="page-path">{t.path}</p>
                <Proposal diff={t} />
                {t.applied ? <p className="hint">The tool changed this file in the folder.</p> : t.taken ? <p className="hint">In the page now. Save to keep it.</p> : mine ? (
                  <div className="row">
                    <button type="button" className="button primary" onClick={() => onApply(t.newText, t.oldText ?? null) && setTurns((all) => all.map((x, n) => (n === i ? { ...t, taken: true } : x)))}>Use this</button>
                  </div>
                ) : <p className="hint">This is another file than the page that is open, so it is not changed from here.</p>}
              </div>
            );
          }
          if (t.kind === 'me') {
            return <div key={i} className="chat-me">{t.quotes.map((q) => <blockquote key={q}>{q}</blockquote>)}<p>{t.text}</p></div>;
          }
          return <p key={i} className={`chat-${t.kind}`}>{t.text}</p>;
        })}
        {busy && <p className="hint" role="status">Working…</p>}
        {problem && <p className="notice bad" role="alert">{problem}</p>}
      </div>
      <form className="chat-ask" onSubmit={(e) => (e.preventDefault(), void send())}>
        {quotes.length > 0 && (
          <ul className="chat-quotes" aria-label="About">
            {quotes.map((q) => <li key={q}><span title={q}>{q}</span><button type="button" className="ghost" aria-label="Leave this out" onClick={() => onQuotes(quotes.filter((x) => x !== q))}><X size={14} /></button></li>)}
          </ul>
        )}
        <textarea ref={input} aria-label="Message" rows={2} value={typed} placeholder={quotes.length > 0 ? 'What should happen with this?' : 'Ask for a change…'} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void send())} />
        <div className="row">
          <span className="hint grow" title={tool}>{tool}</span>
          {id && models && models.options.length > 1 && (
            <select aria-label="Model" value={models.current ?? ''} disabled={busy} onChange={(e) => void chat.model(id, e.target.value).then(() => setModels({ ...models, current: e.target.value }), () => {})}>
              {models.options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
          {busy
            ? <button type="button" className="button" onClick={() => void chat.cancel(session.current).catch(() => {})}><Square size={14} /> Stop</button>
            : <button className="button primary" disabled={!typed.trim()}><Send size={14} /> Send</button>}
        </div>
      </form>
    </div>
  );
}

function Proposal({ diff }: { diff: AiDiff }) {
  const lines = changedLines(diff.oldText ?? '', diff.newText);
  return lines.length > 0 ? <Diff lines={lines.slice(0, 200)} /> : <p className="hint">No lines change.</p>;
}

/** Which tool does the work. Kept for this computer, not in the site's settings. */
export function AiSettings() {
  const { state, reload } = useAi();
  // Shown at once, while the choice is being kept.
  const [picked, setPicked] = useState('');
  const [problem, setProblem] = useState('');
  if (!state) {
    return <p className="hint" role="status">Looking for AI tools…</p>;
  }
  const tool = picked || state.tool;
  const choose = (id: string, model: string) => {
    setPicked(id);
    setProblem('');
    chooseAi(id, model).then(() => reload(), (e: ApiError) => (setPicked(''), setProblem(e.message)));
  };
  return (
    <section className="sheet entry stack" aria-label="AI assistant">
      <p className="hint">Suggestions and the chat next to a page use an AI tool that is installed on this computer, with the account you are signed in to there. This app holds no key, and this choice is kept on this computer only.</p>
      <div className="options" role="radiogroup" aria-label="Tool">
        {state.tools.map((t) => (
          <label key={t.id}>
            <input type="radio" name="ai-tool" checked={tool === t.id} disabled={!t.found} onChange={() => choose(t.id, '')} />
            <strong>{t.name}</strong>
            <span className="hint">{t.found ? (t.version ? `Version ${t.version}` : 'Installed') : 'Not installed'}</span>
          </label>
        ))}
      </div>
      {problem && <p className="notice bad" role="alert">{problem}</p>}
      {tool && (
        <label className="field">Model<input key={`${tool} ${state.model}`} defaultValue={state.model} placeholder="The tool’s own choice" onBlur={(e) => e.target.value !== state.model && choose(tool, e.target.value.trim())} /><span className="hint">Leave empty unless you want a certain one. The chat lets you pick from what the tool offers.</span></label>
      )}
      {!tool && <p className="notice">No tool was found. Install Claude Code, GitHub Copilot CLI, Gemini CLI or Antigravity, sign in to it in a terminal once, and look again.</p>}
      <div className="row"><button type="button" className="button" onClick={() => reload(true)}>Look again</button></div>
    </section>
  );
}
