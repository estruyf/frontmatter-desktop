// Claude Code, spoken to through its own command line: the program the person installed,
// started as it is, with the account they signed in to there. Nothing here sees that account.
// Each message is one run of `claude -p`, and the next one goes on with the same conversation.
//
// It gets no tool that changes anything. It can search the site's folder, and for the text of
// a file it uses two small tools of ours, over MCP: one reads what is in the editor, also when
// that is not saved yet, and the others hand a change to the person as a proposal.

import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { AcpError, type AcpConnectionOptions, type AcpHandlers, type AiConnection, signalProcess, startProcess, stripAnsi } from './acpConnection';
import type { AcpInitializeResponse, AcpPromptResponse, AcpSessionResponse, AcpSessionUpdate } from './acpTypes';

const SERVER = 'frontmatter';
const KILL_GRACE_MS = 3000;
const MAX_BODY = 20_000_000;
/** The names Claude Code has for its newest models. */
const MODELS = [['default', 'Default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']].map(([modelId, name]) => ({ modelId, name }));
/** How long it thinks: its own names for it. */
const EFFORTS = [['default', 'Default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']].map(([value, name]) => ({ value, name }));
/** Of ours: with `plan` it does not get the tools to propose a change with. */
const MODES = [{ id: 'edit', name: 'Edit', description: 'Answers, and proposes changes to your pages.' }, { id: 'plan', name: 'Plan', description: 'Thinks along and answers, without proposing changes.' }];
const INSTRUCTIONS = `You help a blogger inside Front Matter, an app to write and manage the content of a website. Read files with the ${SERVER} read_file tool: it has the text that is in the editor now. Change files with its edit_file or write_file tool: the change is shown to the person as a proposal, and they decide. You can not run commands. Keep answers short and free of technical terms.`;
const PLAN = 'You are in plan mode now: do not propose changes to files. Say what you would change and why, so that the person can decide.';

const path = { type: 'string', description: 'The file, from the folder of the website.' };
const TOOLS = [
  { name: 'read_file', description: 'Read a text file of the website, as it is in the editor now, also when that is not saved yet.', inputSchema: { type: 'object', properties: { path }, required: ['path'] } },
  { name: 'edit_file', description: 'Propose to replace one piece of text in a file. The text to replace must be in the file exactly once.', inputSchema: { type: 'object', properties: { path, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] } },
  { name: 'write_file', description: 'Propose a new file, or new text for a whole file.', inputSchema: { type: 'object', properties: { path, content: { type: 'string' } }, required: ['path', 'content'] } },
];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** What a step is called in the chat. */
function step(name: string, input: Json): { title: string; kind: string } {
  const file = str(input.path) || str(input.file_path);
  switch (name.replace(`mcp__${SERVER}__`, '')) {
    case 'read_file':
      return { title: `Read ${file}`, kind: 'read' };
    case 'edit_file':
    case 'write_file':
      return { title: `Propose a change to ${file}`, kind: 'edit' };
    case 'Glob':
    case 'Grep':
      return { title: `Search for ${str(input.pattern)}`, kind: 'search' };
    default:
      return { title: name, kind: 'other' };
  }
}

export class ClaudeConnection implements AiConnection {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ended: Promise<void> = Promise.resolve();
  private sessionId = '';
  /** The conversation as Claude Code knows it; empty until it has said something. */
  private known = '';
  /** What was said before, should Claude Code no longer have that conversation. */
  private earlier = '';
  private model = '';
  private effort = '';
  private plan = false;
  private closed = false;
  private cancelled = false;
  private server: Server | null = null;
  private folder = '';

  constructor(private readonly options: AcpConnectionOptions, private readonly handlers: AcpHandlers = {}) {}

  // It runs only while it answers, so there is nothing to start, and nothing that can end in between.
  async start(): Promise<AcpInitializeResponse> {
    return {};
  }

  onExit(): () => void {
    return () => {};
  }

  async newSession(): Promise<AcpSessionResponse & { sessionId: string }> {
    this.sessionId = randomUUID();
    if (this.options.fs !== false) {
      await this.serve();
    }
    return { sessionId: this.sessionId, models: { availableModels: [...MODELS], currentModelId: 'default' }, modes: { availableModes: MODES, currentModeId: 'edit' }, configOptions: [{ id: 'effort', category: 'thought_level', type: 'select', currentValue: 'default', options: EFFORTS }] };
  }

  /** Whether it still has that conversation shows with the next message. */
  async loadSession(_cwd: string, conversation: string, earlier: string): Promise<AcpSessionResponse & { sessionId: string }> {
    const session = await this.newSession();
    this.known = conversation;
    this.earlier = earlier;
    return session;
  }

  conversation(): string {
    return this.known;
  }

  /** From the next message on. A name that isn't in the list is passed on as it is. */
  async setModel(session: AcpSessionResponse, modelId: string): Promise<boolean> {
    this.model = modelId === 'default' ? '' : modelId;
    if (session.models) {
      if (!session.models.availableModels?.some((m) => m.modelId === modelId)) {
        session.models.availableModels = [...(session.models.availableModels ?? []), { modelId, name: modelId }];
      }
      session.models.currentModelId = modelId;
    }
    return true;
  }

  async setMode(session: AcpSessionResponse, modeId: string): Promise<boolean> {
    if (!MODES.some((m) => m.id === modeId)) {
      return false;
    }
    this.plan = modeId === 'plan';
    if (session.modes) {
      session.modes.currentModeId = modeId;
    }
    return true;
  }

  async setLevel(session: AcpSessionResponse, level: string): Promise<boolean> {
    if (!EFFORTS.some((e) => e.value === level)) {
      return false;
    }
    this.effort = level === 'default' ? '' : level;
    session.configOptions?.forEach((o) => (o.currentValue = level));
    return true;
  }

  private args(next: string): string[] {
    const chat = this.options.fs !== false;
    return [
      ...this.options.args,
      '-p', '--input-format=text', '--output-format=stream-json', '--verbose', '--include-partial-messages',
      // No command, no web page, no settings or hooks of the folder, and nobody to ask for more.
      '--restricted', '--strict-mcp-config', '--permission-prompts=none',
      ...(this.model ? [`--model=${this.model}`] : []),
      ...(this.effort ? [`--effort=${this.effort}`] : []),
      ...(chat
        ? ['--tools=Glob,Grep', `--allowedTools=mcp__${SERVER}${this.plan ? '__read_file' : ''}`, `--mcp-config=${join(this.folder, 'mcp.json')}`, `--append-system-prompt=${INSTRUCTIONS}${this.plan ? ` ${PLAN}` : ''}`, this.known ? `--resume=${this.known}` : `--session-id=${next}`]
        : ['--tools=', '--no-session-persistence']),
    ];
  }

  async prompt(_sessionId: string, text: string): Promise<AcpPromptResponse> {
    const { name } = this.options;
    if (this.closed) {
      throw new AcpError(`${name} was stopped.`, 'closed');
    }
    this.cancelled = false;
    const next = randomUUID();
    let child: ChildProcessWithoutNullStreams;
    try {
      child = startProcess({ ...this.options, args: this.args(next), env: { ...(this.options.env ?? process.env), MAX_MCP_OUTPUT_TOKENS: '100000' } });
    } catch (error) {
      throw new AcpError(`Couldn't start ${name}: ${error instanceof Error ? error.message : String(error)}`, 'exited');
    }
    this.child = child;
    let stderr = '';
    let result: Json | null = null;
    let failed: NodeJS.ErrnoException | null = null;
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      // What a helper of its own says is not part of the answer.
      if (!isObject(message) || message.parent_tool_use_id) {
        return;
      }
      if (message.type === 'result') {
        result = message;
      } else if (message.type === 'assistant' && !this.known) {
        this.known = next;
      }
      this.report(message);
    });
    const ended = new Promise<number | null>((resolve) => {
      child.on('error', (error) => ((failed = error), resolve(null)));
      child.on('close', (code) => resolve(code));
    });
    this.ended = ended.then(() => {
      if (this.child === child) {
        this.child = null;
      }
    });
    child.stdin.end(text);
    const code = await ended;
    if (this.closed) {
      throw new AcpError(`${name} was stopped.`, 'closed');
    }
    if (this.cancelled) {
      return { stopReason: 'cancelled' };
    }
    const why = failed as NodeJS.ErrnoException | null;
    if (why) {
      throw why.code === 'ENOENT' ? new AcpError(`${name} isn't installed.`, 'notInstalled') : new AcpError(`Couldn't start ${name}: ${why.message}`, 'exited');
    }
    const said = result as Json | null;
    const tail = stripAnsi(stderr).trim();
    if (!said) {
      throw new AcpError(`${name} stopped with code ${code}.`, 'exited', undefined, tail);
    }
    if (said.is_error) {
      // Should the conversation be gone, the next message starts a new one.
      this.known = '';
      const errors = Array.isArray(said.errors) ? said.errors.filter((e) => typeof e === 'string').join(' ') : '';
      const { earlier } = this;
      this.earlier = '';
      if (earlier && /no conversation found/i.test(errors || str(said.result))) {
        return this.prompt(_sessionId, earlier + text);
      }
      throw new AcpError(str(said.result) || errors || 'it gave no answer', 'rpc', undefined, tail);
    }
    this.earlier = '';
    return { stopReason: 'end_turn' };
  }

  /** Passes on what it says and does, in the words the other tools use. */
  private report(message: Json): void {
    const send = (update: Json) => this.handlers.update?.(this.sessionId, update as unknown as AcpSessionUpdate);
    if (message.type === 'stream_event' && isObject(message.event) && isObject(message.event.delta)) {
      const { delta } = message.event;
      if (delta.type === 'text_delta') {
        send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: str(delta.text) } });
      } else if (delta.type === 'thinking_delta') {
        send({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: str(delta.thinking) } });
      }
      return;
    }
    const content = isObject(message.message) && Array.isArray(message.message.content) ? message.message.content.filter(isObject) : [];
    for (const block of content) {
      if (message.type === 'assistant' && block.type === 'tool_use') {
        send({ sessionUpdate: 'tool_call', toolCallId: str(block.id), status: 'in_progress', ...step(str(block.name), isObject(block.input) ? block.input : {}) });
      } else if (message.type === 'user' && block.type === 'tool_result') {
        send({ sessionUpdate: 'tool_call_update', toolCallId: str(block.tool_use_id), status: block.is_error ? 'failed' : 'completed' });
      }
    }
  }

  cancel(): void {
    this.cancelled = true;
    void this.stop('SIGINT');
  }

  /** Stops the run there is, if any: asked first, then not. */
  private async stop(signal: 'SIGINT' | 'SIGTERM'): Promise<void> {
    const { child } = this;
    if (!child) {
      return;
    }
    signalProcess(child, signal);
    const timer = setTimeout(() => signalProcess(child, 'SIGKILL'), this.options.killGraceMs ?? KILL_GRACE_MS);
    await this.ended;
    clearTimeout(timer);
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.stop('SIGTERM');
    const { server, folder } = this;
    this.server = null;
    this.folder = '';
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (folder) {
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** Our tools, on this computer only and for who has the key. The key is in a file that only
   *  this person can read, not among the arguments, which every program can see. */
  private async serve(): Promise<void> {
    const key = randomBytes(24).toString('base64url');
    const server = createServer((req, res) => void this.onRequest(req, res, key).catch(() => (res.headersSent ? res.end() : res.writeHead(500).end())));
    this.server = server;
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    this.folder = await mkdtemp(join(tmpdir(), 'frontmatter-ai-'));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    await writeFile(join(this.folder, 'mcp.json'), JSON.stringify({ mcpServers: { [SERVER]: { type: 'http', url, headers: { Authorization: `Bearer ${key}` } } } }), { mode: 0o600 });
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse, key: string): Promise<void> {
    if (req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    let message: unknown;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      message = null;
    }
    if (!isObject(message)) {
      res.writeHead(400).end();
      return;
    }
    if (message.id === undefined) {
      // A notice: there is nothing to answer.
      res.writeHead(202).end();
      return;
    }
    const params = isObject(message.params) ? message.params : {};
    const answer = await this.answer(str(message.method), params);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...(answer ? { result: answer } : { error: { code: -32601, message: 'Method not found' } }) }));
  }

  private async answer(method: string, params: Json): Promise<Json | null> {
    if (method === 'initialize') {
      return { protocolVersion: str(params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1.0.0' } };
    }
    if (method === 'ping') {
      return {};
    }
    if (method === 'tools/list') {
      return { tools: this.plan ? TOOLS.slice(0, 1) : TOOLS };
    }
    if (method !== 'tools/call') {
      return null;
    }
    const say = (text: string, isError = false) => ({ content: [{ type: 'text', text }], isError });
    try {
      return say(await this.use(str(params.name), isObject(params.arguments) ? params.arguments : {}));
    } catch (error) {
      return say(error instanceof Error ? error.message : String(error), true);
    }
  }

  private async use(name: string, input: Json): Promise<string> {
    const { readTextFile, writeTextFile } = this.handlers;
    const file = str(input.path);
    if (!file || !readTextFile || !writeTextFile) {
      throw new Error('Say which file, with its path.');
    }
    if (this.plan && name !== 'read_file') {
      throw new Error('Changes are not possible in plan mode. Say what you would change.');
    }
    const signal = new AbortController().signal;
    const request = { sessionId: this.sessionId, path: file };
    const done = 'The change is shown to the person as a proposal. It is not saved until they take it.';
    if (name === 'write_file') {
      if (typeof input.content !== 'string') {
        throw new Error('There is no content to write.');
      }
      await writeTextFile({ ...request, content: input.content }, signal);
      return done;
    }
    const text = await readTextFile(request, signal);
    if (text === null) {
      throw new Error('There is no such file.');
    }
    if (name === 'read_file') {
      return text;
    }
    if (name !== 'edit_file') {
      throw new Error('There is no such tool.');
    }
    const parts = text.split(str(input.old_text));
    if (!str(input.old_text) || parts.length !== 2) {
      throw new Error(parts.length > 2 && str(input.old_text) ? 'That text is in the file more than once. Give more of the text around it.' : 'That text is not in the file. Read the file again.');
    }
    await writeTextFile({ ...request, content: parts.join(str(input.new_text)) }, signal);
    return done;
  }
}
