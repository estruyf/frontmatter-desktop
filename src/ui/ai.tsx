// AI help: suggestions for a field, and a chat next to the page. It uses a command-line tool the person has installed and signed in to.

import { ArrowLeft, Check, History, Send, Sparkles, Square, SquarePen, Trash2, X } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ago } from '../core/ago';
import { isBold, readSuggestions, type SuggestInput, suggestPrompt } from '../core/ai';
import { changedLines } from '../core/settings';
import type { Site } from '../core/types';
import { AiPicker, AiSelect, listOf, useOffers } from './AiPicker';
import { type AiDiff, type AiEvent, type AiKind, type AiOffers, type AiState, type ApiError, askAi, chat, chats, chooseAi, getAi, getOffers, type KeptChat } from './api';
import { Confirm } from './Confirm';
import { Diff } from './Form';
import { QuoteButton, selectedIn } from './Quote';
import { Said } from './Said';

interface Ai {
  state: AiState | null;
  /** A tool is installed, so asking makes sense. */
  ready: boolean;
  reload: (again?: boolean) => void;
  /** What the tool lets someone choose, or why that is not known. null: not asked, or not known yet. */
  offers: { found?: AiOffers; problem?: string } | null;
  /** Ask for it, for the tool and model that are chosen now. */
  load: () => void;
  choose: (choice: Partial<Record<AiKind | 'tool', string>>) => void;
  /** Why a choice could not be kept. */
  problem: string;
}
const AiContext = createContext<Ai>({ state: null, ready: false, reload: () => {}, offers: null, load: () => {}, choose: () => {}, problem: '' });
export const useAi = () => useContext(AiContext);

export function AiProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AiState | null>(null);
  const reload = useCallback((again = false) => void getAi(again).then(setState, () => setState(null)), []);
  useEffect(() => reload(), [reload]);
  const [offers, setOffers] = useState<Ai['offers']>(null);
  const [problem, setProblem] = useState('');
  const asked = useRef(0);
  const chosen = useRef(0);
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  const load = useCallback(() => {
    const mine = ++asked.current;
    // Not before a choice is kept: it is about the tool and model that are chosen then.
    keeping.current.then(getOffers).then((found) => mine === asked.current && setOffers({ found }), (e: ApiError) => mine === asked.current && setOffers({ problem: e.message }));
  }, []);
  const choose = useCallback((choice: Partial<Record<AiKind | 'tool', string>>) => {
    setProblem('');
    if (choice.tool) {
      // Another tool has other models.
      asked.current++;
      setOffers(null);
    }
    const { tool, ...rest } = choice;
    // Shown at once, while it is being kept. Only the last answer counts.
    const mine = ++chosen.current;
    setState((s) => s && { ...s, tool: tool ?? s.tool, chosen: { ...(tool ? {} : s.chosen), ...rest } });
    const show = () => getAi().then((s) => void (mine === chosen.current && setState(s)));
    const kept = keeping.current.then(() => chooseAi(choice));
    keeping.current = kept.catch(() => {});
    kept.then(show).catch((e: ApiError) => (setProblem(e.message), show().catch(() => {})));
  }, []);
  return <AiContext value={{ state, ready: !!state?.tool, reload, offers, load, choose, problem }}>{children}</AiContext>;
}

/** Ask for suggestions for one field, and let the person take one. */
export function Suggest({ site, what, many, own, input, onPick, disabled }: { site: Site; /** What it gives, as in “Suggest titles”. */ what: string; /** The field takes more than one, so the others stay after a pick. */ many: boolean; /** The site's own buttons for this field, on the same row. */ own?: ReactNode; input: () => SuggestInput; onPick: (value: string) => void; disabled?: boolean }) {
  const { ready } = useAi();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<string[] | null>(null);
  const [problem, setProblem] = useState('');
  const asked = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  if (!ready) {
    return own ? <div className="row wrap field-actions">{own}</div> : null;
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
  const close = () => {
    asked.current++;
    setFound(null);
    setProblem('');
    setBusy(false);
    // What had the focus goes away.
    button.current?.focus();
  };
  const pick = (value: string) => {
    onPick(value);
    const left = many ? (found ?? []).filter((x) => x !== value) : [];
    if (left.length > 0) {
      setFound(left);
    } else {
      close();
    }
  };
  return (
    <>
      <div className="row wrap field-actions">
        <button ref={button} type="button" className="ghost hint suggest" title="Shows a few to choose from. Nothing changes until you pick one." disabled={disabled || busy} onClick={() => void ask()}><Sparkles size={14} aria-hidden /> {busy ? 'Thinking…' : `Suggest ${what} with AI`}</button>
        {own}
      </div>
      {(found?.length || problem) && (
        <div className="suggestions" role="group" aria-label="Suggestions">
          <div className="row">
            <strong className="grow">{problem ? 'No suggestions' : many ? 'Click the ones you want' : 'Click the one you want'}</strong>
            <button type="button" className="ghost" aria-label="Close the suggestions" title="Close" onClick={close}><X size={16} aria-hidden /></button>
          </div>
          {problem && <p className="hint bad" role="alert">{problem}</p>}
          {!!found?.length && <div className="row wrap">{found.map((s) => <button key={s} type="button" className="suggestion" disabled={disabled} onClick={() => pick(s)}>{s}</button>)}</div>}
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

/** A chat as it was left: the tool no longer waits for an answer, and its steps are over. */
const settled = (turns: Turn[]): Turn[] =>
  turns.map((t) => (t.kind === 'permission' && !t.answered ? { ...t, answered: 'Not answered.' } : t.kind === 'tool' ? { ...t, callId: '', status: t.status === 'completed' ? t.status : 'failed' } : t));
/** How often a chat is kept while the tool is answering. */
const KEEP_MS = 2000;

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
  /** What can be chosen in the chat that runs. Before that, it is what the tool offers. */
  const [live, setLive] = useState<AiOffers | null>(null);
  /** For the next chat, when it is not the usual one. */
  const [bold, setBold] = useState('');
  const { state, offers, choose: keep, problem: notKept } = useAi();
  const toolId = useRef('');
  useOffers();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const session = useRef('');
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const had = useRef(0);
  /** Pieces of this conversation that the next message is about. */
  const [replies, setReplies] = useState<string[]>([]);
  const quoted = quotes.length + replies.length;
  /** The chats from before, while they are looked at. */
  const [earlier, setEarlier] = useState<KeptChat[] | null>(null);
  useEffect(() => {
    if (quoted > had.current) {
      if (earlier) {
        // To ask about these words, the box to type in has to be there. This runs again then.
        setEarlier(null);
        return;
      }
      // On a small screen the chat is below the text.
      input.current?.scrollIntoView({ block: 'nearest' });
      input.current?.focus();
    }
    had.current = quoted;
  }, [quoted, earlier]);

  /** What this chat is kept as, on this computer. */
  const key = useRef('');
  const kept = useRef<Turn[]>(turns);
  const latest = useRef(turns);
  latest.current = turns;
  /** One after the other, so that an older one is never kept over a newer one. */
  const keeping = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef(0);
  const keepChat = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    const now = latest.current;
    if (now === kept.current || !now.some((t) => t.kind === 'me')) {
      return;
    }
    kept.current = now;
    key.current ||= crypto.randomUUID();
    const [as, running] = [key.current, session.current];
    keeping.current = keeping.current.then(() => chats.keep(site, as, running, path, now)).catch((e: ApiError) => setProblem(`This chat could not be kept. ${e.message}`));
  };
  useEffect(() => {
    if (!busy) {
      keepChat();
    } else if (session.current && !timer.current) {
      timer.current = window.setTimeout(keepChat, KEEP_MS);
    }
  }, [turns, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Ends the chat that runs, once it is kept. */
  const end = () => {
    keepChat();
    const running = session.current;
    session.current = '';
    if (running) {
      void keeping.current.then(() => chat.close(running)).catch(() => {});
    }
  };
  useEffect(() => end, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Starts with nothing, or with what was said in a chat from before. */
  const begin = (as = '', said: Turn[] = []) => {
    end();
    key.current = as;
    kept.current = said;
    setTurns(said);
    setId('');
    setLive(null);
    setBold('');
    setReplies([]);
    setProblem('');
  };
  const [removing, setRemoving] = useState<KeptChat | null>(null);
  const showEarlier = () => {
    setProblem('');
    void keeping.current.then(() => chats.list(site)).then(setEarlier, (e: ApiError) => setProblem(e.message));
  };
  const goOn = (one: KeptChat) => {
    if (one.key === key.current) {
      setEarlier(null);
      return;
    }
    setProblem('');
    chats.read<Turn>(site, one.key).then((found) => (begin(found.key, settled(found.turns)), setEarlier(null)), (e: ApiError) => setProblem(e.message));
  };
  useEffect(() => {
    // Follow what is said, but only the conversation moves, not the page next to it.
    const el = log.current;
    // Nor while someone has words selected in it.
    if (el && !selectedIn(el)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns, earlier]);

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
        setLive({ models: got.models, modes: got.modes, levels: got.levels });
        changed ||= got.events.some((e) => e.type === 'write' && e.applied);
        if (!got.busy || got.closed) {
          if (got.closed) {
            // The next message starts another one.
            session.current = '';
            setId('');
            setLive(null);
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
      // In such a mode it can have changed files without telling the app.
      if (changed || mayChange.current) {
        onChanged();
      }
    }
  };
  /** How far this chat was read, over all its answers. */
  const after = useRef(0);
  const cursor = useRef(0);
  const mayChange = useRef(false);
  const send = async () => {
    const prompt = typed.trim();
    if (!prompt || busy) {
      return;
    }
    setBusy(true);
    setProblem('');
    setTyped('');
    const [about, said] = [quotes, replies];
    onQuotes([]);
    setReplies([]);
    const parts = (list: string[], of: string) => (list.length > 0 ? `My message is about ${list.length === 1 ? 'this part' : 'these parts'} of ${of}:\n\n${list.map((q) => `<part>\n${q}\n</part>`).join('\n\n')}\n\n` : '');
    const message = `${parts(about, 'the page')}${parts(said, 'our conversation')}${prompt}`;
    setTurns((all) => [...all, { kind: 'me', text: prompt, quotes: [...about, ...said] }]);
    const ask = async () => {
      let chatId = session.current;
      if (!chatId) {
        // What was said before goes along, also when the chat was closed after a while.
        const goesOn = turns.length > 0 && !!key.current;
        if (goesOn) {
          await keeping.current;
          setTurns(settled);
        }
        const opened = await chat.open(site, bold || undefined, goesOn ? key.current : undefined);
        chatId = session.current = opened.id;
        cursor.current = 0;
        after.current = 0;
        setId(opened.id);
        setTool(opened.tool);
        toolId.current = opened.toolId;
        setLive(opened);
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
        await ask();
      }
    } catch (e) {
      setProblem((e as ApiError).message);
      setTurns((all) => all.slice(0, -1));
      setTyped(prompt);
      onQuotes(about);
      setReplies(said);
      setBusy(false);
    }
  };
  const has = live ?? offers?.found;
  const toolName = (id && tool) || state?.tools.find((t) => t.id === state.tool)?.name || 'AI';
  const valueOf = (kind: AiKind) => (live ? undefined : kind === 'mode' ? bold || state?.chosen.mode : kind === 'model' ? state?.chosen.model : state?.chosen.level);
  const choose = (kind: AiKind, value: string) => {
    const option = has?.[listOf(kind)]?.options.find((o) => o.id === value);
    const daring = kind === 'mode' && !!option && isBold(option);
    setProblem('');
    if (kind === 'mode') {
      setBold(daring ? value : '');
    }
    if (session.current) {
      chat.choose(session.current, kind, value).then(setLive, (e: ApiError) => setProblem(e.message));
    }
    // Also for the next chat, but not to do things without asking.
    if (!daring && (!session.current || toolId.current === state?.tool)) {
      keep({ [kind]: value });
    }
  };
  const modeNow = has?.modes?.options.find((o) => o.id === (valueOf('mode') || has.modes!.current));
  const daring = !!modeNow && isBold(modeNow);
  mayChange.current = daring;
  const answer = (requestId: string, optionId: string | null, name: string) => {
    setTurns((all) => all.map((t) => (t.kind === 'permission' && t.requestId === requestId ? { ...t, answered: name } : t)));
    void chat.answer(session.current, requestId, optionId).catch((e: ApiError) => setProblem(e.message));
  };

  if (earlier) {
    const parts = [{ name: 'This page', list: earlier.filter((c) => c.path === path) }, { name: 'Other pages', list: earlier.filter((c) => c.path !== path) }];
    return (
      <div className="chat" role="group" aria-label="Earlier chats">
        <div className="chat-head"><button type="button" className="ghost" onClick={() => setEarlier(null)}><ArrowLeft size={15} aria-hidden /> Back</button></div>
        <div className="chat-log">
          {problem && <p className="notice bad" role="alert">{problem}</p>}
          {earlier.length === 0 && <p className="hint">No chats yet. What you ask the assistant is kept here, on this computer.</p>}
          {parts.map(({ name, list }) => list.length > 0 && (
            <section key={name} aria-label={name}>
              <h3>{name}</h3>
              <ul className="chat-earlier">
                {list.map((c) => (
                  <li key={c.key}>
                    <button type="button" className="ghost grow" aria-current={c.key === key.current || undefined} onClick={() => goOn(c)}>
                      <span title={c.title}>{c.title}</span>
                      <span className="hint" title={new Date(c.at).toLocaleString()}>{[c.key === key.current ? 'Open now' : ago(c.at), c.tool, c.path !== path && c.path].filter(Boolean).join(' · ')}</span>
                    </button>
                    <button type="button" className="ghost" aria-label={`Delete “${c.title}”`} title="Delete" onClick={() => setRemoving(c)}><Trash2 size={15} aria-hidden /></button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {removing && (
          <Confirm title="Delete this chat?" action="Delete" onClose={() => setRemoving(null)} onConfirm={async () => {
            await keeping.current;
            await chats.remove(site, removing.key);
            if (removing.key === key.current) {
              // Nothing of it is to be kept again.
              kept.current = latest.current;
              begin();
            }
            setEarlier(await chats.list(site));
          }}>
            <p>“{removing.title}” goes from this app. Your pages stay as they are, and so does what the AI tool keeps of it itself.</p>
          </Confirm>
        )}
      </div>
    );
  }
  return (
    <div className="chat" role="group" aria-label="Chat">
      <div className="chat-head">
        <button type="button" className="ghost" disabled={busy} title={busy ? 'Wait for the answer, or stop it first' : 'Look at a chat from before, or go on with it'} onClick={showEarlier}><History size={15} aria-hidden /> Earlier chats</button>
        <button type="button" className="ghost" disabled={busy || turns.length === 0} title={busy ? 'Wait for the answer, or stop it first' : 'Start again with nothing. This chat stays under Earlier chats.'} onClick={() => begin()}><SquarePen size={15} aria-hidden /> New chat</button>
      </div>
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
            return <div key={i} className="chat-me">{t.quotes.map((q, n) => <blockquote key={n}>{q}</blockquote>)}<p>{t.text}</p></div>;
          }
          if (t.kind === 'tool-text' || t.kind === 'thought') {
            return <Said key={i} html className={`chat-${t.kind}`} text={t.text} />;
          }
          return <p key={i} className={`chat-${t.kind}`}>{t.text}</p>;
        })}
        {busy && <p className="hint" role="status">Working…</p>}
        {problem && <p className="notice bad" role="alert">{problem}</p>}
      </div>
      <QuoteButton within={log} onQuote={(text) => setReplies((all) => (all.includes(text) ? all : [...all, text]))} />
      <form className="chat-ask" onSubmit={(e) => (e.preventDefault(), void send())}>
        {quoted > 0 && (
          <ul className="chat-quotes" aria-label="About">
            {[{ of: 'page', list: quotes, set: onQuotes }, { of: 'chat', list: replies, set: setReplies }].flatMap(({ of, list, set }) => list.map((q) => (
              <li key={`${of} ${q}`}><span title={q}>{q}</span><button type="button" className="ghost" aria-label="Leave this out" onClick={() => set(list.filter((x) => x !== q))}><X size={14} /></button></li>
            )))}
          </ul>
        )}
        {daring && <p className="notice" role="note">In “{modeNow.name}” the tool can change files and run commands without asking you first. This is only for this chat.</p>}
        {(notKept || (!id && offers?.problem)) && <p className="hint bad" role="alert">{notKept || offers?.problem}</p>}
        <div className="chat-box">
          <textarea ref={input} aria-label="Message" rows={2} value={typed} placeholder={quoted > 0 ? 'What should happen with this?' : `Ask ${toolName} for a change…`} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void send())} />
          <div className="chat-bar">
            {!has && !offers?.problem && <span className="hint">Looking for models…</span>}
            {(['model', 'level', 'mode'] as const).map((kind) => <AiSelect key={kind} plain kind={kind} choices={has?.[listOf(kind)]} value={valueOf(kind)} disabled={busy} onChoose={(v) => choose(kind, v)} />)}
            {busy
              ? <button type="button" className="button" aria-label="Stop" title="Stop" onClick={() => void chat.cancel(session.current).catch(() => {})}><Square size={15} /></button>
              : <button className="button primary" aria-label="Send" title="Send (Enter)" disabled={!typed.trim()}><Send size={16} /></button>}
          </div>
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
  const { state, reload, choose } = useAi();
  if (!state) {
    return <p className="hint" role="status">Looking for AI tools…</p>;
  }
  return (
    <section className="sheet entry stack" aria-label="AI assistant">
      <p className="hint">Suggestions and the chat next to a page use an AI tool that is installed on this computer, with the account you are signed in to there. This app holds no key, and this choice is kept on this computer only.</p>
      <div className="options" role="radiogroup" aria-label="Tool">
        {state.tools.map((t) => (
          <label key={t.id}>
            <input type="radio" name="ai-tool" checked={state.tool === t.id} disabled={!t.found} onChange={() => choose({ tool: t.id })} />
            <strong>{t.name}</strong>
            <span className="hint">{t.found ? (t.version ? `Version ${t.version}` : 'Installed') : 'Not installed'}</span>
          </label>
        ))}
      </div>
      {state.tool && (
        <>
          <AiPicker tools={false} mode />
          <p className="hint">This is what suggestions and new chats start with. The mode is for the chat: a suggestion only ever answers. You can change all of it in the chat too.</p>
          <details>
            <summary>A model that is not in the list</summary>
            <label className="field">Name of the model<input key={`${state.tool} ${state.chosen.model}`} defaultValue={state.chosen.model} placeholder="The tool’s own choice" onBlur={(e) => e.target.value.trim() !== (state.chosen.model ?? '') && choose({ model: e.target.value.trim() })} /><span className="hint">As the tool writes it. Empty is the tool’s own choice.</span></label>
          </details>
        </>
      )}
      {!state.tool && <p className="notice">No tool was found. Install Claude Code, GitHub Copilot CLI, Gemini CLI or Antigravity, sign in to it in a terminal once, and look again.</p>}
      <div className="row"><button type="button" className="button" onClick={() => reload(true)}>Look again</button></div>
    </section>
  );
}
