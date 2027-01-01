// AI help through the tools on this computer: a one-off question (`ask`) and chats that the
// editor follows by polling, like it does for script jobs. A tool never changes a file through
// this module: what it wants to write becomes a `write` event for the person to accept.

import { randomBytes } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { AcpConnection, AcpError, type AcpHandlers, AcpRefusal, type AiConnection, AUTH_REQUIRED, type ChoiceKind, refusal, sessionChoices, type SpawnFn } from './acpConnection';
import type { AcpPermissionOutcome, AcpPermissionRequest, AcpSessionResponse, AcpSessionUpdate, AcpToolCall } from './acpTypes';
import { ClaudeConnection } from './claude';
import { findOnPath, toolEnv, type AiToolSpec } from './tools';

export interface AiDiff {
  path: string;
  /** Null for a file that isn't there yet. */
  oldText: string | null;
  newText: string;
}

export interface AiChoice {
  id: string;
  name: string;
  description?: string;
}

export interface AiChoices {
  current?: string;
  options: AiChoice[];
}

export type AiEventBody =
  | { type: 'text'; text: string }
  | { type: 'thought'; text: string }
  /** A step the tool takes, sent again in full each time it changes. */
  | { type: 'tool'; callId: string; title: string; kind: string; status: string; diffs?: AiDiff[] }
  | { type: 'plan'; entries: Array<{ content: string; status: string; priority?: string }> }
  /** The tool waits for `answer()`. `diffs` is what it would change when allowed. */
  | { type: 'permission'; requestId: string; title: string; options: Array<{ id: string; name: string; kind: string }>; callId?: string; diffs?: AiDiff[] }
  /** A change to a file. `applied: false` is a proposal: nothing was written, the app does it
   *  when the person accepts. `applied: true` is a change the tool made on disk itself. */
  | ({ type: 'write'; applied: boolean } & AiDiff)
  | { type: 'done'; stopReason: string }
  | { type: 'error'; message: string };

/** `n` counts up by one within a chat, from 1. */
export type AiEvent = { n: number } & AiEventBody;

export type AiErrorCode = 'notInstalled' | 'signIn' | 'timeout' | 'stopped' | 'busy' | 'limit' | 'gone' | 'failed';

/** A failure with a message for the person, and what the tool itself said in `detail`. */
export class AiError extends Error {
  constructor(message: string, readonly code: AiErrorCode, readonly detail?: string) {
    super(message);
    this.name = 'AiError';
  }
}

export interface AiSessionsOptions {
  /** Starts a tool's process: the tests pass their own to follow it. */
  spawn?: SpawnFn;
  env?: NodeJS.ProcessEnv;
  /** A chat nobody asked about for this long is closed. */
  idleMs?: number;
  /** How many chats may be open at once. */
  maxSessions?: number;
  /** How many one-off questions may run at once. */
  maxAsks?: number;
  startTimeoutMs?: number;
  /** How long a one-off question may take, start included. */
  askTimeoutMs?: number;
  /** How long a tool gets to stop a turn before it is closed. */
  cancelGraceMs?: number;
  killGraceMs?: number;
  /** How many events of a chat are kept for polling. */
  maxEvents?: number;
}

export interface AskOptions {
  tool: AiToolSpec;
  cwd: string;
  prompt: string;
  model?: string;
  level?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** All it has said so far, each time there is more. */
  onText?: (text: string) => void;
}

export interface OpenOptions {
  tool: AiToolSpec;
  cwd: string;
  /** The text of a file of the site, by its path from `cwd` with `/`: the unsaved text when
   *  it is open in the editor. Null when there is no such file. */
  readFile(path: string): Promise<string | null>;
  model?: string;
  mode?: string;
  level?: string;
  /** Goes on with a chat from before. `conversation` is what the tool calls it; without that, or
   *  when the tool no longer has it, the first message brings along what was said (`earlier`). */
  from?: { conversation?: string; earlier: string };
}

/** What a tool lets someone choose. */
export interface AiOffers {
  models?: AiChoices;
  modes?: AiChoices;
  levels?: AiChoices;
}
export interface OpenResult extends AiOffers {
  id: string;
}

export interface EventsResult {
  events: AiEvent[];
  /** What to pass as `after` next time. */
  next: number;
  /** A turn is running. */
  busy: boolean;
  /** The chat is over: its tool stopped, or it sat idle too long. */
  closed: boolean;
}

interface Call {
  title: string;
  kind: string;
  status: string;
  diffs: AiDiff[];
  reported: boolean;
}

interface Chat {
  id: string;
  tool: AiToolSpec;
  cwd: string;
  connection: AiConnection;
  session: AcpSessionResponse & { sessionId: string };
  readFile: OpenOptions['readFile'];
  /** What was said before, which the tool is still to be told. */
  earlier: string;
  events: AiEvent[];
  count: number;
  busy: boolean;
  closed: boolean;
  calls: Map<string, Call>;
  permissions: Map<string, { request: AcpPermissionRequest; resolve: (outcome: AcpPermissionOutcome) => void }>;
  /** What the tool wrote this turn and nobody saved yet: it reads its own text back. */
  proposed: Map<string, string>;
  /** Keeps the events in the order the tool sent them, while paths are looked up. */
  queue: Promise<void>;
  idle: NodeJS.Timeout | null;
  cancelTimer: NodeJS.Timeout | null;
}

const IDLE_MS = 15 * 60_000;
const MAX_SESSIONS = 4;
const MAX_ASKS = 3;
const ASK_TIMEOUT_MS = 90_000;
const CANCEL_GRACE_MS = 5000;
const MAX_EVENTS = 10_000;
const CANCELLED: AcpPermissionOutcome = { outcome: { outcome: 'cancelled' } };

/**
 * A path the tool named, as the site knows it: from the folder, with `/`. Null when it is
 * not inside the folder, also when a link on the way leads out of it.
 */
export async function insideFolder(cwd: string, path: string): Promise<string | null> {
  if (typeof path !== 'string' || !path || path.includes('\0')) {
    return null;
  }
  const root = await realpath(cwd).catch(() => null);
  if (!root) {
    return null;
  }
  // The deepest part that exists says where it really is; the rest doesn't exist yet.
  let known = resolve(cwd, path);
  const rest: string[] = [];
  let real: string | null = null;
  while ((real = await realpath(known).catch(() => null)) === null) {
    const parent = dirname(known);
    if (parent === known) {
      return null;
    }
    rest.unshift(basename(known));
    known = parent;
  }
  const full = join(real, ...rest);
  if (!full.startsWith(root.endsWith(sep) ? root : root + sep)) {
    return null;
  }
  return relative(root, full).split(sep).join('/');
}

const SIGN_IN = /auth|sign(ed)?[\s-]?in|log(ged)?[\s-]?in|credential|api[\s_-]?key|unauthori[sz]ed|\b401\b/i;

/** Says what went wrong in words for the person. */
function explain(error: unknown, tool: AiToolSpec): AiError {
  if (error instanceof AiError) {
    return error;
  }
  const { name } = tool;
  if (!(error instanceof AcpError)) {
    return new AiError(`Something went wrong with ${name}. Try again.`, 'failed', error instanceof Error ? error.message : String(error));
  }
  const detail = [error.code === 'rpc' ? error.message : '', error.stderr ?? ''].filter(Boolean).join('\n') || undefined;
  if (error.code === 'notInstalled') {
    return new AiError(`${name} is not installed on this computer.`, 'notInstalled');
  }
  if (error.rpcCode === AUTH_REQUIRED || (error.code === 'rpc' && SIGN_IN.test(error.message)) || (error.code === 'exited' && SIGN_IN.test(error.stderr ?? ''))) {
    const command = basename(tool.command).replace(/\.(cmd|exe|bat)$/i, '');
    return new AiError(`${name} is not signed in. Run “${command}” in a terminal once and sign in.`, 'signIn', detail);
  }
  if (error.code === 'timeout') {
    return new AiError(`${name} did not answer in time. Try again.`, 'timeout', detail);
  }
  if (error.code === 'closed') {
    return new AiError(`${name} was stopped.`, 'stopped');
  }
  if (error.code === 'exited' && /unknown option/i.test(error.stderr ?? '')) {
    return new AiError(`This version of ${name} is too old to work here. Update it and try again.`, 'failed', detail);
  }
  if (error.code === 'exited') {
    return new AiError(`${name} stopped unexpectedly. Try again.`, 'failed', detail);
  }
  return new AiError(`${name} ran into a problem: ${error.message}`, 'failed', detail);
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const chunk = (update: AcpSessionUpdate): string => {
  const content = (update as { content?: unknown }).content;
  return typeof content === 'object' && content !== null && (content as { type?: unknown }).type === 'text' ? text((content as { text?: unknown }).text) : '';
};

/** A tool says what can be chosen now, such as after another model was. */
function keepOptions(session: AcpSessionResponse | null, update: AcpSessionUpdate): void {
  const options = update.sessionUpdate === 'config_option_update' && (update as { configOptions?: unknown }).configOptions;
  if (session && Array.isArray(options)) {
    session.configOptions = options as AcpSessionResponse['configOptions'];
  }
}

function offersOf(session: AcpSessionResponse): AiOffers {
  const pick = (kind: ChoiceKind) => {
    const found = sessionChoices(session, kind);
    return found && { current: found.current, options: found.options };
  };
  const [models, modes, levels] = [pick('model'), pick('mode'), pick('level')];
  return { ...(models ? { models } : {}), ...(modes ? { modes } : {}), ...(levels ? { levels } : {}) };
}

export class AiSessions {
  private chats = new Map<string, Chat>();
  /** Chats that are starting: they count for the limit. */
  private opening = 0;
  /** The one-off questions that run, each with what stops it. */
  private asks = new Set<(error: AiError) => void>();
  private closing = new Set<Promise<void>>();

  constructor(private readonly options: AiSessionsOptions = {}) {}

  /** A connection to the tool, not started yet. Fails when the tool isn't on this computer. */
  private async connect(tool: AiToolSpec, cwd: string, handlers: AcpHandlers, files = true): Promise<AiConnection> {
    const env = this.options.env ?? process.env;
    const path = await findOnPath(tool.command, env);
    if (!path) {
      throw new AiError(`${tool.name} is not installed on this computer.`, 'notInstalled');
    }
    const options = { name: tool.name, command: path, args: tool.args, cwd, env: toolEnv(env, path), spawn: this.options.spawn, startTimeoutMs: this.options.startTimeoutMs, killGraceMs: this.options.killGraceMs };
    return tool.speaks === 'claude' ? new ClaudeConnection({ ...options, fs: files }, handlers) : new AcpConnection(options, handlers);
  }

  /**
   * One question, one answer: for a title, a description or tags. The tool may do nothing
   * but answer: it gets no file and no permission. Its process is gone when this returns.
   */
  async ask(opts: AskOptions): Promise<{ text: string }> {
    const { tool } = opts;
    if (this.asks.size >= (this.options.maxAsks ?? MAX_ASKS)) {
      throw new AiError('The AI tool is still busy with another question. Try again in a moment.', 'busy');
    }
    let answer = '';
    // What it said before it went off to try something: only the answer when nothing follows.
    let before = '';
    let sessionId = '';
    let stop: (error: AiError) => void = () => {};
    const stopped = new Promise<never>((_, reject) => (stop = reject));
    stopped.catch(() => {});
    this.asks.add(stop);
    const timeoutMs = opts.timeoutMs ?? this.options.askTimeoutMs ?? ASK_TIMEOUT_MS;
    const timer = setTimeout(() => stop(new AiError(`${tool.name} took too long to answer. Try again.`, 'timeout')), timeoutMs);
    const onAbort = () => stop(new AiError(`${tool.name} was stopped.`, 'stopped'));
    opts.signal?.addEventListener('abort', onAbort);
    let connection: AiConnection | null = null;
    try {
      if (opts.signal?.aborted) {
        onAbort();
      }
      connection = await Promise.race([
        this.connect(tool, opts.cwd, {
          update: (_session, update) => {
            if (update.sessionUpdate === 'agent_message_chunk') {
              answer += chunk(update);
              opts.onText?.(answer);
            } else if (update.sessionUpdate === 'tool_call' && answer) {
              before += answer;
              answer = '';
            }
          },
          permission: async (request) => refusal(request),
          readTextFile: async () => {
            throw new AcpRefusal('Reading files is not allowed for this question.');
          },
          writeTextFile: async () => {
            throw new AcpRefusal('Writing files is not allowed for this question.');
          },
        }, false),
        stopped,
      ]);
      const active = connection;
      const work = (async () => {
        await active.start();
        const session = await active.newSession(opts.cwd);
        sessionId = session.sessionId;
        if (opts.model) {
          // A model the tool doesn't know is no reason to fail: it answers with its own.
          await active.setModel(session, opts.model).catch(() => false);
        }
        if (opts.level) {
          await active.setLevel(session, opts.level).catch(() => false);
        }
        await active.prompt(sessionId, opts.prompt);
        // Done: nothing left to stop.
        sessionId = '';
        return { text: (answer.trim() || before.trim()) };
      })();
      work.catch(() => {});
      return await Promise.race([work, stopped]);
    } catch (error) {
      throw explain(error, tool);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      this.asks.delete(stop);
      if (connection) {
        if (sessionId) {
          connection.cancel(sessionId);
        }
        await this.track(connection.close());
      }
    }
  }

  /** Starts a chat with a tool in the site's folder. */
  async open(opts: OpenOptions): Promise<OpenResult> {
    const { tool } = opts;
    const max = this.options.maxSessions ?? MAX_SESSIONS;
    // A chat that is over makes room first.
    for (const chat of [...this.chats.values()]) {
      if (chat.closed && this.chats.size + this.opening >= max) {
        this.forget(chat);
      }
    }
    if (this.chats.size + this.opening >= max) {
      throw new AiError('Too many AI chats are open. Close one and try again.', 'limit');
    }
    this.opening++;
    let connection: AiConnection | null = null;
    try {
      // The handlers run only once the session exists: `chat` is set by then.
      let chat: Chat | null = null;
      let starting: AcpSessionResponse | null = null;
      const made = await this.connect(tool, opts.cwd, {
        update: (sessionId, update) => {
          if (!chat) {
            keepOptions(starting, update);
          } else if (sessionId === chat.session.sessionId) {
            this.enqueue(chat, () => this.onUpdate(chat!, update));
          }
        },
        permission: (request, signal) => (chat ? this.onPermission(chat, request, signal) : Promise.resolve(refusal(request))),
        readTextFile: async (request) => {
          if (!chat) {
            throw new AcpRefusal('Not ready.');
          }
          const path = await insideFolder(chat.cwd, request.path);
          if (path === null || path === '') {
            throw new AcpRefusal('That file is outside the site’s folder, so it can’t be read.');
          }
          return chat.proposed.get(path) ?? (await chat.readFile(path));
        },
        writeTextFile: async (request) => {
          if (!chat) {
            throw new AcpRefusal('Not ready.');
          }
          const path = await insideFolder(chat.cwd, request.path);
          if (path === null || path === '') {
            throw new AcpRefusal('That file is outside the site’s folder, so it can’t be changed.');
          }
          const current = chat;
          await this.enqueue(current, async () => {
            const oldText = current.proposed.get(path) ?? (await current.readFile(path).catch(() => null));
            current.proposed.set(path, request.content);
            this.push(current, { type: 'write', applied: false, path, oldText, newText: request.content });
          });
        },
      });
      connection = made;
      await made.start();
      const { conversation, earlier = '' } = opts.from ?? {};
      const loaded = conversation ? await made.loadSession(opts.cwd, conversation, earlier) : null;
      const session = loaded ?? (await made.newSession(opts.cwd));
      starting = session;
      if (opts.model) {
        await made.setModel(session, opts.model).catch(() => false);
      }
      // After the model, which decides the levels there are.
      if (opts.level) {
        await made.setLevel(session, opts.level).catch(() => false);
      }
      if (opts.mode) {
        await made.setMode(session, opts.mode).catch(() => false);
      }
      const created: Chat = {
        id: randomBytes(9).toString('base64url'),
        tool,
        cwd: opts.cwd,
        connection: made,
        session,
        readFile: opts.readFile,
        earlier: loaded ? '' : earlier,
        events: [],
        count: 0,
        busy: false,
        closed: false,
        calls: new Map(),
        permissions: new Map(),
        proposed: new Map(),
        queue: Promise.resolve(),
        idle: null,
        cancelTimer: null,
      };
      chat = created;
      made.onExit((error) => {
        const message = explain(error, tool).message;
        void this.enqueue(created, () => {
          if (created.busy) {
            this.finish(created, { type: 'error', message });
          } else if (!created.closed) {
            this.push(created, { type: 'error', message });
          }
          this.end(created);
        });
      });
      this.chats.set(created.id, created);
      this.touch(created);
      return { id: created.id, ...offersOf(session) };
    } catch (error) {
      if (connection) {
        await this.track(connection.close());
      }
      throw explain(error, tool);
    } finally {
      this.opening--;
    }
  }

  /** Sends what the person wrote. The answer comes as events, ending with `done` or `error`. */
  send(id: string, prompt: string): void {
    const chat = this.live(id);
    if (chat.busy) {
      throw new AiError(`${chat.tool.name} is still answering. Wait for it, or stop it first.`, 'busy');
    }
    chat.busy = true;
    // What was proposed last turn is saved or dropped by now: the files say which.
    chat.proposed.clear();
    chat.calls.clear();
    const { earlier } = chat;
    chat.earlier = '';
    chat.connection.prompt(chat.session.sessionId, earlier + prompt).then(
      (response) => this.enqueue(chat, () => this.finish(chat, { type: 'done', stopReason: response.stopReason || 'end_turn' })),
      (error: unknown) => this.enqueue(chat, () => this.finish(chat, { type: 'error', message: explain(error, chat.tool).message })),
    );
  }

  /** What happened in the chat after event number `after` (0 for all of it). */
  events(id: string, after = 0): EventsResult {
    const chat = this.known(id);
    if (!chat.closed) {
      this.touch(chat);
    }
    const from = Number.isFinite(after) ? after : 0;
    return { events: chat.events.filter((event) => event.n > from), next: chat.count, busy: chat.busy, closed: chat.closed };
  }

  /** Answers a `permission` event with one of its options, or with no (`null`). */
  answer(id: string, requestId: string, optionId: string | null): void {
    const chat = this.live(id);
    const waiting = chat.permissions.get(requestId);
    if (!waiting) {
      throw new AiError('That question was already answered.', 'gone');
    }
    const option = optionId === null ? null : waiting.request.options.find((o) => o.optionId === optionId);
    if (optionId !== null && !option) {
      throw new AiError('That is not one of the answers to choose from.', 'failed');
    }
    chat.permissions.delete(requestId);
    waiting.resolve(option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : refusal(waiting.request));
  }

  /** Stops the turn that runs. The chat stays, unless the tool doesn't stop. */
  cancel(id: string): void {
    const chat = this.live(id);
    if (!chat.busy) {
      return;
    }
    // The protocol wants every open question answered as cancelled first.
    this.dropPermissions(chat);
    chat.connection.cancel(chat.session.sessionId);
    chat.cancelTimer ??= setTimeout(() => {
      chat.cancelTimer = null;
      if (chat.busy && !chat.closed) {
        // It didn't listen: the turn ends here, and the chat with it.
        this.finish(chat, { type: 'done', stopReason: 'cancelled' });
        void this.stop(chat);
      }
    }, this.options.cancelGraceMs ?? CANCEL_GRACE_MS);
  }

  /** Changes the model, mode or thinking level of a chat. False when the tool offers no choice. */
  async choose(id: string, kind: ChoiceKind, value: string): Promise<boolean> {
    const { connection, session, tool } = this.live(id);
    return (kind === 'model' ? connection.setModel(session, value) : kind === 'mode' ? connection.setMode(session, value) : connection.setLevel(session, value)).catch((error: unknown) => {
      throw explain(error, tool);
    });
  }

  /** What a tool lets someone choose, with this model. It is started for it, and asked nothing. */
  async offers({ tool, cwd, model }: Pick<OpenOptions, 'tool' | 'cwd' | 'model'>): Promise<AiOffers> {
    let connection: AiConnection | null = null;
    let starting: AcpSessionResponse | null = null;
    this.opening++;
    try {
      const refuse = async () => {
        throw new AcpRefusal('Not now.');
      };
      connection = await this.connect(tool, cwd, { update: (_session, update) => keepOptions(starting, update), permission: async (request) => refusal(request), readTextFile: refuse, writeTextFile: refuse }, false);
      await connection.start();
      const session = await connection.newSession(cwd);
      starting = session;
      if (model) {
        await connection.setModel(session, model).catch(() => false);
      }
      return offersOf(session);
    } catch (error) {
      throw explain(error, tool);
    } finally {
      if (connection) {
        await this.track(connection.close());
      }
      this.opening--;
    }
  }

  /** Ends a chat and its tool. Fine to call for one that is gone already. */
  async close(id: string): Promise<void> {
    const chat = this.chats.get(id);
    if (!chat) {
      return;
    }
    this.forget(chat);
    await this.stop(chat);
  }

  /** Ends everything: for when the app quits. No tool is left running after it. */
  async closeAll(): Promise<void> {
    // Again until nothing is left: a chat that was still starting shows up a moment later.
    for (;;) {
      for (const stop of [...this.asks]) {
        stop(new AiError('The AI tool was stopped.', 'stopped'));
      }
      await Promise.all([...this.chats.keys()].map((id) => this.close(id)));
      await Promise.all([...this.closing]);
      if (this.opening === 0 && this.asks.size === 0 && this.closing.size === 0 && this.chats.size === 0) {
        return;
      }
      await new Promise((done) => setTimeout(done, 10));
    }
  }

  /** What can be chosen in a chat, and is now: a tool may change that on its own. */
  choices(id: string): AiOffers {
    const chat = this.known(id);
    return chat.closed ? {} : offersOf(chat.session);
  }

  /** What the tool calls this conversation, to go on with it another time. Empty when it has no
   *  name for it, undefined when the chat is gone. */
  conversation(id: string): string | undefined {
    const chat = this.chats.get(id);
    return chat && chat.connection.conversation(chat.session.sessionId);
  }

  /** How many chats have a tool running. */
  get size(): number {
    return [...this.chats.values()].filter((chat) => !chat.closed).length;
  }

  private track(closing: Promise<void>): Promise<void> {
    const tracked = closing.finally(() => this.closing.delete(tracked));
    this.closing.add(tracked);
    return tracked;
  }

  private known(id: string): Chat {
    const chat = this.chats.get(id);
    if (!chat) {
      throw new AiError('This chat has ended. Start a new one.', 'gone');
    }
    return chat;
  }

  private live(id: string): Chat {
    const chat = this.known(id);
    if (chat.closed) {
      throw new AiError('This chat has ended. Start a new one.', 'gone');
    }
    this.touch(chat);
    return chat;
  }

  /** Counts from now: a chat nobody asks about is closed, then forgotten. */
  private touch(chat: Chat): void {
    if (chat.idle) {
      clearTimeout(chat.idle);
    }
    const idleMs = this.options.idleMs ?? IDLE_MS;
    chat.idle = setTimeout(() => {
      if (chat.closed) {
        this.forget(chat);
        return;
      }
      void this.stop(chat);
      // Kept a while longer, so that the editor learns it is over.
      this.touch(chat);
    }, idleMs);
    chat.idle.unref();
  }

  private forget(chat: Chat): void {
    if (chat.idle) {
      clearTimeout(chat.idle);
    }
    chat.idle = null;
    this.chats.delete(chat.id);
  }

  /** The chat is over: nothing waits any longer. */
  private end(chat: Chat): void {
    chat.closed = true;
    chat.busy = false;
    if (chat.cancelTimer) {
      clearTimeout(chat.cancelTimer);
    }
    chat.cancelTimer = null;
    this.dropPermissions(chat);
  }

  private stop(chat: Chat): Promise<void> {
    this.end(chat);
    return this.track(chat.connection.close());
  }

  private dropPermissions(chat: Chat): void {
    for (const [requestId, waiting] of chat.permissions) {
      chat.permissions.delete(requestId);
      waiting.resolve(CANCELLED);
    }
  }

  private push(chat: Chat, body: AiEventBody): void {
    chat.events.push({ n: ++chat.count, ...body });
    const max = this.options.maxEvents ?? MAX_EVENTS;
    if (chat.events.length > max) {
      chat.events.splice(0, chat.events.length - max);
    }
  }

  private enqueue(chat: Chat, work: () => void | Promise<void>): Promise<void> {
    chat.queue = chat.queue.then(work).catch(() => {});
    return chat.queue;
  }

  /** The end of a turn, once. */
  private finish(chat: Chat, body: AiEventBody): void {
    if (!chat.busy) {
      return;
    }
    chat.busy = false;
    if (chat.cancelTimer) {
      clearTimeout(chat.cancelTimer);
    }
    chat.cancelTimer = null;
    this.dropPermissions(chat);
    this.push(chat, body);
  }

  /** The diffs of a tool call that are about files of the site. */
  private async diffs(chat: Chat, call: AcpToolCall): Promise<AiDiff[] | null> {
    if (!Array.isArray(call.content)) {
      return null;
    }
    const found: AiDiff[] = [];
    for (const item of call.content) {
      if (item?.type !== 'diff' || typeof item.path !== 'string' || typeof item.newText !== 'string') {
        continue;
      }
      const path = await insideFolder(chat.cwd, item.path);
      if (path) {
        found.push({ path, oldText: typeof item.oldText === 'string' ? item.oldText : null, newText: item.newText });
      }
    }
    return found;
  }

  private async onUpdate(chat: Chat, update: AcpSessionUpdate): Promise<void> {
    if (chat.closed) {
      return;
    }
    const kind = update.sessionUpdate;
    if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
      const said = chunk(update);
      if (said) {
        this.push(chat, { type: kind === 'agent_message_chunk' ? 'text' : 'thought', text: said });
      }
    } else if (kind === 'tool_call' || kind === 'tool_call_update') {
      const change = update as AcpToolCall;
      if (typeof change.toolCallId !== 'string') {
        return;
      }
      const call = chat.calls.get(change.toolCallId) ?? { title: '', kind: 'other', status: 'pending', diffs: [], reported: false };
      chat.calls.set(change.toolCallId, call);
      call.title = text(change.title) || call.title;
      call.kind = text(change.kind) || call.kind;
      call.status = text(change.status) || call.status;
      call.diffs = (await this.diffs(chat, change)) ?? call.diffs;
      this.push(chat, { type: 'tool', callId: change.toolCallId, title: call.title, kind: call.kind, status: call.status, ...(call.diffs.length > 0 ? { diffs: call.diffs } : {}) });
      if (call.status === 'completed' && !call.reported) {
        call.reported = true;
        for (const diff of call.diffs) {
          // Not asked of the app, so the tool changed the file on disk with its own hands.
          if (chat.proposed.get(diff.path) !== diff.newText) {
            this.push(chat, { type: 'write', applied: true, ...diff });
          }
        }
      }
    } else if (kind === 'config_option_update') {
      // The tool's settings changed: the next switch of model or mode goes by the new ones.
      keepOptions(chat.session, update);
    } else if (kind === 'current_mode_update') {
      const current = text((update as { currentModeId?: unknown }).currentModeId);
      if (current && chat.session.modes) {
        chat.session.modes.currentModeId = current;
      }
    } else if (kind === 'plan') {
      const entries = (update as { entries?: unknown }).entries;
      if (Array.isArray(entries)) {
        this.push(chat, {
          type: 'plan',
          entries: entries.filter((e) => e && typeof e.content === 'string').map((e) => ({ content: e.content, status: text(e.status) || 'pending', ...(text(e.priority) ? { priority: e.priority } : {}) })),
        });
      }
    }
  }

  private async onPermission(chat: Chat, request: AcpPermissionRequest, signal: AbortSignal): Promise<AcpPermissionOutcome> {
    if (chat.closed || !chat.busy) {
      return CANCELLED;
    }
    const requestId = randomBytes(6).toString('base64url');
    const answered = new Promise<AcpPermissionOutcome>((resolve) => chat.permissions.set(requestId, { request, resolve }));
    signal.addEventListener('abort', () => {
      chat.permissions.get(requestId)?.resolve(CANCELLED);
      chat.permissions.delete(requestId);
    });
    await this.enqueue(chat, async () => {
      const call = request.toolCall;
      const seen = typeof call.toolCallId === 'string' ? chat.calls.get(call.toolCallId) : undefined;
      const diffs = (await this.diffs(chat, call)) ?? seen?.diffs ?? [];
      this.push(chat, {
        type: 'permission',
        requestId,
        title: text(call.title) || seen?.title || `${chat.tool.name} wants to do something`,
        options: request.options.filter((o) => o && typeof o.optionId === 'string').map((o) => ({ id: o.optionId, name: text(o.name) || o.optionId, kind: text(o.kind) })),
        ...(typeof call.toolCallId === 'string' ? { callId: call.toolCallId } : {}),
        ...(diffs.length > 0 ? { diffs } : {}),
      });
    });
    return answered;
  }
}
