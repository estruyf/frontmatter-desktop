// One AI tool's process, spoken to over the Agent Client Protocol on its stdio: JSON-RPC 2.0,
// one message per line. The tool is one the person installed and signed in to themselves, so
// the app holds no keys. Unlike in most editors the tool's file access goes through the app:
// reads and writes are asked of the handlers given here, and nothing is written by this file.

import { execFile, spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process';
import type {
  AcpConfigOption,
  AcpConfigValue,
  AcpInitializeResponse,
  AcpPermissionOutcome,
  AcpPermissionRequest,
  AcpPromptResponse,
  AcpReadTextFileRequest,
  AcpSessionNotification,
  AcpSessionResponse,
  AcpSessionUpdate,
  AcpWriteTextFileRequest,
} from './acpTypes';

export type SpawnFn = (command: string, args: string[], options: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams;

export interface AcpConnectionOptions {
  /** Who the tool is, in errors ("Gemini stopped."). */
  name: string;
  /** The program to start: a full path, or a name to find on the PATH of `env`. */
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** How long the tool gets to start and say hello. */
  startTimeoutMs?: number;
  /** How long a request may take, unless it says otherwise (a prompt waits for the whole turn). */
  requestTimeoutMs?: number;
  /** How long a stopped tool gets to end before it is killed outright. */
  killGraceMs?: number;
  /** Whether the tool may ask the app for files. Off, it uses its own file tools. */
  fs?: boolean;
  clientVersion?: string;
  /** Starts the process: the tests pass their own to follow it. */
  spawn?: SpawnFn;
}

/** What the tool asks of the app. A handler that is missing refuses. `signal` aborts when the tool ended. */
export interface AcpHandlers {
  update?(sessionId: string, update: AcpSessionUpdate): void;
  permission?(request: AcpPermissionRequest, signal: AbortSignal): Promise<AcpPermissionOutcome>;
  /** The text of a file, or null when there is none. */
  readTextFile?(request: AcpReadTextFileRequest, signal: AbortSignal): Promise<string | null>;
  /** Decides what happens with a write: this file never writes it. Throw to refuse. */
  writeTextFile?(request: AcpWriteTextFileRequest, signal: AbortSignal): Promise<void>;
}

/**
 * Why a request failed: the tool isn't installed, it didn't answer in time, its process ended,
 * it answered with an error (`rpcCode` is its JSON-RPC code), or the connection was closed here.
 */
export class AcpError extends Error {
  constructor(
    message: string,
    readonly code: 'notInstalled' | 'timeout' | 'exited' | 'rpc' | 'closed',
    readonly rpcCode?: number,
    /** The end of what the tool printed as errors, when that says more. */
    readonly stderr?: string,
  ) {
    super(message);
    this.name = 'AcpError';
  }
}

/** A refusal to send back to the tool as the answer to one of its requests. */
export class AcpRefusal extends Error {
  constructor(message: string, readonly rpcCode = -32603) {
    super(message);
  }
}

/** ACP's error for a session that can't start until the tool is signed in. */
export const AUTH_REQUIRED = -32000;
export const NOT_FOUND = -32002;
const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;

const START_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 60_000;
const KILL_GRACE_MS = 1500;
const STDERR_TAIL = 4096;
/** How long after the process ended its output may still be read: a child of the tool's can hold the pipe open. */
const CLOSE_GRACE_MS = 1000;

interface Pending {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

// eslint-disable-next-line no-control-regex
export const stripAnsi = (text: string) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Starts a tool's program, in a group of its own so that what it starts can be stopped with it. */
export function startProcess({ command, args, cwd, env, spawn: start = spawn }: Pick<AcpConnectionOptions, 'command' | 'args' | 'cwd' | 'env' | 'spawn'>): ChildProcessWithoutNullStreams {
  // An npm tool on Windows is a `.cmd`, which only starts through a shell.
  const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const quote = (text: string) => (/[\s"&|<>^]/.test(text) ? `"${text.replace(/"/g, '\\"')}"` : text);
  return start(shim ? quote(command) : command, shim ? args.map(quote) : args, {
    cwd,
    env: env ?? process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    shell: shim,
    detached: process.platform !== 'win32',
  });
}

/** Signals a tool and everything it started. */
export function signalProcess(child: ChildProcessWithoutNullStreams, signal: 'SIGINT' | 'SIGTERM' | 'SIGKILL'): void {
  const pid = child.pid;
  try {
    if (pid && process.platform !== 'win32') {
      process.kill(-pid, signal);
      return;
    }
    if (pid && signal === 'SIGKILL') {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
      return;
    }
  } catch {
    // No group to signal: the process itself, below.
  }
  try {
    child.kill(signal);
  } catch {
    // Gone already.
  }
}

/** What the app asks of a tool, whichever way the tool is spoken to. */
export type AiConnection = Pick<AcpConnection, 'start' | 'newSession' | 'loadSession' | 'conversation' | 'setModel' | 'setMode' | 'setLevel' | 'prompt' | 'cancel' | 'close' | 'onExit'>;

export class AcpConnection {
  /** What the tool answered `initialize` with. */
  init: AcpInitializeResponse | null = null;
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  /** The tool's own requests that wait for an answer. */
  private served = new Map<number | string, AbortController>();
  private stderr = '';
  private nextId = 1;
  private exited = false;
  private closed = false;
  private killTimer: NodeJS.Timeout | null = null;
  private exitListeners = new Set<(error: AcpError) => void>();
  private markDone: () => void = () => {};
  private done = new Promise<void>((resolve) => (this.markDone = resolve));

  constructor(private readonly options: AcpConnectionOptions, private readonly handlers: AcpHandlers = {}) {}

  get pid(): number | null {
    return this.child && !this.exited ? (this.child.pid ?? null) : null;
  }

  get running(): boolean {
    return this.child !== null && !this.exited && !this.closed;
  }

  /** The last lines the tool printed as errors. */
  stderrTail(lines = 3): string {
    return stripAnsi(this.stderr).trim().split('\n').slice(-lines).join('\n').trim();
  }

  /** Called when the process ended without `close()`: its sessions are gone. */
  onExit(listener: (error: AcpError) => void): () => void {
    this.exitListeners.add(listener);
    return () => void this.exitListeners.delete(listener);
  }

  /** Starts the process and says hello. Fails, with nothing left running, when it doesn't answer in time. */
  async start(): Promise<AcpInitializeResponse> {
    if (this.child || this.closed) {
      throw new AcpError(`${this.options.name} was already started.`, 'closed');
    }
    try {
      this.child = startProcess(this.options);
    } catch (error) {
      this.exited = true;
      this.markDone();
      throw this.notStarted(error);
    }
    this.listen(this.child);
    try {
      this.init = await this.send<AcpInitializeResponse>(
        'initialize',
        {
          protocolVersion: 1,
          // Files go through the app: it knows the text that isn't saved yet, and shows a
          // change before it is made. Commands stay with the tool, which asks first.
          clientCapabilities: { fs: { readTextFile: this.options.fs !== false, writeTextFile: this.options.fs !== false }, terminal: false },
          clientInfo: { name: 'front-matter', title: 'Front Matter', version: this.options.clientVersion ?? '0' },
        },
        this.options.startTimeoutMs ?? START_TIMEOUT_MS,
      );
    } catch (error) {
      const failed = error instanceof AcpError && error.code === 'timeout' ? new AcpError(`${this.options.name} didn't start in time.`, 'timeout', undefined, this.stderrTail()) : error;
      await this.close();
      throw failed;
    }
    return this.init ?? {};
  }

  /** `timeoutMs: null` waits as long as it takes. */
  request<T = unknown>(method: string, params: unknown, timeoutMs: number | null = this.options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS): Promise<T> {
    return this.send<T>(method, params, timeoutMs);
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  async newSession(cwd: string = this.options.cwd): Promise<AcpSessionResponse & { sessionId: string }> {
    const response = await this.request<AcpSessionResponse | null>('session/new', { cwd, mcpServers: [] });
    if (!response || typeof response.sessionId !== 'string' || !response.sessionId) {
      throw new AcpError(`${this.options.name} started no session.`, 'rpc');
    }
    return { ...response, sessionId: response.sessionId };
  }

  /** Goes on with a conversation from before. Null when the tool can't, or no longer has it.
   *  `earlier` is for a tool that only finds that out with the next message. */
  async loadSession(cwd: string, conversation: string, _earlier: string): Promise<(AcpSessionResponse & { sessionId: string }) | null> {
    if (!this.init?.agentCapabilities?.loadSession) {
      return null;
    }
    try {
      const response = await this.request<AcpSessionResponse | null>('session/load', { sessionId: conversation, cwd, mcpServers: [] });
      return { ...response, sessionId: conversation };
    } catch (error) {
      if (error instanceof AcpError && error.code === 'rpc' && error.rpcCode !== AUTH_REQUIRED) {
        return null;
      }
      throw error;
    }
  }

  /** What to go on with this conversation by another time. Empty when the tool can't. */
  conversation(sessionId: string): string {
    return this.init?.agentCapabilities?.loadSession ? sessionId : '';
  }

  /** One turn: resolves when the tool is done with it, however long that takes. */
  async prompt(sessionId: string, text: string): Promise<AcpPromptResponse> {
    return (await this.request<AcpPromptResponse | null>('session/prompt', { sessionId, prompt: [{ type: 'text', text }] }, null)) ?? {};
  }

  /** Asks the tool to stop the turn: `prompt` then resolves with `cancelled`. */
  cancel(sessionId: string): void {
    this.notify('session/cancel', { sessionId });
  }

  /** Switches the model, the way this session offers it. False when it offers none. */
  async setModel(session: AcpSessionResponse, modelId: string): Promise<boolean> {
    return this.choose(session, 'model', modelId);
  }

  async setMode(session: AcpSessionResponse, modeId: string): Promise<boolean> {
    return this.choose(session, 'mode', modeId);
  }

  /** How long it thinks. Which levels there are can depend on the model. */
  async setLevel(session: AcpSessionResponse, level: string): Promise<boolean> {
    return this.choose(session, 'level', level);
  }

  private async choose(session: AcpSessionResponse, kind: ChoiceKind, value: string): Promise<boolean> {
    const choices = sessionChoices(session, kind);
    if (!choices || !session.sessionId) {
      return false;
    }
    // The session is kept in step, so that it says what is chosen now.
    if (choices.configId) {
      const answer = await this.request<{ configOptions?: AcpConfigOption[] } | null>('session/set_config_option', { sessionId: session.sessionId, configId: choices.configId, value });
      if (Array.isArray(answer?.configOptions)) {
        session.configOptions = answer.configOptions;
      } else {
        const option = session.configOptions?.find((o) => o.id === choices.configId);
        if (option) {
          option.currentValue = value;
        }
      }
    } else if (kind === 'model') {
      await this.request('session/set_model', { sessionId: session.sessionId, modelId: value });
      if (session.models) {
        session.models.currentModelId = value;
      }
    } else {
      await this.request('session/set_mode', { sessionId: session.sessionId, modeId: value });
      if (session.modes) {
        session.modes.currentModeId = value;
      }
    }
    return true;
  }

  /** Stops the tool and everything it started. Requests in flight fail. Safe to call twice. */
  async close(): Promise<void> {
    this.closed = true;
    this.failAll(() => new AcpError(`${this.options.name} was stopped.`, 'closed'));
    for (const controller of this.served.values()) {
      controller.abort();
    }
    this.served.clear();
    const child = this.child;
    if (!child || this.exited) {
      return;
    }
    const grace = this.options.killGraceMs ?? KILL_GRACE_MS;
    if (!this.killTimer) {
      // An ACP tool ends when its input closes; the signal is for one that doesn't.
      try {
        child.stdin.end();
      } catch {
        // Already closed.
      }
      signalProcess(child, 'SIGTERM');
      this.killTimer = setTimeout(() => signalProcess(child, 'SIGKILL'), grace);
    }
    // Never waits forever on a process that can't be killed.
    let giveUp: NodeJS.Timeout | undefined;
    await Promise.race([this.done, new Promise<void>((resolve) => (giveUp = setTimeout(resolve, grace + 2 * CLOSE_GRACE_MS)))]);
    clearTimeout(giveUp);
  }

  private notStarted(error: unknown): AcpError {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return new AcpError(`${this.options.name} isn't installed.`, 'notInstalled');
    }
    return new AcpError(`Couldn't start ${this.options.name}: ${error instanceof Error ? error.message : String(error)}`, 'exited');
  }

  private listen(child: ChildProcessWithoutNullStreams): void {
    let spawnError: AcpError | null = null;
    let closeTimer: NodeJS.Timeout | null = null;
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.exited) {
        return;
      }
      this.exited = true;
      if (this.killTimer) {
        clearTimeout(this.killTimer);
      }
      if (closeTimer) {
        clearTimeout(closeTimer);
      }
      // What the tool started and left behind goes with it.
      if (child.pid && process.platform !== 'win32') {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // Nothing left.
        }
      }
      const how = code !== null ? ` with code ${code}` : signal ? ` on ${signal}` : '';
      const error = spawnError ?? new AcpError(`${this.options.name} stopped${how}.`, 'exited', undefined, this.stderrTail());
      const byUs = this.closed;
      this.failAll(() => (byUs ? new AcpError(`${this.options.name} was stopped.`, 'closed') : error));
      for (const controller of this.served.values()) {
        controller.abort();
      }
      this.served.clear();
      if (!byUs) {
        for (const listener of [...this.exitListeners]) {
          try {
            listener(error);
          } catch {
            // A listener's own problem.
          }
        }
      }
      this.markDone();
    };
    child.on('error', (error) => {
      spawnError = this.notStarted(error);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
    child.on('exit', (code, signal) => {
      closeTimer = setTimeout(() => finish(code, signal), CLOSE_GRACE_MS);
    });
    child.stdin.on('error', () => {});
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL);
    });
    child.stdout.setEncoding('utf8');
    let partial: string[] = [];
    child.stdout.on('data', (chunk: string) => {
      let from = 0;
      let newline: number;
      while ((newline = chunk.indexOf('\n', from)) >= 0) {
        const piece = chunk.slice(from, newline);
        const line = (partial.length ? partial.join('') + piece : piece).trim();
        partial = [];
        from = newline + 1;
        if (line) {
          this.onMessage(line);
        }
      }
      if (from < chunk.length) {
        partial.push(chunk.slice(from));
      }
    });
  }

  private write(message: object): void {
    if (!this.child || this.exited || this.closed) {
      return;
    }
    try {
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    } catch {
      // The process is ending: its exit fails what waits.
    }
  }

  private send<T>(method: string, params: unknown, wait: number | null): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.child || this.exited || this.closed) {
        reject(new AcpError(`${this.options.name} is not running.`, this.closed ? 'closed' : 'exited', undefined, this.stderrTail()));
        return;
      }
      const id = this.nextId++;
      const timer =
        wait === null
          ? null
          : setTimeout(() => {
              this.pending.delete(id);
              reject(new AcpError(`${this.options.name} didn't answer in time.`, 'timeout', undefined, this.stderrTail()));
            }, wait);
      this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject, timer });
      this.write({ id, method, params });
    });
  }

  private failAll(error: () => Error): void {
    for (const [id, entry] of this.pending) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      this.pending.delete(id);
      entry.reject(error());
    }
  }

  private onMessage(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Not the protocol: some tools print a notice on the way.
      return;
    }
    if (!isObject(message)) {
      return;
    }
    if (typeof message.method === 'string') {
      if (typeof message.id === 'number' || typeof message.id === 'string') {
        this.serve(message.id, message.method, message.params);
      } else if (message.method === 'session/update' && isObject(message.params)) {
        const { sessionId, update } = message.params as Partial<AcpSessionNotification>;
        if (typeof sessionId === 'string' && isObject(update) && typeof update.sessionUpdate === 'string') {
          try {
            this.handlers.update?.(sessionId, update);
          } catch {
            // A broken update can't take the connection down.
          }
        }
      }
      return;
    }
    if (typeof message.id !== 'number') {
      return;
    }
    const entry = this.pending.get(message.id);
    if (!entry) {
      return;
    }
    this.pending.delete(message.id);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    if (isObject(message.error)) {
      const { code, message: text, data } = message.error;
      // Some tools keep the real reason in `data`.
      const more = typeof data === 'string' ? data : isObject(data) && typeof data.details === 'string' ? data.details : isObject(data) && typeof data.message === 'string' ? data.message : '';
      const said = typeof text === 'string' && text ? text : 'unknown error';
      entry.reject(new AcpError(more && !said.includes(more) ? `${said}: ${more}` : said, 'rpc', typeof code === 'number' ? code : undefined, this.stderrTail()));
    } else {
      entry.resolve(message.result);
    }
  }

  /** Answers one of the tool's own requests. No timeout: a permission waits for a person. */
  private serve(id: number | string, method: string, params: unknown): void {
    const controller = new AbortController();
    this.served.set(id, controller);
    const answer = (message: object) => {
      if (!controller.signal.aborted) {
        this.write({ id, ...message });
      }
    };
    void Promise.resolve()
      .then(() => this.handle(method, params, controller.signal))
      .then(
        (result) => answer({ result: result ?? null }),
        (error: unknown) => answer({ error: { code: error instanceof AcpRefusal ? error.rpcCode : -32603, message: error instanceof Error ? error.message : String(error) } }),
      )
      .finally(() => {
        if (this.served.get(id) === controller) {
          this.served.delete(id);
        }
      });
  }

  private async handle(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (!isObject(params) || typeof params.sessionId !== 'string') {
      throw new AcpRefusal('Invalid request.', INVALID_PARAMS);
    }
    if (method === 'session/request_permission') {
      if (!isObject(params.toolCall) || !Array.isArray(params.options)) {
        throw new AcpRefusal('Invalid request.', INVALID_PARAMS);
      }
      const request = params as unknown as AcpPermissionRequest;
      // With nobody to ask, the answer is no.
      return this.handlers.permission ? this.handlers.permission(request, signal) : refusal(request);
    }
    if (method === 'fs/read_text_file') {
      if (typeof params.path !== 'string' || !this.handlers.readTextFile) {
        throw new AcpRefusal('Reading files is not allowed here.', INVALID_PARAMS);
      }
      const request = params as unknown as AcpReadTextFileRequest;
      const text = await this.handlers.readTextFile(request, signal);
      if (text === null) {
        throw new AcpRefusal(`File not found: ${request.path}`, NOT_FOUND);
      }
      return { content: lines(text, request.line, request.limit) };
    }
    if (method === 'fs/write_text_file') {
      if (typeof params.path !== 'string' || typeof params.content !== 'string' || !this.handlers.writeTextFile) {
        throw new AcpRefusal('Writing files is not allowed here.', INVALID_PARAMS);
      }
      await this.handlers.writeTextFile(params as unknown as AcpWriteTextFileRequest, signal);
      return null;
    }
    throw new AcpRefusal(`Front Matter does not handle ${method}.`, METHOD_NOT_FOUND);
  }
}

/** The answer that says no: the option that rejects once when there is one. */
export function refusal(request: AcpPermissionRequest): AcpPermissionOutcome {
  const options = Array.isArray(request.options) ? request.options : [];
  const no = options.find((o) => o?.kind === 'reject_once') ?? options.find((o) => o?.kind === 'reject_always');
  return no ? { outcome: { outcome: 'selected', optionId: no.optionId } } : { outcome: { outcome: 'cancelled' } };
}

function lines(text: string, line?: number | null, limit?: number | null): string {
  if (!line && !limit) {
    return text;
  }
  const all = text.split('\n');
  const from = Math.max(0, (line ?? 1) - 1);
  return all.slice(from, limit ? from + limit : undefined).join('\n');
}

export interface AcpChoices {
  current?: string;
  options: Array<{ id: string; name: string; description?: string }>;
  /** Set when the choice is one of the session's settings, changed with `session/set_config_option`. */
  configId?: string;
}

/** Copilot lists its "Auto" model twice: the first of an id is kept. */
function unique(found: Array<{ id: unknown; name?: string; description?: string }>): AcpChoices['options'] {
  const options = new Map<string, AcpChoices['options'][number]>();
  for (const { id, name, description } of found) {
    if (typeof id === 'string' && id && !options.has(id)) {
      options.set(id, { id, name: name || id, ...(description ? { description } : {}) });
    }
  }
  return [...options.values()];
}

export type ChoiceKind = 'model' | 'mode' | 'level';
/** What tools call the setting for how long they think. */
const LEVELS = ['thought_level', 'reasoning_effort', 'effort'];

/** The models, modes or thinking levels a session can switch to, from either way a tool offers them. */
export function sessionChoices(session: AcpSessionResponse, kind: ChoiceKind): AcpChoices | undefined {
  const config = (Array.isArray(session.configOptions) ? session.configOptions : []).find((o: AcpConfigOption) => o && (kind === 'level' ? o.category === LEVELS[0] || LEVELS.includes(o.id) : o.category === kind || o.id === kind) && Array.isArray(o.options));
  if (config) {
    const values = (config.options ?? []).flatMap((o) => (o && 'value' in o ? [o as AcpConfigValue] : Array.isArray(o?.options) ? o.options : []));
    const options = unique(values.map((v) => ({ id: v?.value, name: v?.name, description: v?.description })));
    if (options.length > 0) {
      return { current: config.currentValue, options, configId: config.id };
    }
  }
  if (kind === 'level') {
    return undefined;
  }
  const options =
    kind === 'model'
      ? unique((session.models?.availableModels ?? []).map((m) => ({ id: m?.modelId, name: m?.name, description: m?.description })))
      : unique((session.modes?.availableModes ?? []).map((m) => ({ id: m?.id, name: m?.name, description: m?.description })));
  if (options.length === 0) {
    return undefined;
  }
  return { current: kind === 'model' ? session.models?.currentModelId : session.modes?.currentModeId, options };
}
