// A stand-in for an AI tool that speaks the Agent Client Protocol on its stdio, for the tests.
// What it does in a turn is driven by words in the prompt:
//   read:<path>    asks the app for a file and says what came back
//   write:<path>   asks the app to write "new text\n" to a file
//   diff:<path>    reports a tool call that changed a file itself
//   permission     asks for permission and says which option it got
//   <settings>     suggests changes to the settings in it
//   <fm-values>    translates the page in it
//   plan           sends a plan
//   think          sends a thought
//   markdown       answers with every kind of Markdown, in small pieces
//   earlier        says what it was told of an earlier conversation
//   remembers      says whether it loaded this conversation
//   slowly         takes a while in the middle of writing something new
//   hang           never ends the turn (until it is cancelled)
//   deaf           never ends the turn, and ignores a cancel
//   crash          prints an error and exits
// And by its arguments: --auth (not signed in), --silent (never answers), --stubborn
// (ignores being asked to stop), --load (goes on with a session from before, but not with s404), --models (offers models and modes), --child (starts a
// process of its own and prints its pid on stderr).

import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

const flags = new Set(process.argv.slice(2));
const sessions = new Map();
const waiting = new Map();
let nextId = 1;
let nextSession = 1;

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const ask = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    send({ id, method, params });
  });

if (flags.has('--stubborn')) {
  process.on('SIGTERM', () => {});
  // Stays, also when its input closes.
  setInterval(() => {}, 1000);
}
if (flags.has('--child')) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  process.stderr.write(`child ${child.pid}\n`);
}

/** How long it thinks: the large model can do more of that. */
const levels = (model, currentValue = 'low') => [{ id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue, options: ['low', 'high', ...(model === 'large' ? ['max'] : [])].map((value) => ({ value, name: value[0].toUpperCase() + value.slice(1) })) }];

async function turn(id, sessionId, prompt) {
  const session = sessions.get(sessionId);
  const full = (path) => (isAbsolute(path) ? path : join(session.cwd, path));
  const words = prompt.split(/\s+/);
  const arg = (name) => words.find((w) => w.startsWith(`${name}:`))?.slice(name.length + 1);

  if (words.includes('crash')) {
    process.stderr.write('fatal: something broke inside\n');
    process.exit(3);
  }
  if (words.includes('think')) {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Let me think.' } });
  }
  if (words.includes('plan')) {
    update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'Read the page', status: 'completed', priority: 'high' }, { content: 'Suggest a title', status: 'pending' }] });
  }
  say(sessionId, 'Hello');
  say(sessionId, ', ');
  say(sessionId, 'world.');
  // For a field there is more than one to choose from.
  if (prompt.startsWith('You help a blogger. Suggest')) {
    say(sessionId, '\nSecond one\nThird one');
  }
  // Asked to change a part of a page: water becomes cold water, and an empty part a sentence.
  const part = /<change>([\s\S]*?)<\/change>/.exec(prompt);
  if (part && words.includes('slowly')) {
    say(sessionId, '<new>\nThe **first** half');
    await new Promise((r) => setTimeout(r, 1500));
    say(sessionId, ' and the second.\n</new>');
  } else if (part && !words.includes('nonsense')) {
    say(sessionId, `<new>\n${words.includes('marked') ? '- ' : ''}${part[1] ? part[1].replace('water', 'cold water').replace(', and', ' and') : 'Something new.'}\n</new>`);
  }

  // Asked to look at a page: one thing to change, one that is not in the page, and one in code.
  const page = /<page>\n([\s\S]*)\n<\/page>/.exec(prompt);
  if (page) {
    say(sessionId, page[1].includes('nonsense') ? 'No idea.' : `<review>${JSON.stringify({ summary: `It reads ${/tone/.test(prompt) ? 'warm' : 'well'}.`, findings: [{ quote: 'most of which is waiting', better: 'and most of that is waiting', why: 'This is easier to read.' }, { quote: 'not in the page', better: 'x', why: 'y' }, { quote: '240', better: '250', why: 'In code.' }] })}</review>`);
  }

  // Asked to translate a page: every value and the text get the language in front of them.
  const values = /<fm-values>(\[[\s\S]*?\])<\/fm-values>/.exec(prompt);
  if (values) {
    const body = /<fm-text>([\s\S]*)<\/fm-text>/.exec(prompt)[1].trim();
    say(sessionId, `<fm-values>${JSON.stringify(JSON.parse(values[1]).map((v) => `NL ${v}`))}</fm-values>\n<fm-text>NL ${body}${body.includes('cut-off') ? '' : '</fm-text>'}`);
  }

  // Asked about the settings of a site: a better field, something new, and what can not be.
  const settings = /<settings>\s*(\{[\s\S]*\})\s*<\/settings>/.exec(prompt);
  if (settings && !words.includes('nonsense')) {
    const [type] = JSON.parse(settings[1]).types;
    say(sessionId, JSON.stringify([
      ...(type ? [{ do: 'changeField', type: type.name, name: 'title', set: { title: 'Name of the page', description: 'What people see first' }, why: 'Says what it is.' }] : []),
      { do: 'addType', type: { name: 'review', previewPath: 'reviews', fields: [{ name: 'title', title: 'Title', type: 'string', single: true, required: true }, { name: 'stars', title: 'Stars', type: 'choice', choices: ['1', '2', '3'] }] }, why: 'You write reviews.' },
      { do: 'addFolder', path: 'content/reviews', title: 'Reviews', types: ['review'], why: 'A place for them.' },
      { do: 'addFolder', path: '../outside', title: 'Outside', types: ['review'], why: 'No.' },
    ]));
  }

  if (words.at(-1) === 'earlier') {
    say(sessionId, ` [earlier: ${/<earlier>\n([\s\S]*)\n<\/earlier>/.exec(prompt)?.[1] ?? 'nothing'}]`);
  }
  if (words.includes('remembers')) {
    say(sessionId, ` [loaded: ${!!session.loaded}]`);
  }
  if (words.includes('markdown')) {
    const answer = '\n\n**Sections to finish**\n\n1. **The training canvas** (only just started)\n   What you asked for.\n2. **On my phone**: see the [December post](https://example.com/december) and [the page](content/a.md).\n\n## Before you publish\n\n- A description\n  - with `tags`\n- A <Picture> of it\n\n> Rough notes\n> are fine.\n\n```js\nconst aVeryLongLine = "that does not fit in the panel next to the text, so it scrolls in a box of its own";\n```\n\n| Part | How it is | What is next |\n| --- | --- | --- |\n| Phone | Missing | A-very-long-word-in-a-table |\n\n![Chart](https://example.com/chart.png)\n\nFirst line\nSecond line';
    for (const piece of answer.match(/[\s\S]{1,7}/g)) {
      say(sessionId, piece);
    }
  }
  const read = arg('read');
  if (read) {
    try {
      const { content } = await ask('fs/read_text_file', { sessionId, path: full(read) });
      say(sessionId, ` [read: ${content}]`);
    } catch (error) {
      say(sessionId, ` [read refused: ${error.message}]`);
    }
  }
  const write = arg('write');
  if (write) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'w1', title: `Write ${write}`, kind: 'edit', status: 'pending', content: [{ type: 'diff', path: full(write), oldText: null, newText: 'new text\n' }] });
    try {
      await ask('fs/write_text_file', { sessionId, path: full(write), content: 'new text\n' });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'w1', status: 'completed' });
      const again = await ask('fs/read_text_file', { sessionId, path: full(write) }).catch(() => ({ content: '?' }));
      say(sessionId, ` [written, reads back: ${again.content}]`);
    } catch (error) {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'w1', status: 'failed' });
      say(sessionId, ` [write refused: ${error.message}]`);
    }
  }
  const diff = arg('diff');
  if (diff) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'd1', title: `Edit ${diff}`, kind: 'edit', status: 'in_progress' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'd1', status: 'completed', content: [{ type: 'diff', path: full(diff), oldText: 'before\n', newText: 'after\n' }] });
  }
  if (words.includes('permission')) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'p1', title: 'Run “npm run build”', kind: 'execute', status: 'pending' });
    const { outcome } = await ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'p1', title: 'Run “npm run build”', kind: 'execute', status: 'pending' },
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'p1', status: outcome.outcome === 'selected' && outcome.optionId !== 'no' ? 'completed' : 'failed' });
    say(sessionId, ` [permission: ${outcome.outcome === 'selected' ? outcome.optionId : outcome.outcome}]`);
  }
  if (words.includes('hang') || words.includes('deaf')) {
    if (session.cancelled && !words.includes('deaf')) {
      send({ id, result: { stopReason: 'cancelled' } });
      return;
    }
    session.hanging = { id, deaf: words.includes('deaf') };
    return;
  }
  send({ id, result: { stopReason: 'end_turn' } });
}

function onRequest({ id, method, params }) {
  if (flags.has('--silent')) {
    return;
  }
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: 1, agentInfo: { name: 'fake', version: '1.0.0' }, agentCapabilities: { loadSession: flags.has('--load') }, authMethods: [] } });
    process.stderr.write(`fs ${JSON.stringify(params.clientCapabilities?.fs)}\n`);
  } else if (method === 'session/new') {
    if (flags.has('--auth')) {
      send({ id, error: { code: -32000, message: 'Authentication required' } });
      return;
    }
    const sessionId = `s${nextSession++}`;
    sessions.set(sessionId, { cwd: params.cwd, model: 'small' });
    send({
      id,
      result: {
        sessionId,
        ...(flags.has('--models')
          ? {
              models: { currentModelId: 'small', availableModels: [{ modelId: 'small', name: 'Small' }, { modelId: 'large', name: 'Large' }, ...(flags.has('--long-names') ? [{ modelId: 'long', name: 'A model with a very long name (preview, high effort)' }] : [])] },
              configOptions: levels('small'),
              modes: { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask first' }, { id: 'auto', name: 'Do it' }] },
            }
          : {}),
      },
    });
  } else if (method === 'session/load') {
    if (params.sessionId === 's404') {
      send({ id, error: { code: -32002, message: 'Resource not found' } });
      return;
    }
    sessions.set(params.sessionId, { cwd: params.cwd, model: 'small', loaded: true });
    // As the protocol says: first all that was said before.
    say(params.sessionId, 'Said before.');
    send({ id, result: null });
  } else if (method === 'session/set_config_option') {
    const session = sessions.get(params.sessionId);
    session.level = params.value;
    send({ id, result: { configOptions: levels(session.model, params.value) } });
  } else if (method === 'session/set_model' || method === 'session/set_mode') {
    const session = sessions.get(params.sessionId);
    if (method === 'session/set_model') {
      session.model = params.modelId;
      if (flags.has('--models')) {
        update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: levels(session.model) });
      }
    } else {
      session.mode = params.modeId;
    }
    send({ id, result: {} });
  } else if (method === 'session/prompt') {
    const session = sessions.get(params.sessionId);
    const prompt = params.prompt.map((block) => block.text ?? '').join(' ');
    if (prompt.includes('which-model')) {
      say(params.sessionId, `model=${session.model} mode=${session.mode ?? 'ask'} level=${session.level ?? 'low'}`);
      send({ id, result: { stopReason: 'end_turn' } });
      return;
    }
    session.cancelled = false;
    turn(id, params.sessionId, prompt).catch((error) => send({ id, error: { code: -32603, message: String(error?.message ?? error) } }));
  } else {
    send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.method === 'session/cancel') {
    const session = sessions.get(message.params.sessionId);
    if (session) {
      session.cancelled = true;
    }
    if (session?.hanging && !session.hanging.deaf) {
      send({ id: session.hanging.id, result: { stopReason: 'cancelled' } });
      session.hanging = null;
    }
  } else if (message.method) {
    onRequest(message);
  } else if (waiting.has(message.id)) {
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) {
      reject(new Error(message.error.message));
    } else {
      resolve(message.result);
    }
  }
});

// Like the real ones: gone when the app closes its input.
process.stdin.on('end', () => {
  if (!flags.has('--stubborn')) {
    process.exit(0);
  }
});
